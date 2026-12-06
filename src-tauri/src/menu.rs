use serde::Deserialize;
use std::path::Path;
use tauri::{
    menu::{
        AboutMetadata, CheckMenuItem, CheckMenuItemBuilder, Menu, MenuBuilder, MenuItem,
        MenuItemBuilder, PredefinedMenuItem, Submenu, SubmenuBuilder,
    },
    AppHandle, Emitter, Manager, Runtime, State,
};

pub struct MenuHandles<R: Runtime> {
    pub view_source: CheckMenuItem<R>,
    pub view_preview: CheckMenuItem<R>,
    pub layout_row: CheckMenuItem<R>,
    pub layout_col: CheckMenuItem<R>,
    pub layout_grid: CheckMenuItem<R>,
    pub view_sidebar: MenuItem<R>,
    pub theme_light: CheckMenuItem<R>,
    pub theme_dark: CheckMenuItem<R>,
    pub theme_eye: CheckMenuItem<R>,
    pub theme_auto: CheckMenuItem<R>,
    pub file_close_pane: MenuItem<R>,
    pub file_reopen: MenuItem<R>,
    pub file_save: MenuItem<R>,
    pub edit_toggle: MenuItem<R>,
    pub go_back: MenuItem<R>,
    pub go_forward: MenuItem<R>,
    pub go_next_pane: MenuItem<R>,
    pub go_prev_pane: MenuItem<R>,
    pub recent_submenu: Submenu<R>,
    /// 自绘顶栏（Windows）左上角 ☰ 弹出的菜单；Mac 用系统菜单栏，这里是 None
    pub popup: Option<Menu<R>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuSyncPayload {
    pub mode: String,
    pub can_preview: bool,
    pub layout: String,
    pub sidebar_hidden: bool,
    pub theme_mode: String,
    pub has_open_pane: bool,
    pub can_reopen: bool,
    pub pane_count: usize,
    pub can_go_back: bool,
    pub can_go_forward: bool,
    pub can_edit: bool,
    pub is_editing: bool,
    pub is_dirty: bool,
}

pub fn build_app_menu<R: Runtime>(
    app: &AppHandle<R>,
) -> tauri::Result<(Menu<R>, MenuHandles<R>)> {
    // 1. 应用菜单：Markdown 阅读器
    let about_item = MenuItemBuilder::with_id("app:about", "关于 Markdown 阅读器").build(app)?;
    let settings_item = MenuItemBuilder::with_id("app:settings", "设置…")
        .accelerator("CmdOrCtrl+,")
        .build(app)?;
    let update_item = MenuItemBuilder::with_id("app:update", "检查更新…").build(app)?;

    let app_builder = SubmenuBuilder::new(app, "Markdown 阅读器")
        .item(&about_item)
        .separator()
        .item(&settings_item)
        .item(&update_item)
        .separator();
    // 服务 / 隐藏 / 隐藏其他 / 全部显示 是 Mac 才有的菜单项
    #[cfg(target_os = "macos")]
    let app_builder = app_builder
        .item(&PredefinedMenuItem::services(app, Some("服务"))?)
        .separator()
        .item(&PredefinedMenuItem::hide(app, Some("隐藏 Markdown 阅读器"))?)
        .item(&PredefinedMenuItem::hide_others(app, Some("隐藏其他"))?)
        .item(&PredefinedMenuItem::show_all(app, Some("全部显示"))?)
        .separator();
    let app_submenu = app_builder
        .item(&PredefinedMenuItem::quit(app, Some("退出 Markdown 阅读器"))?)
        .build()?;

    // 「左右并排 / 上下排列 / 四宫格」的快捷键：Mac 是 ⌃⌘1/2/3；
    // Windows 上 Ctrl+1/2 已给「源码 / 预览」，改用 Ctrl+Alt+1/2/3
    let layout_accel = |n: u8| -> String {
        if cfg!(target_os = "macos") {
            format!("Ctrl+CmdOrCtrl+{n}")
        } else {
            format!("Ctrl+Alt+{n}")
        }
    };

    // 2. 文件菜单
    let new_win = MenuItemBuilder::with_id("file:newwin", "新建窗口")
        .accelerator("CmdOrCtrl+N")
        .build(app)?;
    let add_pane = MenuItemBuilder::with_id("file:addpane", "新开一栏")
        .accelerator("CmdOrCtrl+T")
        .build(app)?;
    let open_file = MenuItemBuilder::with_id("file:open", "打开文件…")
        .accelerator("CmdOrCtrl+O")
        .build(app)?;
    let open_folder = MenuItemBuilder::with_id("file:openfolder", "打开文件夹…")
        .accelerator("Shift+CmdOrCtrl+O")
        .build(app)?;

    let empty_recent = MenuItemBuilder::with_id("recent:empty", "（无最近文件）")
        .enabled(false)
        .build(app)?;
    let recent_submenu = SubmenuBuilder::new(app, "最近打开")
        .item(&empty_recent)
        .build()?;

    let file_reopen = MenuItemBuilder::with_id("file:reopen", "重新打开已关闭的栏")
        .accelerator("Shift+CmdOrCtrl+T")
        .enabled(false)
        .build(app)?;
    let save_item = MenuItemBuilder::with_id("file:save", "保存")
        .accelerator("CmdOrCtrl+S")
        .enabled(false)
        .build(app)?;
    // 打印：系统打印对话框左下角有「存储为 PDF」，打印和导出 PDF 是一件事
    let print_item = MenuItemBuilder::with_id("file:print", "打印…")
        .accelerator("CmdOrCtrl+P")
        .build(app)?;
    let file_close_pane = MenuItemBuilder::with_id("file:closepane", "关闭当前栏")
        .accelerator("CmdOrCtrl+W")
        .build(app)?;

    let file_submenu = SubmenuBuilder::new(app, "文件")
        .item(&new_win)
        .item(&add_pane)
        .separator()
        .item(&open_file)
        .item(&open_folder)
        .item(&recent_submenu)
        .item(&file_reopen)
        .separator()
        .item(&save_item)
        .separator()
        .item(&print_item)
        .separator()
        .item(&file_close_pane)
        .item(
            &MenuItemBuilder::with_id("window:close", "关闭窗口")
                .accelerator("Shift+CmdOrCtrl+W")
                .build(app)?,
        )
        .build()?;

    // 3. 编辑菜单
    let find_item = MenuItemBuilder::with_id("edit:find", "查找…")
        .accelerator("CmdOrCtrl+F")
        .enabled(false)
        .build(app)?;
    let find_next = MenuItemBuilder::with_id("edit:find_next", "查找下一个")
        .accelerator("CmdOrCtrl+G")
        .enabled(false)
        .build(app)?;
    let find_prev = MenuItemBuilder::with_id("edit:find_prev", "查找上一个")
        .accelerator("Shift+CmdOrCtrl+G")
        .enabled(false)
        .build(app)?;
    let find_submenu = SubmenuBuilder::new(app, "查找")
        .item(&find_item)
        .item(&find_next)
        .item(&find_prev)
        .build()?;
    let edit_toggle = MenuItemBuilder::with_id("edit:toggle", "进入编辑模式")
        .accelerator("CmdOrCtrl+E")
        .enabled(false)
        .build(app)?;

    let edit_submenu = SubmenuBuilder::new(app, "编辑")
        .item(&PredefinedMenuItem::undo(app, Some("撤销"))?)
        .item(&PredefinedMenuItem::redo(app, Some("重做"))?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, Some("剪切"))?)
        // 「拷贝」是 Mac 的叫法，Windows 叫「复制」
        .item(&PredefinedMenuItem::copy(
            app,
            Some(if cfg!(target_os = "macos") { "拷贝" } else { "复制" }),
        )?)
        .item(&PredefinedMenuItem::paste(app, Some("粘贴"))?)
        .item(&PredefinedMenuItem::select_all(app, Some("全选"))?)
        .separator()
        .item(&find_submenu)
        .separator()
        .item(&edit_toggle)
        .build()?;

