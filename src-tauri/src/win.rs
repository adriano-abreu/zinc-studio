//! Thin Win32 helpers: monitors, the cursor, top-level windows and their thumbnails.
//! Every rect here is in physical pixels (the process is per-monitor DPI aware).

use base64::Engine;
use serde::Serialize;
use std::ffi::c_void;
use windows::core::BOOL;
use windows::Win32::Foundation::{HWND, LPARAM, POINT, RECT};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, EnumDisplayMonitors, GetDC, GetMonitorInfoW, ReleaseDC,
    SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HDC, HMONITOR, MONITORINFO, MONITORINFOEXW,
};
use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::WindowsAndMessaging::*;

#[derive(Clone, Copy, Debug, Serialize, PartialEq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

impl Rect {
    fn from(r: RECT) -> Rect {
        Rect { x: r.left, y: r.top, w: r.right - r.left, h: r.bottom - r.top }
    }
    pub fn contains(&self, x: i32, y: i32) -> bool {
        x >= self.x && y >= self.y && x < self.x + self.w && y < self.y + self.h
    }
}

/// One monitor, in `EnumDisplayMonitors` order (the order ffmpeg's gfxcapture numbers them in).
#[derive(Clone, Debug)]
pub struct Display {
    /// "DISPLAY1": the device name without the `\\.\` prefix; stable while the app runs.
    pub id: String,
    pub index: usize,
    pub bounds: Rect,
    pub work: Rect,
    pub scale: f64,
    pub primary: bool,
}

pub fn displays() -> Vec<Display> {
    unsafe extern "system" fn each(m: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> BOOL {
        let list = &mut *(data.0 as *mut Vec<HMONITOR>);
        list.push(m);
        BOOL(1)
    }
    let mut handles: Vec<HMONITOR> = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(each), LPARAM(&mut handles as *mut _ as isize));
    }
    handles
        .into_iter()
        .enumerate()
        .filter_map(|(index, m)| unsafe {
            let mut info = MONITORINFOEXW::default();
            info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
            if !GetMonitorInfoW(m, &mut info as *mut _ as *mut MONITORINFO).as_bool() {
                return None;
            }
            let name = String::from_utf16_lossy(&info.szDevice);
            let name = name.trim_end_matches('\0').trim_start_matches("\\\\.\\").to_string();
            let (mut dx, mut dy) = (96u32, 96u32);
            let _ = GetDpiForMonitor(m, MDT_EFFECTIVE_DPI, &mut dx, &mut dy);
            Some(Display {
                id: name,
                index,
                bounds: Rect::from(info.monitorInfo.rcMonitor),
                work: Rect::from(info.monitorInfo.rcWork),
                scale: dx as f64 / 96.0,
                primary: info.monitorInfo.dwFlags & 1 != 0, // MONITORINFOF_PRIMARY
            })
        })
        .collect()
}

/// The monitor's model name ("DELL U2720Q") for a display id ("DISPLAY1"), read from its EDID.
/// `None` when Windows doesn't know one (some built-in laptop panels).
///
/// Used for labels instead of a number: neither the `EnumDisplayMonitors` order nor the
/// DISPLAYn suffix reliably matches the number Windows shows in Settings › Display.
pub fn monitor_name(id: &str) -> Option<String> {
    use windows::Win32::Devices::Display::*;
    use windows::Win32::Foundation::ERROR_SUCCESS;

    fn wide(s: &[u16]) -> String {
        String::from_utf16_lossy(&s[..s.iter().position(|&c| c == 0).unwrap_or(s.len())]).trim().to_string()
    }

    unsafe {
        let (mut np, mut nm) = (0u32, 0u32);
        if GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut np, &mut nm) != ERROR_SUCCESS {
            return None;
        }
        let mut paths = vec![DISPLAYCONFIG_PATH_INFO::default(); np as usize];
        let mut modes = vec![DISPLAYCONFIG_MODE_INFO::default(); nm as usize];
        if QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &mut np, paths.as_mut_ptr(), &mut nm, modes.as_mut_ptr(), None)
            != ERROR_SUCCESS
        {
            return None;
        }
        paths.truncate(np as usize);
        for p in &paths {
            let mut src = DISPLAYCONFIG_SOURCE_DEVICE_NAME::default();
            src.header.r#type = DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME;
            src.header.size = std::mem::size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32;
            src.header.adapterId = p.sourceInfo.adapterId;
            src.header.id = p.sourceInfo.id;
            if DisplayConfigGetDeviceInfo(&mut src.header) != 0 {
                continue;
            }
            if wide(&src.viewGdiDeviceName).trim_start_matches("\\\\.\\") != id {
                continue;
            }
            let mut tgt = DISPLAYCONFIG_TARGET_DEVICE_NAME::default();
            tgt.header.r#type = DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME;
            tgt.header.size = std::mem::size_of::<DISPLAYCONFIG_TARGET_DEVICE_NAME>() as u32;
            tgt.header.adapterId = p.targetInfo.adapterId;
            tgt.header.id = p.targetInfo.id;
            if DisplayConfigGetDeviceInfo(&mut tgt.header) != 0 {
                continue;
            }
            let name = wide(&tgt.monitorFriendlyDeviceName);
            return (!name.is_empty()).then_some(name);
        }
        None
    }
}

