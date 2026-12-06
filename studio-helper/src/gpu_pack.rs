// SPDX-License-Identifier: Apache-2.0
//! The GPU Voice Pack: an optional, separate installer (made in the PrismQDA repository, offered by Prism Hub and OpenStage
//! Hub) that holds NVIDIA's CUDA runtime and cuDNN for every app of both suites. Studio's own installer carries none of
//! NVIDIA's files, and Studio works without the pack (the voice runs on the processor, or on the card through DirectML).
//!
//! The pack installs to `%ProgramData%\GPU Voice Pack`, with its DLLs in `bin` and `version.json` (`{"version": "..."}`)
//! written last. Any account can make folders under %ProgramData% and, by default, add files to one, so the folder is
//! trusted only when it, its `version.json`, its `bin` folder and every file in `bin` are kept to this person, Windows
//! itself and the Administrators group (the same test the hubs use before they count the pack as installed), and none of
//! them is a link to somewhere else. A folder that fails is never put on the voice's search path: another account could
//! otherwise plant a DLL that Studio's helper would load.
//!
//! `gpu-pack` says `{"event":"gpu-pack","nvidia":..,"pack":{"state":"installed"|"missing"|"refused",..}}` for the window.

use std::path::{Path, PathBuf};

/// The pack's folder name under %ProgramData%, as both hubs' catalogs give it.
pub const FOLDER_NAME: &str = "GPU Voice Pack";
/// NVIDIA's PCI vendor number, as the hubs' catalogs give it (`requiresGpuVendor`).
#[cfg_attr(not(windows), allow(dead_code))]
const NVIDIA: u32 = 0x10DE;
/// The most a version.json may be. It holds one small JSON object.
const MOST_VERSION_FILE_BYTES: u64 = 4096;
/// The most files `bin` may hold before the folder is refused rather than checked one by one.
const MOST_FILES: usize = 400;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Pack {
    /// Installed and kept to this person and the system: its DLL folder may be used.
    Installed { version: String, bin: PathBuf },
    /// No pack here (no folder, or no version.json that reads).
    Missing,
    /// Something is there but it cannot be trusted; why, in words.
    Refused(String),
}

/// `gpu-pack`: whether this computer has an NVIDIA card, and the pack's state.
pub fn run() -> Result<(), String> {
    let nvidia = nvidia_present();
    let pack = pack();
    let pack_json = match &pack {
        Pack::Installed { version, bin } => serde_json::json!({ "state": "installed", "version": version, "folder": bin.parent().map(|p| p.display().to_string()) }),
        Pack::Missing => serde_json::json!({ "state": "missing" }),
        Pack::Refused(why) => serde_json::json!({ "state": "refused", "why": why }),
    };
    crate::say(serde_json::json!({ "event": "gpu-pack", "nvidia": nvidia, "pack": pack_json }));
    Ok(())
}

/// The pack on this computer, checked.
pub fn pack() -> Pack {
    match program_data() {
        Some(base) => check_folder(&base.join(FOLDER_NAME), &|p: &Path| kept_to_me_or_system(p)),
        None => Pack::Missing,
    }
}