    // 4. 视图菜单
    let view_source = CheckMenuItemBuilder::with_id("view:source", "源码")
        .accelerator("CmdOrCtrl+1")
        .checked(false)
        .build(app)?;
    let view_preview = CheckMenuItemBuilder::with_id("view:preview", "预览")
        .accelerator("CmdOrCtrl+2")
        .checked(true)
        .build(app)?;

    let layout_row = CheckMenuItemBuilder::with_id("layout:row", "左右并排")
        .accelerator(layout_accel(1))
        .checked(true)
        .build(app)?;
    let layout_col = CheckMenuItemBuilder::with_id("layout:col", "上下排列")
        .accelerator(layout_accel(2))
        .checked(false)
        .build(app)?;
    let layout_grid = CheckMenuItemBuilder::with_id("layout:grid", "四宫格")
        .accelerator(layout_accel(3))
        .checked(false)
        .build(app)?;

    let view_sidebar = MenuItemBuilder::with_id("view:sidebar", "隐藏文件列表")
        .accelerator("Alt+CmdOrCtrl+S")
        .build(app)?;

    let theme_light = CheckMenuItemBuilder::with_id("theme:light", "浅色")
        .checked(true)
        .build(app)?;
    let theme_dark = CheckMenuItemBuilder::with_id("theme:dark", "深色")
        .checked(false)
        .build(app)?;
    let theme_eye = CheckMenuItemBuilder::with_id("theme:eye", "护眼")
        .checked(false)
        .build(app)?;
    let theme_auto = CheckMenuItemBuilder::with_id("theme:auto", "跟随系统")
        .checked(false)
        .build(app)?;

