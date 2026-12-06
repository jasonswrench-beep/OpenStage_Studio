// SPDX-License-Identifier: Apache-2.0
// Only for a Mac build. ONNX Runtime's prebuilt library (which runs the Kokoro voice) asks which macOS it is on through a
// small function that lives in clang's own runtime library (`___isPlatformVersionAtLeast`, in libclang_rt.osx.a). Rust links
// programs without that library, so the helper would not link; this names it to the linker. On Windows it does nothing.

use std::path::PathBuf;
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }
    // Where clang keeps its runtime libraries for the Mac (Xcode's or the command line tools'). Building for a Mac from
    // another system (a check only, never linked) finds none, and that is fine.
    let Some(dir) = Command::new("cc")
        .arg("--print-runtime-dir")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| PathBuf::from(String::from_utf8_lossy(&o.stdout).trim()))
        .filter(|d| d.join("libclang_rt.osx.a").is_file())
    else {
        println!("cargo:warning=clang's runtime library for the Mac was not found; the helper may not link.");
        return;
    };
    println!("cargo:rustc-link-search=native={}", dir.display());
    println!("cargo:rustc-link-lib=static=clang_rt.osx");
}
