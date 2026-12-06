// SPDX-License-Identifier: Apache-2.0
//! Small things a take asks the Mac about one window, by the window number the shared core's window list gives
//! (`WindowInfo::handle` is the Mac's window number there): where it is, and whether it is showing.
//!
//! Places are in pixels on the whole desktop, the way the core gives displays on a Mac: a position in points times the
//! main display's scale (2 on a Retina screen). This file only builds on a Mac. It was type-checked from Windows and is
//! run by the tests on GitHub's Mac; treat what it says about a real screen as unproven until it has been tried on one.

use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2_core_foundation::{CFArray, CFRetained, CFString};
use objc2_core_graphics::{
    kCGWindowBounds, kCGWindowIsOnscreen, CGDisplayBounds, CGDisplayCopyDisplayMode, CGDisplayMode, CGMainDisplayID,
    CGWindowListCopyWindowInfo, CGWindowListOption,
};
use objc2_foundation::{NSArray, NSDictionary, NSNumber, NSString};

/// How many pixels there are to a point on the main display.
pub fn main_scale() -> f64 {
    let main = CGMainDisplayID();
    let bounds = CGDisplayBounds(main);
    let real = CGDisplayCopyDisplayMode(main).map(|mode| CGDisplayMode::pixel_width(Some(&mode)) as f64).unwrap_or(bounds.size.width);
    if bounds.size.width > 0.0 {
        (real / bounds.size.width).max(1.0)
    } else {
        1.0
    }
}

/// The Mac's description of one window, if it is still open.
fn window_info(id: u32) -> Option<Retained<NSDictionary<NSString, AnyObject>>> {
    let list: CFRetained<CFArray> = CGWindowListCopyWindowInfo(CGWindowListOption::OptionIncludingWindow, id)?;
    // A CFArray of CFDictionary is the same object as an NSArray of NSDictionary.
    let list: &NSArray<NSDictionary<NSString, AnyObject>> =
        unsafe { &*(CFRetained::as_ptr(&list).as_ptr() as *const NSArray<NSDictionary<NSString, AnyObject>>) };
    list.iter().next()
}

fn key(k: &CFString) -> &NSString {
    // A CFString is the same object as an NSString.
    unsafe { &*(k as *const CFString as *const NSString) }
}

/// Where the window is: left, top, right and bottom, in pixels on the whole desktop.
pub fn window_rect(id: u32) -> Option<(i32, i32, i32, i32)> {
    let info = window_info(id)?;
    let bounds = info.objectForKey(key(unsafe { kCGWindowBounds }))?.downcast::<NSDictionary>().ok()?;
    let bounds = unsafe { Retained::cast_unchecked::<NSDictionary<NSString, AnyObject>>(bounds) };
    let side = |name: &str| bounds.objectForKey(&NSString::from_str(name)).and_then(|v| v.downcast::<NSNumber>().ok()).map(|n| n.doubleValue());
    let (x, y, w, h) = (side("X")?, side("Y")?, side("Width")?, side("Height")?);
    let s = main_scale();
    Some(((x * s).round() as i32, (y * s).round() as i32, ((x + w) * s).round() as i32, ((y + h) * s).round() as i32))
}

/// Whether the window is open and on the screen (not minimized into the Dock, not hidden with its program).
pub fn window_shown(id: u32) -> bool {
    let Some(info) = window_info(id) else { return false };
    info.objectForKey(key(unsafe { kCGWindowIsOnscreen }))
        .and_then(|v| v.downcast::<NSNumber>().ok())
        .map(|n| n.boolValue())
        .unwrap_or(false)
}

/// Whether a file is on a disk of this Mac, not a network share (a mounted server is not "local" to the file system).
pub fn on_this_computer(path: &std::path::Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    let Ok(c) = std::ffi::CString::new(path.as_os_str().as_bytes()) else { return false };
    let mut fs: libc::statfs = unsafe { std::mem::zeroed() };
    // SAFETY: a path of our own ending in a zero, and a statfs of our own for the Mac to fill in.
    if unsafe { libc::statfs(c.as_ptr(), &mut fs) } != 0 {
        // Not there (yet): the parent folder says which disk it would be on.
        return path.parent().is_some_and(|p| p != path && on_this_computer(p));
    }
    fs.f_flags & libc::MNT_LOCAL as u32 != 0
}