    let theme_submenu = SubmenuBuilder::new(app, "主题")
        .item(&theme_light)
        .item(&theme_dark)
        .item(&theme_eye)
        .item(&theme_auto)
        .build()?;

    let zoom_in = MenuItemBuilder::with_id("view:zoom_in", "放大")
        .accelerator("CmdOrCtrl+=")
        .build(app)?;
    let zoom_out = MenuItemBuilder::with_id("view:zoom_out", "缩小")
        .accelerator("CmdOrCtrl+-")
        .build(app)?;
    let zoom_reset = MenuItemBuilder::with_id("view:zoom_reset", "实际大小")
        .accelerator("CmdOrCtrl+0")
        .build(app)?;

    let view_submenu = SubmenuBuilder::new(app, "视图")
        .item(&view_source)
        .item(&view_preview)
        .separator()
        .item(&layout_row)
        .item(&layout_col)
        .item(&layout_grid)
        .item(&view_sidebar)
        .separator()
        .item(&theme_submenu)
        .separator()
        .item(&zoom_in)
        .item(&zoom_out)
        .item(&zoom_reset)
        .separator()
        .item(
            &MenuItemBuilder::with_id("view:focus", "专注模式")
                .accelerator("Shift+CmdOrCtrl+F")
                .build(app)?,
        )
        .item(&PredefinedMenuItem::fullscreen(app, Some("进入全屏幕"))?)
        .build()?;

    // 5. 转到菜单
    let go_back = MenuItemBuilder::with_id("go:back", "返回")
        .accelerator("CmdOrCtrl+[")
        .enabled(false)
        .build(app)?;
    let go_forward = MenuItemBuilder::with_id("go:forward", "前进")
        .accelerator("CmdOrCtrl+]")
        .enabled(false)
        .build(app)?;
    let go_next_pane = MenuItemBuilder::with_id("go:nextpane", "下一栏")
        .enabled(false)
        .build(app)?;
    let go_prev_pane = MenuItemBuilder::with_id("go:prevpane", "上一栏")
        .enabled(false)
        .build(app)?;
    let go_gotofile = MenuItemBuilder::with_id("go:gotofile", "跳到文件…")
        .accelerator("Shift+CmdOrCtrl+P")
        .build(app)?;

    let go_submenu = SubmenuBuilder::new(app, "转到")
        .item(&go_back)
        .item(&go_forward)
        .separator()
        .item(&go_next_pane)
        .item(&go_prev_pane)
        .separator()
        .item(&go_gotofile)
        .build()?;

    // 6. 窗口菜单
    let window_submenu = SubmenuBuilder::new(app, "窗口")
        .item(&PredefinedMenuItem::minimize(app, Some("最小化"))?)
        .item(&PredefinedMenuItem::maximize(app, Some("缩放"))?)
        .separator()
        .item(&MenuItemBuilder::with_id("window:close", "关闭窗口").build(app)?)
        .build()?;

