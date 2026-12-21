mod menu;
mod system;

use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, OpenOptions},
    io::Write,
    path::{Component, Path},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex,
    },
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{Emitter, Manager, State};

static SAVE_TMP_SEQ: AtomicU64 = AtomicU64::new(0);

struct OpenedFilesState {
    pending: Mutex<Vec<String>>,
    ready: AtomicBool,
}

impl Default for OpenedFilesState {
    fn default() -> Self {
        Self {
            pending: Mutex::new(Vec::new()),
            ready: AtomicBool::new(false),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DetachedPaneInit {
    file_path: Option<String>,
    mock_file_name: Option<String>,
    mode: String,
    scroll_ratio: f64,
}

struct DetachedWindowsState {
    pending: Mutex<HashMap<String, DetachedPaneInit>>,
    seq: AtomicU64,
}

impl Default for DetachedWindowsState {
    fn default() -> Self {
        Self {
            pending: Mutex::new(HashMap::new()),
            seq: AtomicU64::new(0),
        }
    }
}

struct AppearanceState {
    liquid_glass: AtomicBool,
    dark_theme: AtomicBool,
    /// 主题设成「跟随系统」：窗口外观不锁定，交给系统
    follow_system: AtomicBool,
}

impl Default for AppearanceState {
    fn default() -> Self {
        Self {
            liquid_glass: AtomicBool::new(true),
            dark_theme: AtomicBool::new(false),
            follow_system: AtomicBool::new(true),
        }
    }
}

/// 哪些窗口里有未保存的修改。软件内更新会退出整个程序，装之前要确认所有窗口都存好了
#[derive(Default)]
struct DirtyWindowsState {
    labels: Mutex<HashSet<String>>,
}

#[tauri::command]
fn set_window_dirty(
    window: tauri::WebviewWindow,
    state: State<'_, DirtyWindowsState>,
    dirty: bool,
) {
    let mut guard = state.labels.lock().expect("dirty windows mutex poisoned");
    if dirty {
        guard.insert(window.label().to_string());
    } else {
        guard.remove(window.label());
    }
}

/// 除了发起调用的窗口，还有没有别的窗口留着未保存的修改（已经关掉的窗口不算）
#[tauri::command]
fn other_windows_dirty(
    window: tauri::WebviewWindow,
    state: State<'_, DirtyWindowsState>,
) -> bool {
    let guard = state.labels.lock().expect("dirty windows mutex poisoned");
    window
        .webview_windows()
        .keys()
        .any(|label| label != window.label() && guard.contains(label))
}

/// 窗口要用的外观。跟随系统时必须是 None：一旦锁成深色或浅色，网页里的
/// prefers-color-scheme 也跟着被锁住，就再也读不到系统真实的深浅色了
fn window_theme(dark_theme: bool, follow_system: bool) -> Option<tauri::Theme> {
    if follow_system {
        None
    } else if dark_theme {
        Some(tauri::Theme::Dark)
    } else {
        Some(tauri::Theme::Light)
    }
}

/// 返回窗口背景效果是否真的打开了（Windows 上前端据此决定背景要不要透明）
fn apply_window_appearance(
    win: &tauri::WebviewWindow,
    liquid_glass: bool,
    dark_theme: bool,
    follow_system: bool,
) -> bool {
    // Windows 11：Mica 背景（淡淡透出桌面壁纸的颜色）。窗口主题跟着软件的深浅色走，Mica 才会配色一致。
    // Windows 10 没有 Mica，不开，前端保持实色背景。
    #[cfg(windows)]
    {
        let _ = win.set_theme(window_theme(dark_theme, follow_system));
        let mica = liquid_glass && system::windows_build() >= 22000;
        if mica {
            let effects = tauri::window::EffectsBuilder::new()
                .effect(tauri::window::Effect::Mica)
                .build();
            let _ = win.set_effects(effects);
        } else {
            let _ = win.set_effects(None);
        }
        return mica;
    }
    #[cfg(target_os = "macos")]
    {
        let _ = win.set_theme(window_theme(dark_theme, follow_system));
        if liquid_glass {
            let effects = tauri::window::EffectsBuilder::new()
                .effects([
                    tauri::window::Effect::LiquidGlassRegular,
                    tauri::window::Effect::Sidebar,
                ])
                .state(tauri::window::EffectState::FollowsWindowActiveState)
                .build();
            let _ = win.set_effects(effects);
        } else {
            let _ = win.set_effects(None);
        }
        return liquid_glass;
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = (win, liquid_glass, dark_theme, follow_system);
        false
    }
}

/// Mac：液态玻璃；Windows：Mica。返回效果是否打开了
#[tauri::command]
fn set_liquid_glass(
    app: tauri::AppHandle,
    state: State<'_, AppearanceState>,
    enabled: bool,
    resolved_theme: String,
    follow_system: bool,
) -> bool {
    let dark = resolved_theme == "dark";
    state.liquid_glass.store(enabled, Ordering::SeqCst);
    state.dark_theme.store(dark, Ordering::SeqCst);
    state.follow_system.store(follow_system, Ordering::SeqCst);
    let mut applied = false;
    for win in app.webview_windows().values() {
        applied |= apply_window_appearance(win, enabled, dark, follow_system);
    }
    applied
}

#[tauri::command]
fn take_opened_files(state: State<'_, OpenedFilesState>) -> Vec<String> {
    state.ready.store(true, Ordering::SeqCst);
    let mut guard = state.pending.lock().expect("opened files mutex poisoned");
    std::mem::take(&mut *guard)
}

// 必须是 async：Windows 上在同步命令里新建窗口会死锁（WebView2 要在主线程上创建，
// 同步命令正占着主线程等它），表现为一拆窗口整个软件卡死
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn detach_pane_to_window(
    app: tauri::AppHandle,
    state: State<'_, DetachedWindowsState>,
    appearance: State<'_, AppearanceState>,
    init: DetachedPaneInit,
    title: String,
    x: Option<f64>,
    y: Option<f64>,
    width: Option<f64>,
    height: Option<f64>,
) -> Result<String, String> {
    let idx = state.seq.fetch_add(1, Ordering::SeqCst) + 1;
    let label = format!("pane-win-{idx}");

    {
        let mut guard = state
            .pending
            .lock()
            .map_err(|_| "detached windows mutex poisoned".to_string())?;
        guard.insert(label.clone(), init);
    }

    let w = width.unwrap_or(860.0).max(480.0);
    let h = height.unwrap_or(680.0).max(360.0);
    let win_title = if title.trim().is_empty() {
        "Markdown 阅读器".to_string()
    } else {
        title
    };

    #[allow(unused_mut)]
    let mut builder = tauri::WebviewWindowBuilder::new(
        &app,
        label.clone(),
        tauri::WebviewUrl::App("index.html".into()),
    )
    .title(&win_title)
    .inner_size(w, h)
    .min_inner_size(480.0, 360.0);

    // Windows：不用系统标题栏，顶栏自绘（☰ 菜单 + 窗口按钮并在一行）；透明是为了 Win11 的 Mica 背景
    #[cfg(windows)]
    {
        // 先不显示，藏好菜单再显示，免得菜单残影留在透明背景下（同主窗口）
        builder = builder.decorations(false).transparent(true).visible(false);
    }

    // Mac：透明窗口 + 标题栏内嵌（红绿灯压在界面上）；Windows 用系统自带标题栏
    #[cfg(target_os = "macos")]
    {
        builder = builder
            .transparent(true)
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(tauri::LogicalPosition::new(16.0, 24.0));
    }

    if let (Some(px), Some(py)) = (x, y) {
        builder = builder.position(px, py);
    }

    match builder.build() {
        Ok(win) => {
            #[cfg(windows)]
            let _ = win.hide_menu();
            apply_window_appearance(
                &win,
                appearance.liquid_glass.load(Ordering::SeqCst),
                appearance.dark_theme.load(Ordering::SeqCst),
                appearance.follow_system.load(Ordering::SeqCst),
            );
            #[cfg(windows)]
            {
                let _ = win.show();
                let _ = win.set_focus();
            }
        }
        Err(err) => {
            if let Ok(mut guard) = state.pending.lock() {
                guard.remove(&label);
            }
            return Err(err.to_string());
        }
    }

    Ok(label)
}

#[tauri::command]
fn take_detached_init(
    window: tauri::WebviewWindow,
    state: State<'_, DetachedWindowsState>,
) -> Option<DetachedPaneInit> {
    let mut guard = state.pending.lock().ok()?;
    guard.remove(window.label())
}

#[tauri::command]
fn list_window_labels(app: tauri::AppHandle) -> Vec<String> {
    let mut labels: Vec<String> = app.webview_windows().keys().cloned().collect();
    labels.sort();
    labels
}

#[tauri::command]
fn close_window_by_label(app: tauri::AppHandle, label: String) -> Result<(), String> {
    if label == "main" {
        return Ok(());
    }
    if let Some(win) = app.get_webview_window(&label) {
        win.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MergeHoverPayload {
    active: bool,
    title: String,
}

fn find_window_at_screen_pos(
    app: &tauri::AppHandle,
    exclude_label: &str,
    screen_x: f64,
    screen_y: f64,
) -> Option<String> {
    let mut candidate: Option<String> = None;
    for (lbl, win) in app.webview_windows() {
        if lbl == exclude_label {
            continue;
        }
        let Ok(pos) = win.outer_position() else {
            continue;
        };
        let Ok(size) = win.outer_size() else {
            continue;
        };
        let scale = win.scale_factor().unwrap_or(1.0);
        let wx = pos.x as f64 / scale;
        let wy = pos.y as f64 / scale;
        let ww = size.width as f64 / scale;
        let wh = size.height as f64 / scale;
        if screen_x >= wx && screen_x <= wx + ww && screen_y >= wy && screen_y <= wy + wh {
            if lbl == "main" {
                return Some(lbl);
            }
            if candidate.is_none() {
                candidate = Some(lbl);
            }
        }
    }
    candidate
}

#[tauri::command]
fn update_merge_hover(
    app: tauri::AppHandle,
    source_label: String,
    title: String,
    screen_x: f64,
    screen_y: f64,
) -> Option<String> {
    let hit = find_window_at_screen_pos(&app, &source_label, screen_x, screen_y);
    for (lbl, _win) in app.webview_windows() {
        if lbl == source_label {
            continue;
        }
        let active = hit.as_deref() == Some(lbl.as_str());
        let _ = app.emit_to(
            lbl,
            "merge-hover",
            MergeHoverPayload {
                active,
                title: if active { title.clone() } else { String::new() },
            },
        );
    }
    hit
}

#[tauri::command]
fn clear_merge_hover(app: tauri::AppHandle) {
    for (lbl, _win) in app.webview_windows() {
        let _ = app.emit_to(
            lbl,
            "merge-hover",
            MergeHoverPayload {
                active: false,
                title: String::new(),
            },
        );
    }
}

#[tauri::command]
fn merge_panes_to_window(
    app: tauri::AppHandle,
    source_label: String,
    target_label: Option<String>,
    panes: Vec<DetachedPaneInit>,
    close_source: bool,
) -> Result<String, String> {
    let windows = app.webview_windows();
    let target = target_label
        .as_deref()
        .filter(|lbl| *lbl != source_label)
        .and_then(|lbl| windows.get(lbl))
        .or_else(|| {
            if source_label != "main" {
                windows.get("main")
            } else {
                None
            }
        })
        .or_else(|| {
            windows
                .iter()
                .find(|(lbl, _)| lbl.as_str() != source_label)
                .map(|(_, w)| w)
        })
        .ok_or_else(|| "没有其他可合并的窗口".to_string())?;

    let resolved_label = target.label().to_string();

    for (lbl, _) in &windows {
        let _ = app.emit_to(
            lbl,
            "merge-hover",
            MergeHoverPayload {
                active: false,
                title: String::new(),
            },
        );
    }

    let _ = target.unminimize();
    let _ = target.show();
    let _ = target.set_focus();
    app.emit_to(&resolved_label, "merge-panes", panes)
        .map_err(|e| e.to_string())?;

    if close_source && source_label != "main" {
        if let Some(src_win) = app.get_webview_window(&source_label) {
            let _ = src_win.close();
        }
    }

    Ok(resolved_label)
}

#[tauri::command]
fn get_window_screen_rect(app: tauri::AppHandle, label: String) -> Option<(f64, f64, f64, f64)> {
    let win = app.get_webview_window(&label)?;
    let pos = win.outer_position().ok()?;
    let size = win.outer_size().ok()?;
    let scale = win.scale_factor().unwrap_or(1.0);
    Some((
        pos.x as f64 / scale,
        pos.y as f64 / scale,
        size.width as f64 / scale,
        size.height as f64 / scale,
    ))
}

#[tauri::command]
fn save_file_atomic(path: String, content: String) -> Result<(), String> {
    if path.trim().is_empty() {
        return Err("文件路径不能为空".to_string());
    }
    let target = Path::new(&path);
    if !target.is_absolute() {
        return Err("必须使用绝对路径保存文件".to_string());
    }
    if target.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("不允许包含上层目录跳转的路径".to_string());
    }
    if target.is_dir() {
        return Err("目标路径是文件夹，无法写入".to_string());
    }
    let parent = target
        .parent()
        .ok_or_else(|| "找不到文件所在文件夹".to_string())?;
    if !parent.is_dir() {
        return Err("文件所在文件夹不存在".to_string());
    }

    let existing_perms = fs::metadata(target).ok().map(|m| m.permissions());
    let pid = std::process::id();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = SAVE_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_name = format!(".mdreader-tmp-{pid}-{nanos}-{seq}.tmp");
    let tmp_path = parent.join(tmp_name);

    let write_res = (|| -> Result<(), String> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)
            .map_err(|e| format!("创建临时文件失败：{e}"))?;
        file.write_all(content.as_bytes())
            .map_err(|e| format!("写入文件内容失败：{e}"))?;
        file.sync_all()
            .map_err(|e| format!("同步写入磁盘失败：{e}"))?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    if let Some(perms) = existing_perms {
        let _ = fs::set_permissions(&tmp_path, perms);
    }

    if let Err(err) = fs::rename(&tmp_path, target) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("替换原文件失败：{err}"));
    }

    Ok(())
}

#[tauri::command]
fn force_close_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.destroy().map_err(|e| e.to_string())
}

/// 打开系统打印对话框（里面可以「存储为 PDF」）。打印内容由前端的打印样式决定。
#[tauri::command]
fn print_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|e| e.to_string())
}

