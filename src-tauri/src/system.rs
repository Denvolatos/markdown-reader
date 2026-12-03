//! 系统相关的小命令：默认打开程序、系统信息、在 Finder 中显示设置文件。

use serde::Serialize;
use std::process::Command;
use tauri::Manager;

/// 本软件负责的 Markdown 内容类型（与 tauri.conf.json 的 contentTypes 一致）。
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
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Err("当前系统暂不支持".to_string())
    }
}

#[derive(Serialize)]
pub struct SystemInfo {
    os_version: String,
    arch: String,
    chip: String,
}

fn run_trim(cmd: &str, args: &[&str]) -> String {
    Command::new(cmd)
        .args(args)
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

#[tauri::command]
pub fn system_info() -> SystemInfo {
    SystemInfo {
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
    Command::new("open")
        .arg("-R")
        .arg(target)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("无法打开 Finder：{e}"))
}