    #[cfg(target_os = "macos")]
    {
        let _ = window_submenu.set_as_windows_menu_for_nsapp();
    }

    // 7. 帮助菜单
    let help_docs = MenuItemBuilder::with_id("help:docs", "Markdown 阅读器帮助").build(app)?;
    let help_keys = MenuItemBuilder::with_id("help:keys", "键盘快捷键")
        .accelerator("CmdOrCtrl+/")
        .build(app)?;
    let help_changelog = MenuItemBuilder::with_id("help:changelog", "查看更新日志").build(app)?;
    let help_feedback = MenuItemBuilder::with_id("help:feedback", "发送反馈…").build(app)?;

    let help_submenu = SubmenuBuilder::new(app, "帮助")
        .item(&help_docs)
        .item(&help_keys)
        .item(&help_changelog)
        .separator()
        .item(&help_feedback)
        .build()?;

    #[cfg(target_os = "macos")]
    {
        let _ = help_submenu.set_as_help_menu_for_nsapp();
    }

    let _unused = AboutMetadata::default();

    let menu = MenuBuilder::new(app)
        .item(&app_submenu)
        .item(&file_submenu)
        .item(&edit_submenu)
        .item(&view_submenu)
        .item(&go_submenu)
        .item(&window_submenu)
        .item(&help_submenu)
        .build()?;

    // Windows：系统菜单栏藏起来，所有菜单收进顶栏 ☰。
    // 「窗口」菜单的最小化 / 最大化已由顶栏右侧按钮代替，不再放进来；
    // 应用菜单的几项（设置、更新、关于、退出）平铺在最下面，像 Windows 软件的习惯
    #[cfg(target_os = "macos")]
    let popup: Option<Menu<R>> = None;
    #[cfg(not(target_os = "macos"))]
    let popup = Some(
        MenuBuilder::new(app)
            .item(&file_submenu)
            .item(&edit_submenu)
            .item(&view_submenu)
            .item(&go_submenu)
            .item(&help_submenu)
            .separator()
            .item(&settings_item)
            .item(&update_item)
            .item(&about_item)
            .separator()
            .item(&PredefinedMenuItem::quit(app, Some("退出"))?)
            .build()?,
    );

    let handles = MenuHandles {
        view_source,
        view_preview,
        layout_row,
        layout_col,
        layout_grid,
        view_sidebar,
        theme_light,
        theme_dark,
        theme_eye,
        theme_auto,
        file_close_pane,
        file_reopen,
        file_save: save_item,
        edit_toggle,
        go_back,
        go_forward,
        go_next_pane,
        go_prev_pane,
        recent_submenu,
        popup,
    };

    Ok((menu, handles))
}