/// The pack's folder checked: present, its version.json readable, and everything kept (by `kept`, Windows' permissions in
/// use; a stand-in in tests).
///
/// The folder itself is checked first, before anything is read through it. `kept_to_me_or_system` reads a path's owner
/// and permissions on the very handle it tests for a link, so a junction swapped in after the link test cannot pass for a
/// kept folder; and once a real folder is found kept, no other account can turn it into a link or rename it (that needs
/// DELETE on it or delete-child on %ProgramData%, which ordinary accounts do not have). Everything below it is then
/// fixed to the accounts it is kept to.
pub fn check_folder(folder: &Path, kept: &dyn Fn(&Path) -> bool) -> Pack {
    let Ok(meta) = std::fs::symlink_metadata(folder) else { return Pack::Missing };
    if !meta.is_dir() && !is_link(&meta) {
        return Pack::Missing;
    }
    // Made by another account, or open to one, or a link: the pack's installer refuses such a folder too, so only an
    // administrator removing it lets the pack be installed.
    if is_link(&meta) || !kept(folder) {
        return Pack::Refused(format!(
            "{} was made by another account on this computer, or another account can change it, so it is not used. An administrator has to delete that folder before the GPU Voice Pack can be installed from the Hub.",
            folder.display()
        ));
    }
    let file = folder.join("version.json");
    if !file.exists() {
        return Pack::Missing;
    }
    // Something inside the person's own folder is open to another account: installing the pack again replaces it.
    let shared = || Pack::Refused(format!("Part of {} can be changed by another account on this computer, so it is not used. Install the GPU Voice Pack again from the Hub; if that does not help, an administrator has to delete that folder.", folder.display()));
    if !plain_and_kept(&file, kept) {
        return shared();
    }
    let Some(version) = read_version_file(&file) else {
        return Pack::Refused(format!("{} does not say which release of the GPU Voice Pack is installed. Reinstall it from the Hub.", file.display()));
    };
    let bin = folder.join("bin");
    match std::fs::symlink_metadata(&bin) {
        Ok(m) if m.is_dir() && !is_link(&m) => {}
        _ => return Pack::Refused(format!("The GPU Voice Pack has no bin folder in {}. Reinstall it from the Hub.", folder.display())),
    }
    if !kept(&bin) {
        return shared();
    }
    let Ok(entries) = std::fs::read_dir(&bin) else { return shared() };
    let mut count = 0;
    for entry in entries {
        count += 1;
        let Ok(entry) = entry else { return shared() };
        if count > MOST_FILES || !plain_and_kept(&entry.path(), kept) {
            return shared();
        }
    }
    Pack::Installed { version, bin }
}

/// A file (not a folder or a link) that is kept.
fn plain_and_kept(path: &Path, kept: &dyn Fn(&Path) -> bool) -> bool {
    matches!(std::fs::symlink_metadata(path), Ok(m) if m.is_file() && !is_link(&m)) && kept(path)
}

/// A symbolic link or a junction (any reparse point).
fn is_link(meta: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return true;
        }
    }
    meta.file_type().is_symlink()
}

/// The release a version.json says is installed (`{"version": "1.0.0"}`), or nothing when it is not such a file.
pub fn read_version_file(path: &Path) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MOST_VERSION_FILE_BYTES {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    let text = String::from_utf8(bytes).ok()?;
    let value: serde_json::Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
    let version = value.as_object()?.get("version")?.as_str()?.trim().trim_start_matches('v').to_string();
    let plain = !version.is_empty()
        && version.len() <= 64
        && version.starts_with(|c: char| c.is_ascii_digit())
        && version.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+'));
    plain.then_some(version)
}

/// %ProgramData% (C:\ProgramData), from Windows itself rather than the environment, which a parent program could set.
#[cfg(windows)]
fn program_data() -> Option<PathBuf> {
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::UI::Shell::{FOLDERID_ProgramData, SHGetKnownFolderPath, KF_FLAG_DEFAULT};
    // SAFETY: Windows fills in a string of its own, which is copied and then given back.
    unsafe {
        let path = SHGetKnownFolderPath(&FOLDERID_ProgramData, KF_FLAG_DEFAULT, None).ok()?;
        let text = path.to_string().ok();
        CoTaskMemFree(Some(path.0 as *const _));
        text.filter(|t| !t.is_empty()).map(PathBuf::from)
    }
}

#[cfg(not(windows))]
fn program_data() -> Option<PathBuf> {
    None
}

