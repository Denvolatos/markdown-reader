//! 系统相关的小命令：默认打开程序、系统信息、在 Finder / 资源管理器中显示设置文件。

use serde::Serialize;
use std::process::Command;
use tauri::Manager;

/// 本软件负责的 Markdown 内容类型（与 tauri.macos.conf.json 的 contentTypes 一致）。
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const MARKDOWN_UTI: &str = "net.daringfireball.markdown";

#[cfg(target_os = "macos")]
mod ls {
    use std::ffi::{c_char, c_void, CString};

    type CFStringRef = *const c_void;
    const UTF8: u32 = 0x0800_0100;
    const ROLES_ALL: u32 = 0xFFFF_FFFF;

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFStringCreateWithCString(alloc: *const c_void, s: *const c_char, enc: u32)
            -> CFStringRef;
        fn CFStringGetCString(s: CFStringRef, buf: *mut c_char, size: isize, enc: u32) -> u8;
        fn CFRelease(cf: *const c_void);
    }

    #[link(name = "CoreServices", kind = "framework")]
    unsafe extern "C" {
        fn LSCopyDefaultRoleHandlerForContentType(content_type: CFStringRef, role: u32)
            -> CFStringRef;
        fn LSSetDefaultRoleHandlerForContentType(
            content_type: CFStringRef,
            role: u32,
            bundle_id: CFStringRef,
        ) -> i32;
    }

    struct CfString(CFStringRef);

    impl CfString {
        fn new(s: &str) -> Option<Self> {
            let c = CString::new(s).ok()?;
            let r = unsafe { CFStringCreateWithCString(std::ptr::null(), c.as_ptr(), UTF8) };
            (!r.is_null()).then_some(Self(r))
        }
    }

    impl Drop for CfString {
        fn drop(&mut self) {
            unsafe { CFRelease(self.0) };
        }
    }

    pub fn default_handler(uti: &str) -> Option<String> {
        let ct = CfString::new(uti)?;
        let r = unsafe { LSCopyDefaultRoleHandlerForContentType(ct.0, ROLES_ALL) };
        if r.is_null() {
            return None;
        }
        let owned = CfString(r);
        let mut buf = vec![0 as c_char; 512];
        let ok = unsafe { CFStringGetCString(owned.0, buf.as_mut_ptr(), buf.len() as isize, UTF8) };
        if ok == 0 {
            return None;
        }
        let bytes: Vec<u8> = buf.iter().take_while(|&&b| b != 0).map(|&b| b as u8).collect();
        String::from_utf8(bytes).ok()
    }

    pub fn set_default_handler(uti: &str, bundle_id: &str) -> Result<(), i32> {
        let ct = CfString::new(uti).ok_or(-1)?;
        let id = CfString::new(bundle_id).ok_or(-1)?;
        let status = unsafe { LSSetDefaultRoleHandlerForContentType(ct.0, ROLES_ALL, id.0) };
        if status == 0 {
            Ok(())
        } else {
            Err(status)
        }
    }
}

#[derive(Serialize)]
pub struct DefaultAppStatus {
    /// 本软件是否已是 .md 的默认打开程序
    is_default: bool,
    /// 当前默认程序的名字（查不到名字时退回 bundle id）
    current: Option<String>,
}

/// 由 bundle id 找到程序的显示名（如 com.apple.TextEdit → 文本编辑）
#[cfg(target_os = "macos")]
fn app_display_name(bundle_id: &str) -> Option<String> {
    let query = format!("kMDItemCFBundleIdentifier == '{}'", bundle_id.replace('\'', ""));
    let path = run_trim("mdfind", &[&query]);
    let first = path.lines().next()?.trim().to_string();
    if first.is_empty() {
        return None;
    }
    let name = run_trim("mdls", &["-name", "kMDItemDisplayName", "-raw", &first]);
    let name = name.trim_end_matches(".app").to_string();
    (!name.is_empty() && name != "(null)").then_some(name)
}

#[tauri::command]
pub fn default_app_status(app: tauri::AppHandle) -> DefaultAppStatus {
    let me = app.config().identifier.clone();
    #[cfg(target_os = "macos")]
    let current = ls::default_handler(MARKDOWN_UTI);
    #[cfg(not(target_os = "macos"))]
    let current: Option<String> = None;
    let is_default = current
        .as_deref()
        .is_some_and(|c| c.eq_ignore_ascii_case(&me));
    #[cfg(target_os = "macos")]
    let current = current.map(|id| app_display_name(&id).unwrap_or(id));
    DefaultAppStatus { is_default, current }
}