pub fn primary_display() -> Display {
    let all = displays();
    all.iter().find(|d| d.primary).cloned().or_else(|| all.first().cloned()).expect("nenhum monitor encontrado")
}

pub fn display_by_id(id: &str) -> Display {
    displays().into_iter().find(|d| d.id == id).unwrap_or_else(primary_display)
}

pub fn cursor_pos() -> (i32, i32) {
    let mut p = POINT::default();
    unsafe {
        let _ = GetCursorPos(&mut p);
    }
    (p.x, p.y)
}

pub fn display_at(x: i32, y: i32) -> Display {
    displays().into_iter().find(|d| d.bounds.contains(x, y)).unwrap_or_else(primary_display)
}

pub fn display_near_cursor() -> Display {
    let (x, y) = cursor_pos();
    display_at(x, y)
}

fn hwnd(h: u64) -> HWND {
    HWND(h as usize as *mut c_void)
}

/// The HWND inside a source id ("window:<hwnd>:0"), or None for screens.
pub fn hwnd_of(source_id: &str) -> Option<u64> {
    let rest = source_id.strip_prefix("window:")?;
    rest.split(':').next()?.parse().ok()
}

pub fn is_window(h: u64) -> bool {
    unsafe { IsWindow(Some(hwnd(h))).as_bool() }
}

/// The visible frame of the window (without the drop shadow), or None once it is gone.
pub fn window_rect(h: u64) -> Option<Rect> {
    if !is_window(h) {
        return None;
    }
    let mut r = RECT::default();
    unsafe {
        DwmGetWindowAttribute(hwnd(h), DWMWA_EXTENDED_FRAME_BOUNDS, &mut r as *mut _ as *mut c_void, std::mem::size_of::<RECT>() as u32)
            .ok()?;
    }
    Some(Rect::from(r))
}

/// The window's content area, without title bar and borders, or None once it is gone.
pub fn client_rect(h: u64) -> Option<Rect> {
    if !is_window(h) {
        return None;
    }
    let mut r = RECT::default();
    let mut p = POINT::default();
    unsafe {
        GetClientRect(hwnd(h), &mut r).ok()?;
        if !windows::Win32::Graphics::Gdi::ClientToScreen(hwnd(h), &mut p).as_bool() {
            return None;
        }
    }
    Some(Rect { x: p.x, y: p.y, w: r.right - r.left, h: r.bottom - r.top })
}

#[derive(Clone, Copy, Debug)]
pub enum RectKind {
    Frame,
    Client,
}

impl RectKind {
    pub fn read(self, h: u64) -> Option<Rect> {
        match self {
            RectKind::Frame => window_rect(h),
            RectKind::Client => client_rect(h),
        }
    }
}

/// Which part of the window a capture of `size` shows. Windows Graphics Capture usually
/// returns the whole frame, but for some windows only the content area.
pub fn captured_rect(h: u64, size: (i32, i32)) -> Option<(RectKind, Rect)> {
    let near = |r: &Rect| (r.w - size.0).abs() <= 2 && (r.h - size.1).abs() <= 2;
    let frame = window_rect(h);
    let client = client_rect(h);
    if let Some(c) = client {
        if !frame.as_ref().map(near).unwrap_or(false) && near(&c) {
            return Some((RectKind::Client, c));
        }
    }
    frame.map(|f| (RectKind::Frame, f))
}

/// Un-minimize the window and bring it to the front, so the recording starts on it.
pub fn focus_window(h: u64) {
    if !is_window(h) {
        return;
    }
    unsafe {
        if IsIconic(hwnd(h)).as_bool() {
            let _ = ShowWindow(hwnd(h), SW_RESTORE);
        }
        let _ = SetForegroundWindow(hwnd(h));
    }
}