/// Whether the computer has an NVIDIA graphics card, by the vendor numbers DXGI gives its adapters (software ones left out).
/// Nothing about the computer leaves it.
#[cfg(windows)]
pub fn nvidia_present() -> bool {
    use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE};
    // SAFETY: plain DXGI calls on adapters DXGI itself hands out.
    unsafe {
        let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() else { return false };
        let mut i = 0;
        while let Ok(adapter) = factory.EnumAdapters1(i) {
            i += 1;
            if let Ok(desc) = adapter.GetDesc1() {
                if desc.VendorId == NVIDIA && (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32) == 0 {
                    return true;
                }
            }
        }
        false
    }
}

#[cfg(not(windows))]
pub fn nvidia_present() -> bool {
    false
}

/// The rights that let an account change a file or folder, or what is in a folder: write or append data (add a file or a
/// subfolder), write extended attributes, delete what is in it, write attributes, delete it, change its permissions or
/// owner, and the generic write and all.
#[cfg(windows)]
const CHANGE_RIGHTS: u32 = 0x0002 | 0x0004 | 0x0010 | 0x0040 | 0x0100 | 0x0001_0000 | 0x0004_0000 | 0x0008_0000 | 0x4000_0000 | 0x1000_0000;

/// Whether a file or folder is kept to the person running Studio, Windows itself (SYSTEM) and the Administrators group: one
/// of them owns it, and its permissions let no one else change it or add to it. A permission that applies only to things
/// made inside it later (inherit-only, such as CREATOR OWNER's) is not counted. Any other kind of allowing permission, or no
/// permission list at all (anyone may change it), is refused, and so is anything Windows will not answer about.
///
/// A link or junction is refused too, and the test is made on one handle opened without following links: the handle's
/// own attributes say whether it is a link, and its owner and permissions are read from that same handle. Looking them up
/// by name instead would follow a junction, so another account could swap one in between the two looks.
#[cfg(windows)]
pub fn kept_to_me_or_system(path: &Path) -> bool {
    use windows::core::HSTRING;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::Storage::FileSystem::{
        CreateFileW, GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
        FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
    };
    // Only what the test needs: the permissions (READ_CONTROL) and the attributes (FILE_READ_ATTRIBUTES).
    const READ_CONTROL: u32 = 0x0002_0000;
    const FILE_READ_ATTRIBUTES: u32 = 0x0080;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
    // SAFETY: a handle of our own, closed on every path; the attributes buffer is our own.
    unsafe {
        let Ok(handle) = CreateFileW(
            &HSTRING::from(path.as_os_str()),
            READ_CONTROL | FILE_READ_ATTRIBUTES,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS,
            None,
        ) else {
            return false;
        };
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        let plain = GetFileInformationByHandle(handle, &mut info).is_ok() && info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT == 0;
        let kept = plain && handle_kept(handle);
        let _ = CloseHandle(handle);
        kept
    }
}