#[tauri::command]
pub fn set_as_default_app(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let me = app.config().identifier.clone();
        ls::set_default_handler(MARKDOWN_UTI, &me)
            .map_err(|code| format!("系统拒绝了设置（错误码 {code}）"))
    }
    // Windows 不允许程序自己改默认打开方式，只能带用户去系统设置里选
    #[cfg(windows)]
    {
        let _ = app;
        run_hidden("cmd", &["/C", "start", "", "ms-settings:defaultapps"])
            .map(|_| ())
            .map_err(|e| format!("无法打开系统设置：{e}"))
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = app;
        Err("当前系统暂不支持".to_string())
    }
}

#[derive(Serialize)]
pub struct SystemInfo {
    os_name: String,
    os_version: String,
    arch: String,
    chip: String,
}

/// Windows 下启动命令行小工具时不要闪出黑色窗口
#[cfg(windows)]
fn run_hidden(cmd: &str, args: &[&str]) -> std::io::Result<std::process::Child> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    Command::new(cmd)
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
}

/// 读注册表里的一个值：「名字    REG_SZ    值」或「名字    REG_DWORD    0x1c7d」。
/// 不用 `cmd /c ver`：它的输出随系统语言变（中文是「版本」不是「Version」），编码也不是 UTF-8
#[cfg(windows)]
fn reg_value(key: &str, name: &str) -> String {
    let out = run_trim("reg", &["query", key, "/v", name]);
    for kind in ["REG_SZ", "REG_DWORD"] {
        if let Some(v) = out.split(kind).nth(1) {
            let v = v.trim();
            if kind == "REG_DWORD" {
                return v
                    .strip_prefix("0x")
                    .and_then(|h| u32::from_str_radix(h, 16).ok())
                    .map(|n| n.to_string())
                    .unwrap_or_default();
            }
            return v.to_string();
        }
    }
    String::new()
}

#[cfg(windows)]
const WIN_VERSION_KEY: &str = r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion";

/// Windows 的内部版本号（Windows 11 从 22000 开始），只查一次；查不到返回 0
#[cfg(windows)]
pub fn windows_build() -> u32 {
    static BUILD: std::sync::OnceLock<u32> = std::sync::OnceLock::new();
    *BUILD.get_or_init(|| {
        reg_value(WIN_VERSION_KEY, "CurrentBuildNumber")
            .parse()
            .unwrap_or(0)
    })
}

fn run_trim(cmd: &str, args: &[&str]) -> String {
    let mut c = Command::new(cmd);
    c.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    c.output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

#[tauri::command]
pub fn system_info() -> SystemInfo {
    #[cfg(windows)]
    {
        // 10.0.内部版本号.修订号，例如 10.0.26300.7309
        let build = windows_build();
        let ubr = reg_value(WIN_VERSION_KEY, "UBR");
        let os_version = match (build, ubr.is_empty()) {
            (0, _) => String::new(),
            (b, true) => format!("10.0.{b}"),
            (b, false) => format!("10.0.{b}.{ubr}"),
        };
        let chip = reg_value(
            r"HKLM\HARDWARE\DESCRIPTION\System\CentralProcessor\0",
            "ProcessorNameString",
        );
        return SystemInfo {
            os_name: "Windows".to_string(),
            os_version,
            arch: std::env::consts::ARCH.to_string(),
            chip,
        };
    }
    #[cfg(not(windows))]
    SystemInfo {
        os_name: "macOS".to_string(),
        os_version: run_trim("sw_vers", &["-productVersion"]),
        arch: std::env::consts::ARCH.to_string(),
        chip: run_trim("sysctl", &["-n", "machdep.cpu.brand_string"]),
    }
}

#[tauri::command]
pub fn reveal_settings_file(app: tauri::AppHandle) -> Result<(), String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("找不到设置文件夹：{e}"))?;
    let file = dir.join("settings.json");
    let target = if file.exists() { file } else { dir };
    #[cfg(windows)]
    {
        // 资源管理器里选中该文件：explorer /select,路径
        return Command::new("explorer")
            .arg(format!("/select,{}", target.display()))
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("无法打开资源管理器：{e}"));
    }
    #[cfg(not(windows))]
    Command::new("open")
        .arg("-R")
        .arg(target)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("无法打开 Finder：{e}"))
}