/// Show without taking focus (Electron's showInactive).
pub fn show_inactive(h: u64) {
    unsafe {
        let _ = ShowWindow(hwnd(h), SW_SHOWNOACTIVATE);
    }
}

/// Asks every window to repaint. Windows Graphics Capture only hands out a frame when the
/// screen changes, so on a still screen ffmpeg waits forever for its first one; a repaint
/// makes DWM compose (and deliver) a frame without changing a pixel.
pub fn nudge_repaint() {
    use windows::Win32::Graphics::Gdi::{RedrawWindow, RDW_ALLCHILDREN, RDW_ERASE, RDW_FRAME, RDW_INVALIDATE};
    unsafe {
        let _ = RedrawWindow(None, None, None, RDW_INVALIDATE | RDW_ERASE | RDW_FRAME | RDW_ALLCHILDREN);
    }
}

/// Put a topmost window above the other topmost ones, without activating it.
pub fn raise_topmost(h: u64) {
    unsafe {
        let _ = SetWindowPos(hwnd(h), Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }
}

// ---------- windows that can be recorded ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub id: String,
    pub name: String,
    pub kind: &'static str,
    pub display_id: String,
    pub thumbnail: String,
    pub icon: Option<String>,
    pub size: Option<Size>,
}

#[derive(Serialize, Clone, Copy)]
pub struct Size {
    pub width: i32,
    pub height: i32,
}

/// Visible top-level windows with a title, the way the window picker lists them.
pub fn list_windows() -> Vec<(u64, String)> {
    unsafe extern "system" fn each(h: HWND, data: LPARAM) -> BOOL {
        let list = &mut *(data.0 as *mut Vec<(u64, String)>);
        if !IsWindowVisible(h).as_bool() || IsIconic(h).as_bool() {
            return BOOL(1);
        }
        let ex = GetWindowLongW(h, GWL_EXSTYLE) as u32;
        if ex & WS_EX_TOOLWINDOW.0 != 0 {
            return BOOL(1);
        }
        if GetWindow(h, GW_OWNER).map(|o| !o.is_invalid()).unwrap_or(false) {
            return BOOL(1);
        }
        let mut cloaked: u32 = 0;
        let _ = DwmGetWindowAttribute(h, DWMWA_CLOAKED, &mut cloaked as *mut _ as *mut c_void, 4);
        if cloaked != 0 {
            return BOOL(1);
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(h, Some(&mut pid));
        if pid == std::process::id() {
            return BOOL(1);
        }
        let mut buf = [0u16; 512];
        let n = GetWindowTextW(h, &mut buf);
        if n <= 0 {
            return BOOL(1);
        }
        let title = String::from_utf16_lossy(&buf[..n as usize]);
        if title.trim().is_empty() || title == "Program Manager" {
            return BOOL(1);
        }
        list.push((h.0 as usize as u64, title));
        BOOL(1)
    }
    let mut out: Vec<(u64, String)> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(each), LPARAM(&mut out as *mut _ as isize));
    }
    out
}

/// A 32-bit top-down DIB section and the DC it is selected into.
struct Canvas {
    dc: HDC,
    bits: *mut u8,
    w: i32,
    h: i32,
    bmp: windows::Win32::Graphics::Gdi::HBITMAP,
    old: windows::Win32::Graphics::Gdi::HGDIOBJ,
}

impl Canvas {
    unsafe fn new(w: i32, h: i32) -> Option<Canvas> {
        let screen = GetDC(None);
        let dc = CreateCompatibleDC(Some(screen));
        ReleaseDC(None, screen);
        let mut info = BITMAPINFO::default();
        info.bmiHeader = BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        };
        let mut bits: *mut c_void = std::ptr::null_mut();
        let bmp = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0).ok()?;
        let old = SelectObject(dc, bmp.into());
        Some(Canvas { dc, bits: bits as *mut u8, w, h, bmp, old })
    }

    /// BGRA → RGBA pixels.
    unsafe fn rgba(&self, keep_alpha: bool) -> Vec<u8> {
        let len = (self.w * self.h * 4) as usize;
        let src = std::slice::from_raw_parts(self.bits, len);
        let mut out = Vec::with_capacity(len);
        for px in src.chunks_exact(4) {
            out.extend_from_slice(&[px[2], px[1], px[0], if keep_alpha { px[3] } else { 255 }]);
        }
        out
    }
}

impl Drop for Canvas {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.dc, self.old);
            let _ = DeleteObject(self.bmp.into());
            let _ = DeleteDC(self.dc);
        }
    }
}

