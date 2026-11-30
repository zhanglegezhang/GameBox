//! 截取指定标题的窗口，输出 BMP（无需第三方图像库）。
//! 用法: shot.exe <窗口标题> <输出.bmp>

use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use windows_sys::Win32::Foundation::{HWND, RECT};
use windows_sys::Win32::Graphics::Gdi::{
  CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC,
  SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HGDIOBJ,
};
use windows_sys::Win32::Storage::Xps::PrintWindow;
use windows_sys::Win32::UI::WindowsAndMessaging::{
  FindWindowW, GetWindowRect, SetForegroundWindow, ShowWindow, SW_RESTORE,
};

fn wide(s: &str) -> Vec<u16> {
  OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
}

fn main() {
  let args: Vec<String> = std::env::args().collect();
  let title = args.get(1).cloned().unwrap_or_else(|| "GameBox".into());
  let out = args.get(2).cloned().unwrap_or_else(|| "shot.bmp".into());

  unsafe {
    let hwnd: HWND = FindWindowW(std::ptr::null(), wide(&title).as_ptr());
    if hwnd.is_null() {
      eprintln!("窗口未找到: {title}");
      std::process::exit(2);
    }
    SetForegroundWindow(hwnd);
    ShowWindow(hwnd, SW_RESTORE);

    let mut rect: RECT = std::mem::zeroed();
    GetWindowRect(hwnd, &mut rect);
    let w = rect.right - rect.left;
    let h = rect.bottom - rect.top;
    if w <= 0 || h <= 0 {
      eprintln!("窗口尺寸异常: {w}x{h}");
      std::process::exit(3);
    }

    let screen = GetDC(std::ptr::null_mut());
    let mem = CreateCompatibleDC(screen);

    let mut bi: BITMAPINFO = std::mem::zeroed();
    bi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
    bi.bmiHeader.biWidth = w;
    bi.bmiHeader.biHeight = -h; // 负值 = 自上而下
    bi.bmiHeader.biPlanes = 1;
    bi.bmiHeader.biBitCount = 32;
    bi.bmiHeader.biCompression = BI_RGB as u32;

    let mut bits: *mut std::ffi::c_void = std::ptr::null_mut();
    let dib = CreateDIBSection(mem, &bi, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
    if dib.is_null() || bits.is_null() {
      eprintln!("CreateDIBSection 失败");
      std::process::exit(4);
    }
    let old: HGDIOBJ = SelectObject(mem, dib);

    // PW_RENDERFULLCONTENT = 2，可抓到 DirectComposition/WebView2 内容
    let ok = PrintWindow(hwnd, mem, 2);
    if ok == 0 {
      eprintln!("PrintWindow 失败，尝试直接读位图");
    }

    let px = std::slice::from_raw_parts(bits as *const u8, (w * h * 4) as usize);

    // 写 BMP
    let mut file = Vec::with_capacity(54 + px.len());
    let size = (54 + px.len()) as u32;
    file.extend_from_slice(b"BM");
    file.extend_from_slice(&size.to_le_bytes());
    file.extend_from_slice(&[0, 0, 0, 0]);
    file.extend_from_slice(&54u32.to_le_bytes());
    file.extend_from_slice(&40u32.to_le_bytes());
    file.extend_from_slice(&w.to_le_bytes());
    file.extend_from_slice(&(-h).to_le_bytes());
    file.extend_from_slice(&1u16.to_le_bytes());
    file.extend_from_slice(&32u16.to_le_bytes());
    file.extend_from_slice(&0u32.to_le_bytes());
    file.extend_from_slice(&(px.len() as u32).to_le_bytes());
    file.extend_from_slice(&2835i32.to_le_bytes());
    file.extend_from_slice(&2835i32.to_le_bytes());
    file.extend_from_slice(&0u32.to_le_bytes());
    file.extend_from_slice(&0u32.to_le_bytes());
    file.extend_from_slice(px);

    std::fs::write(&out, &file).expect("写入失败");
    SelectObject(mem, old);
    DeleteObject(dib);
    DeleteDC(mem);
    ReleaseDC(std::ptr::null_mut(), screen);
    println!("saved {out} {w}x{h}");
  }
}