/// 照 Mac 原生软件：关掉主窗口时只是藏起来，程序留在程序坞，点图标再显示。
#[tauri::command]
fn hide_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.hide().map_err(|e| e.to_string())
}

/// 把主窗口重新显示出来并放到最前面（点程序坞图标、没有窗口时用菜单）。
pub(crate) fn show_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg(any(target_os = "macos", windows, target_os = "ios", target_os = "android"))]
fn handle_opened_paths(app: &tauri::AppHandle, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }
    let state = app.state::<OpenedFilesState>();
    if state.ready.load(Ordering::SeqCst) {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
            let _ = win.emit("opened-files", paths);
        }
    } else if let Ok(mut guard) = state.pending.lock() {
        guard.extend(paths);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    // Windows：双击第二个 .md 时，把文件交给已经开着的窗口，而不是再开一个程序
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
        let paths: Vec<String> = args
            .into_iter()
            .skip(1)
            .filter(|arg| !arg.starts_with('-') && std::path::Path::new(arg).is_file())
            .collect();
        if paths.is_empty() {
            show_main_window(app);
        } else {
            handle_opened_paths(app, paths);
        }
    }));

    let app = builder
        .manage(OpenedFilesState::default())
        .manage(DetachedWindowsState::default())
        .manage(AppearanceState::default())
        .manage(DirtyWindowsState::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let (app_menu, handles) = menu::build_app_menu(app.handle())?;
            app.set_menu(app_menu)?;
            app.manage(handles);
            app.on_menu_event(|app_handle, event| {
                menu::emit_menu_action(app_handle, event.id().as_ref());
            });

            if let Some(main_win) = app.get_webview_window("main") {
                // 设置还没读到，先跟系统走，读到后前端会再设一次
                apply_window_appearance(&main_win, true, false, true);
                // Windows：顶栏自绘，菜单文字画在顶栏里，系统自带的菜单条藏起来（快捷键照常有效）。
                // 窗口在配置里先不显示：要是带着菜单显示过一次，藏掉后那条菜单会作为残影
                // 留在透明背景下面，所以藏好菜单再显示
                #[cfg(windows)]
                {
                    let _ = main_win.hide_menu();
                    let _ = main_win.show();
                }
            }

            let arg_paths: Vec<String> = std::env::args()
                .skip(1)
                .filter(|arg| !arg.starts_with('-') && std::path::Path::new(arg).is_file())
                .collect();
            if !arg_paths.is_empty() {
                let state = app.state::<OpenedFilesState>();
                if let Ok(mut guard) = state.pending.lock() {
                    guard.extend(arg_paths);
                }
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            take_opened_files,
            detach_pane_to_window,
            take_detached_init,
            list_window_labels,
            close_window_by_label,
            update_merge_hover,
            clear_merge_hover,
            merge_panes_to_window,
            get_window_screen_rect,
            save_file_atomic,
            force_close_window,
            hide_window,
            print_window,
            set_liquid_glass,
            set_window_dirty,
            other_windows_dirty,
            menu::sync_menu_state,
            menu::popup_menu,
            menu::update_recent_menu,
            system::default_app_status,
            system::set_as_default_app,
            system::system_info,
            system::reveal_settings_file
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        // 点程序坞图标时，如果没有可见窗口，就把主窗口叫回来
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen {
            has_visible_windows,
            ..
        } = &event
        {
            if !*has_visible_windows {
                show_main_window(app_handle);
            }
        }
        #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
        if let tauri::RunEvent::Opened { urls } = event {
            let paths: Vec<String> = urls
                .into_iter()
                .filter_map(|url| url.to_file_path().ok())
                .filter_map(|p| p.into_os_string().into_string().ok())
                .collect();
            handle_opened_paths(app_handle, paths);
        }
        #[cfg(not(any(target_os = "macos", target_os = "ios", target_os = "android")))]
        let _ = (app_handle, event);
    });
}