fn data_url(img: &image::RgbaImage, jpeg: bool) -> Option<String> {
    let mut buf = std::io::Cursor::new(Vec::new());
    if jpeg {
        image::DynamicImage::ImageRgba8(img.clone()).to_rgb8().write_to(&mut buf, image::ImageFormat::Jpeg).ok()?;
    } else {
        img.write_to(&mut buf, image::ImageFormat::Png).ok()?;
    }
    let mime = if jpeg { "image/jpeg" } else { "image/png" };
    Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(buf.into_inner())))
}

/// A picture of the window (even when covered), scaled to fit max_w × max_h.
pub fn window_thumbnail(h: u64, max_w: u32, max_h: u32) -> Option<String> {
    let r = window_rect(h)?;
    let mut full = RECT::default();
    unsafe { GetWindowRect(hwnd(h), &mut full).ok()? };
    let (fw, fh) = (full.right - full.left, full.bottom - full.top);
    if fw <= 0 || fh <= 0 || r.w <= 0 || r.h <= 0 {
        return None;
    }
    let pixels = unsafe {
        let canvas = Canvas::new(fw, fh)?;
        // PW_RENDERFULLCONTENT (2) also draws DirectComposition content (browsers, UWP).
        if !PrintWindow(hwnd(h), canvas.dc, PRINT_WINDOW_FLAGS(2)).as_bool() {
            return None;
        }
        canvas.rgba(false)
    };
    let img = image::RgbaImage::from_raw(fw as u32, fh as u32, pixels)?;
    // Drop the invisible resize borders around the visible frame.
    let (ox, oy) = ((r.x - full.left).max(0) as u32, (r.y - full.top).max(0) as u32);
    let (cw, ch) = ((r.w as u32).min(fw as u32 - ox), (r.h as u32).min(fh as u32 - oy));
    let img = image::imageops::crop_imm(&img, ox, oy, cw, ch).to_image();
    let scale = (max_w as f64 / cw as f64).min(max_h as f64 / ch as f64).min(1.0);
    let (tw, th) = (((cw as f64 * scale) as u32).max(1), ((ch as f64 * scale) as u32).max(1));
    let thumb = image::imageops::resize(&img, tw, th, image::imageops::FilterType::Triangle);
    data_url(&thumb, true)
}

/// The window's (or its program's) icon as a PNG data URL.
pub fn window_icon(h: u64) -> Option<String> {
    unsafe {
        let mut res: usize = 0;
        let _ = SendMessageTimeoutW(hwnd(h), WM_GETICON, windows::Win32::Foundation::WPARAM(ICON_BIG as usize), LPARAM(0), SMTO_ABORTIFHUNG, 100, Some(&mut res));
        if res == 0 {
            res = GetClassLongPtrW(hwnd(h), GCLP_HICON);
        }
        if res == 0 {
            let _ = SendMessageTimeoutW(hwnd(h), WM_GETICON, windows::Win32::Foundation::WPARAM(ICON_SMALL2 as usize), LPARAM(0), SMTO_ABORTIFHUNG, 100, Some(&mut res));
        }
        if res == 0 {
            res = GetClassLongPtrW(hwnd(h), GCLP_HICONSM);
        }
        if res == 0 {
            return None;
        }
        let icon = HICON(res as *mut c_void);
        let size = 32;
        let canvas = Canvas::new(size, size)?;
        DrawIconEx(canvas.dc, 0, 0, icon, size, size, 0, None, DI_NORMAL).ok()?;
        let mut px = canvas.rgba(true);
        // Icons without an alpha channel come out fully transparent; make them opaque.
        if px.chunks_exact(4).all(|p| p[3] == 0) {
            px.chunks_exact_mut(4).for_each(|p| p[3] = 255);
        }
        let img = image::RgbaImage::from_raw(size as u32, size as u32, px)?;
        data_url(&img, false)
    }
}

pub fn list_sources() -> Vec<Source> {
    list_windows()
        .into_iter()
        .filter(|(_, name)| !name.starts_with("Zinc Studio"))
        .filter_map(|(h, name)| {
            let rect = window_rect(h)?;
            if rect.w < 40 || rect.h < 40 {
                return None;
            }
            let display = display_at(rect.x + rect.w / 2, rect.y + rect.h / 2);
            Some(Source {
                id: format!("window:{h}:0"),
                name,
                kind: "window",
                display_id: display.id,
                thumbnail: window_thumbnail(h, 480, 270).unwrap_or_default(),
                icon: window_icon(h),
                size: Some(Size { width: rect.w, height: rect.h }),
            })
        })
        .collect()
}