/// The owner and permission test of [`kept_to_me_or_system`], on an open handle.
#[cfg(windows)]
fn handle_kept(handle: windows::Win32::Foundation::HANDLE) -> bool {
    use std::ffi::c_void;
    use windows::Win32::Foundation::{CloseHandle, LocalFree, HANDLE, HLOCAL};
    use windows::Win32::Security::Authorization::{GetSecurityInfo, SE_FILE_OBJECT};
    use windows::Win32::Security::*;
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    // SAFETY: every buffer is our own and sized as Windows asks; the security descriptor is given back once read.
    unsafe {
        let mut token = HANDLE::default();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).is_err() {
            return false;
        }
        let mut size = 0u32;
        let _ = GetTokenInformation(token, TokenUser, None, 0, &mut size);
        // u64s, so the TOKEN_USER at its start is aligned.
        let mut user = vec![0u64; (size as usize).div_ceil(8)];
        let got = size > 0 && GetTokenInformation(token, TokenUser, Some(user.as_mut_ptr() as *mut c_void), size, &mut size).is_ok();
        let _ = CloseHandle(token);
        if !got {
            return false;
        }
        let me = (*(user.as_ptr() as *const TOKEN_USER)).User.Sid;
        let trusted = |sid: PSID| IsWellKnownSid(sid, WinLocalSystemSid).as_bool() || IsWellKnownSid(sid, WinBuiltinAdministratorsSid).as_bool() || EqualSid(sid, me).is_ok();

        let mut owner = PSID::default();
        let mut dacl: *mut ACL = std::ptr::null_mut();
        let mut descriptor = PSECURITY_DESCRIPTOR::default();
        let wanted = OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION;
        if GetSecurityInfo(handle, SE_FILE_OBJECT, wanted, Some(&mut owner), None, Some(&mut dacl), None, Some(&mut descriptor)).is_err() {
            return false;
        }
        let mut kept = !owner.is_invalid() && trusted(owner) && !dacl.is_null();
        if kept {
            let mut info = ACL_SIZE_INFORMATION::default();
            kept = GetAclInformation(dacl, &mut info as *mut _ as *mut c_void, std::mem::size_of::<ACL_SIZE_INFORMATION>() as u32, AclSizeInformation).is_ok();
            for index in 0..info.AceCount {
                if !kept {
                    break;
                }
                let mut ace: *mut c_void = std::ptr::null_mut();
                if GetAce(dacl, index, &mut ace).is_err() || ace.is_null() {
                    kept = false;
                    break;
                }
                let header = &*(ace as *const ACE_HEADER);
                // Inherit-only: it does not apply to this file or folder itself.
                if header.AceFlags & 0x08 != 0 {
                    continue;
                }
                match header.AceType {
                    // Allowed: only this person, the system and the administrators may change it.
                    0 => {
                        let allowed = &*(ace as *const ACCESS_ALLOWED_ACE);
                        let sid = PSID(&allowed.SidStart as *const u32 as *mut c_void);
                        if allowed.Mask & CHANGE_RIGHTS != 0 && !trusted(sid) {
                            kept = false;
                        }
                    }
                    // Other kinds of allowing permission (compound, object, callback) are not expected on a file: refused.
                    4 | 5 | 9 | 11 => kept = false,
                    // Denying and auditing permissions take nothing away from what is checked here.
                    _ => {}
                }
            }
        }
        let _ = LocalFree(Some(HLOCAL(descriptor.0)));
        kept
    }
}

