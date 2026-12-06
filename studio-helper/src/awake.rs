// SPDX-License-Identifier: Apache-2.0
//! `awake`: keep the computer and its screen awake while an unattended run records, then let them sleep again.
//!
//! Studio starts this and leaves its standard input open; when Studio closes it (or stops), the helper says Windows may
//! sleep again and ends. A screen that turned off would stop the window pictures a take needs.

#[cfg(any(windows, target_os = "macos"))]
use crate::say;

#[cfg(windows)]
pub fn run() -> Result<(), String> {
    use windows::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED};
    let before = unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED) };
    if before.0 == 0 {
        return Err("Windows did not agree to keep the computer awake.".into());
    }
    say(serde_json::json!({ "event": "awake" }));
    // Wait until Studio closes standard input.
    let mut sink = String::new();
    while std::io::stdin().read_line(&mut sink).map(|n| n > 0).unwrap_or(false) {
        sink.clear();
    }
    unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
    say(serde_json::json!({ "event": "asleep-allowed" }));
    Ok(())
}

/// On a Mac, the Mac's own `caffeinate` keeps the computer, its disk and its screen awake for as long as this helper runs
/// (`-w` names this helper, so it lets go by itself if the helper is stopped).
#[cfg(target_os = "macos")]
pub fn run() -> Result<(), String> {
    let mut keeper = std::process::Command::new("/usr/bin/caffeinate")
        .args(["-d", "-i", "-m", "-s", "-w", &std::process::id().to_string()])
        .stdin(std::process::Stdio::null())
        .spawn()
        .map_err(|e| format!("The Mac did not agree to keep the computer awake: {e}"))?;
    say(serde_json::json!({ "event": "awake" }));
    let mut sink = String::new();
    while std::io::stdin().read_line(&mut sink).map(|n| n > 0).unwrap_or(false) {
        sink.clear();
    }
    let _ = keeper.kill();
    let _ = keeper.wait();
    say(serde_json::json!({ "event": "asleep-allowed" }));
    Ok(())
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn run() -> Result<(), String> {
    Err("Keeping the computer awake needs Windows or a Mac.".into())
}
