// Windows helpers the webview can't do itself:
// - mouse side buttons (WebView2 doesn't pass XBUTTON1/2 to the page) -> "side-button" event
// - dragging files out of the app (real Windows drag, so Explorer / other apps accept them)
// - Ctrl state at drop time (copy instead of move)

use std::path::PathBuf;
use tauri::Emitter;

#[cfg(windows)]
mod side {
    use std::sync::atomic::{AtomicIsize, Ordering};
    use std::sync::OnceLock;
    use tauri::{AppHandle, Emitter};
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, GetAncestor, GetMessageW, SetWindowsHookExW, WindowFromPoint, GA_ROOT, MSG, MSLLHOOKSTRUCT,
        WH_MOUSE_LL, WM_XBUTTONUP,
    };

    static APP: OnceLock<AppHandle> = OnceLock::new();
    static MAIN: AtomicIsize = AtomicIsize::new(0);

    // Only looks at side-button releases over our own window; everything passes on untouched.
    unsafe extern "system" fn hook(code: i32, wparam: usize, lparam: isize) -> isize {
        if code >= 0 && wparam as u32 == WM_XBUTTONUP {
            let info = &*(lparam as *const MSLLHOOKSTRUCT);
            let main = MAIN.load(Ordering::Relaxed);
            let w = WindowFromPoint(info.pt);
            if main != 0 && !w.is_null() && GetAncestor(w, GA_ROOT) as isize == main {
                if let Some(app) = APP.get() {
                    let back = (info.mouseData >> 16) & 0xffff == 1;
                    let _ = app.emit("side-button", if back { "back" } else { "forward" });
                }
            }
        }
        CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam)
    }

    pub fn start(app: AppHandle, hwnd: isize) {
        MAIN.store(hwnd, Ordering::Relaxed);
        if APP.set(app).is_err() {
            return;
        }
        std::thread::spawn(|| unsafe {
            let h = SetWindowsHookExW(WH_MOUSE_LL, Some(hook), GetModuleHandleW(std::ptr::null()), 0);
            if h.is_null() {
                return;
            }
            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {}
        });
    }
}

pub fn init(app: &tauri::App) {
    #[cfg(windows)]
    {
        use tauri::Manager;
        if let Some(w) = app.get_webview_window("main") {
            if let Ok(h) = w.hwnd() {
                side::start(app.handle().clone(), h.0 as isize);
            }
        }
    }
    #[cfg(not(windows))]
    let _ = app;
}

#[tauri::command]
pub fn ctrl_down() -> bool {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL};
        (GetAsyncKeyState(VK_CONTROL as i32) as u16 & 0x8000) != 0
    }
    #[cfg(not(windows))]
    false
}

/// Starts a Windows file drag of `paths` (icon = PNG bytes). Drops outside the app copy the files;
/// drops inside the app arrive as normal drop events. Emits "drag-done" (true = dropped) at the end.
#[tauri::command]
pub async fn start_drag(app: tauri::AppHandle, window: tauri::WebviewWindow, paths: Vec<String>, icon: Vec<u8>) -> Result<(), String> {
    let w = window.clone();
    window
        .run_on_main_thread(move || {
            let files: Vec<PathBuf> = paths.iter().map(PathBuf::from).filter(|p| p.exists()).collect();
            if files.is_empty() {
                return;
            }
            let done = app.clone();
            let r = drag::start_drag(
                &w,
                drag::DragItem::Files(files),
                drag::Image::Raw(icon),
                move |res, _| {
                    let _ = done.emit("drag-done", matches!(res, drag::DragResult::Dropped));
                },
                drag::Options::default(),
            );
            if r.is_err() {
                let _ = app.emit("drag-done", false);
            }
        })
        .map_err(|e| e.to_string())
}