#[cfg(not(windows))]
pub fn kept_to_me_or_system(_path: &Path) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("studio-gpu-pack-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn pack_in(d: &Path, version: &str) {
        std::fs::create_dir_all(d.join("bin")).unwrap();
        std::fs::write(d.join("bin").join("cudart64_13.dll"), b"not a real one").unwrap();
        std::fs::write(d.join("version.json"), version).unwrap();
    }

    #[test]
    fn a_version_file_is_read_and_anything_else_is_not() {
        let d = folder("version");
        let f = d.join("version.json");
        for (text, want) in [
            (r#"{"version": "1.0.0"}"#, Some("1.0.0")),
            ("\u{feff}{\"version\": \"v1.2.3-beta.1\"}", Some("1.2.3-beta.1")),
            (r#"{"version": ""}"#, None),
            (r#"{"version": "..\\bin"}"#, None),
            (r#"{"version": 1}"#, None),
            (r#"["1.0.0"]"#, None),
            ("1.0.0", None),
        ] {
            std::fs::write(&f, text).unwrap();
            assert_eq!(read_version_file(&f).as_deref(), want, "{text}");
        }
        std::fs::write(&f, format!(r#"{{"version": "1.0.0", "x": "{}"}}"#, "a".repeat(5000))).unwrap();
        assert_eq!(read_version_file(&f), None, "too big");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_pack_is_used_only_when_whole_and_kept() {
        let yes = |_: &Path| true;
        let d = folder("whole");
        assert_eq!(check_folder(&d.join("absent"), &yes), Pack::Missing);
        assert_eq!(check_folder(&d, &yes), Pack::Missing, "a folder with no version.json is not installed");
        pack_in(&d, r#"{"version":"1.0.0"}"#);
        assert_eq!(check_folder(&d, &yes), Pack::Installed { version: "1.0.0".into(), bin: d.join("bin") });
        // One file in bin that another account can change refuses the whole pack.
        let planted = d.join("bin").join("cudnn64_9.dll");
        std::fs::write(&planted, b"x").unwrap();
        let all_but_planted = |p: &Path| p != planted;
        // Inside the person's own folder: installing again replaces it.
        assert!(matches!(check_folder(&d, &all_but_planted), Pack::Refused(w) if w.contains("another account") && w.contains("Install the GPU Voice Pack again")));
        // The folder itself made by, or open to, another account: the pack's installer refuses it too, so an
        // administrator has to delete it; installing again is not offered.
        let not_folder = |p: &Path| p != d;
        assert!(matches!(check_folder(&d, &not_folder), Pack::Refused(w) if w.contains("administrator has to delete") && !w.contains("again")));
        // An untrusted folder is refused even before it holds a version.json (it is checked before anything is read through it).
        let empty = folder("empty");
        assert!(matches!(check_folder(&empty, &|_: &Path| false), Pack::Refused(_)));
        let _ = std::fs::remove_dir_all(&empty);
        let not_version = |p: &Path| !p.ends_with("version.json");
        assert!(matches!(check_folder(&d, &not_version), Pack::Refused(_)));
        let not_bin = |p: &Path| !p.ends_with("bin");
        assert!(matches!(check_folder(&d, &not_bin), Pack::Refused(_)));
        // A subfolder in bin is not a file the pack ships.
        std::fs::create_dir_all(d.join("bin").join("more")).unwrap();
        assert!(matches!(check_folder(&d, &yes), Pack::Refused(_)));
        std::fs::remove_dir_all(d.join("bin")).unwrap();
        assert!(matches!(check_folder(&d, &yes), Pack::Refused(w) if w.contains("no bin folder")));
        std::fs::write(d.join("version.json"), "nonsense").unwrap();
        assert!(matches!(check_folder(&d, &yes), Pack::Refused(_)));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(windows)]
    #[test]
    fn windows_permissions_decide_whether_a_file_is_kept() {
        let d = folder("acl");
        let f = d.join("version.json");
        std::fs::write(&f, r#"{"version":"1.0.0"}"#).unwrap();
        assert!(kept_to_me_or_system(&d), "a folder of this person's own, in their temp folder");
        assert!(kept_to_me_or_system(&f));
        // Let every user write to the file (BUILTIN\Users by its well-known number): no longer kept.
        let ok = std::process::Command::new("icacls").arg(&f).args(["/grant", "*S-1-5-32-545:(W)"]).output().unwrap().status.success();
        assert!(ok, "icacls could not change the test file");
        assert!(!kept_to_me_or_system(&f));
        assert!(!kept_to_me_or_system(&d.join("not-there")), "nothing Windows will not answer about is kept");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(windows)]
    #[test]
    fn a_link_in_place_of_the_folder_is_refused() {
        let d = folder("link");
        let real = d.join("real");
        pack_in(&real, r#"{"version":"1.0.0"}"#);
        let link = d.join(FOLDER_NAME);
        // A junction needs no special rights to make, as an attacker's would not.
        let made = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(&link).arg(&real).output().unwrap().status.success();
        assert!(made, "could not make a junction for the test");
        assert!(matches!(check_folder(&link, &|_: &Path| true), Pack::Refused(w) if w.contains("administrator")));
        // The permission test itself refuses the junction, though the folder behind it is this person's own and passes:
        // it reads the owner and permissions on the handle it tests for a link, so a junction swapped in after the link
        // test cannot pass for a kept folder.
        assert!(kept_to_me_or_system(&real));
        assert!(!kept_to_me_or_system(&link));
        assert_eq!(check_folder(&link, &|p: &Path| kept_to_me_or_system(p)), check_folder(&link, &|_: &Path| true));
        let _ = std::fs::remove_dir_all(&d);
    }
}