/// 自绘顶栏（Windows）点 ☰ 时，在按钮下方弹出整套菜单（x、y 是窗口内的逻辑坐标）
#[tauri::command]
pub fn popup_menu<R: Runtime>(
    window: tauri::Window<R>,
    state: State<'_, MenuHandles<R>>,
    x: f64,
    y: f64,
) -> Result<(), String> {
    use tauri::menu::ContextMenu;
    let menu = state.popup.as_ref().ok_or("这个系统没有顶栏菜单")?;
    menu.popup_at(window, tauri::LogicalPosition::new(x, y))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn sync_menu_state<R: Runtime>(
    _app: AppHandle<R>,
    state: State<'_, MenuHandles<R>>,
    payload: MenuSyncPayload,
) -> Result<(), String> {
    state
        .view_source
        .set_enabled(payload.has_open_pane)
        .map_err(|e| e.to_string())?;
    state
        .view_source
        .set_checked(payload.has_open_pane && payload.mode == "source")
        .map_err(|e| e.to_string())?;

    state
        .view_preview
        .set_enabled(payload.has_open_pane && payload.can_preview)
        .map_err(|e| e.to_string())?;
    state
        .view_preview
        .set_checked(payload.has_open_pane && payload.can_preview && payload.mode == "preview")
        .map_err(|e| e.to_string())?;

    state
        .layout_row
        .set_checked(payload.layout == "row")
        .map_err(|e| e.to_string())?;
    state
        .layout_col
        .set_checked(payload.layout == "col")
        .map_err(|e| e.to_string())?;
    state
        .layout_grid
        .set_checked(payload.layout == "grid")
        .map_err(|e| e.to_string())?;

    state
        .view_sidebar
        .set_text(if payload.sidebar_hidden {
            "显示文件列表"
        } else {
            "隐藏文件列表"
        })
        .map_err(|e| e.to_string())?;

    state
        .theme_light
        .set_checked(payload.theme_mode == "light")
        .map_err(|e| e.to_string())?;
    state
        .theme_dark
        .set_checked(payload.theme_mode == "dark")
        .map_err(|e| e.to_string())?;
    state
        .theme_eye
        .set_checked(payload.theme_mode == "eye")
        .map_err(|e| e.to_string())?;
    state
        .theme_auto
        .set_checked(payload.theme_mode == "auto")
        .map_err(|e| e.to_string())?;

    state
        .file_close_pane
        .set_enabled(payload.pane_count > 0)
        .map_err(|e| e.to_string())?;
    state
        .file_reopen
        .set_enabled(payload.can_reopen)
        .map_err(|e| e.to_string())?;
    let _ = payload.is_dirty;
    state
        .file_save
        .set_enabled(payload.is_editing)
        .map_err(|e| e.to_string())?;
    state
        .edit_toggle
        .set_enabled(payload.can_edit)
        .map_err(|e| e.to_string())?;
    state
        .edit_toggle
        .set_text(if payload.is_editing {
            "退出编辑模式"
        } else {
            "进入编辑模式"
        })
        .map_err(|e| e.to_string())?;
    state
        .go_back
        .set_enabled(payload.can_go_back)
        .map_err(|e| e.to_string())?;
    state
        .go_forward
        .set_enabled(payload.can_go_forward)
        .map_err(|e| e.to_string())?;
    state
        .go_next_pane
        .set_enabled(payload.pane_count > 1)
        .map_err(|e| e.to_string())?;
    state
        .go_prev_pane
        .set_enabled(payload.pane_count > 1)
        .map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
pub fn update_recent_menu<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, MenuHandles<R>>,
    paths: Vec<String>,
) -> Result<(), String> {
    let existing = state.recent_submenu.items().map_err(|e| e.to_string())?;
    for item in existing {
        let _ = state.recent_submenu.remove(&item);
    }

    if paths.is_empty() {
        let empty = MenuItemBuilder::with_id("recent:empty", "（无最近文件）")
            .enabled(false)
            .build(&app)
            .map_err(|e| e.to_string())?;
        state
            .recent_submenu
            .append(&empty)
            .map_err(|e| e.to_string())?;
        return Ok(());
    }

    for p in paths.iter().take(10) {
        let label = Path::new(p)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(p.as_str());
        let id = format!("recent:open:{p}");
        let item = MenuItemBuilder::with_id(id, label)
            .build(&app)
            .map_err(|e| e.to_string())?;
        state
            .recent_submenu
            .append(&item)
            .map_err(|e| e.to_string())?;
    }

    let sep = PredefinedMenuItem::separator(&app).map_err(|e| e.to_string())?;
    let clear_item = MenuItemBuilder::with_id("recent:clear", "清除最近打开")
        .build(&app)
        .map_err(|e| e.to_string())?;
    state
        .recent_submenu
        .append(&sep)
        .map_err(|e| e.to_string())?;
    state
        .recent_submenu
        .append(&clear_item)
        .map_err(|e| e.to_string())?;

    Ok(())
}

pub fn emit_menu_action<R: Runtime>(app: &AppHandle<R>, action_id: &str) {
    let windows = app.webview_windows();
    let target = windows
        .values()
        .find(|w| w.is_focused().unwrap_or(false))
        .or_else(|| windows.get("main"));
    if let Some(win) = target {
        // 主窗口藏起来时：关窗口不用再做什么；其他菜单动作先把它显示出来再执行
        if !win.is_visible().unwrap_or(true) {
            if action_id == "window:close" {
                return;
            }
            crate::show_main_window(app);
        }
        if action_id == "window:close" {
            // 走正常的关闭流程，前端的「未保存提醒」仍会生效
            let _ = win.close();
            return;
        }
        let _ = app.emit_to(win.label(), "menu-action", action_id.to_string());
    }
}
