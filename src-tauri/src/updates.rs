//! Studio's own updates: a button, never a timer (docs/updates.md). The design is PrismQDA's and Prism Transcribe's (same
//! author), chosen for Studio on 2026-12-01.
//!
//! Studio makes no connection for an update except when a person presses **Check for updates** on the Settings page. That
//! asks one address (the update feed, a small JSON file on github.com) for the newest version, and sends nothing but what
//! any web request sends (the program's version and the computer's kind, in the request's headers). Nothing is checked in
//! the background, at start, or on a schedule. Downloading and installing is a second step that needs the person's
//! go-ahead, and the download is checked against a signature made with the maintainer's update key (its public half is
//! in this program) before anything runs; a file that does not match is refused.
//!
//! While `PUBKEY` is empty the updater is "not set up" and cannot connect at all (tools/make-update-key.ps1 puts the key
//! in). Installing is refused while a job of the engine runs, because the installer closes Studio.

use serde_json::{json, Value};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Runtime};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Where the newest version is announced: `latest.json` on the `update-feed` release of the public repository
/// (docs/updates.md). Not `releases/latest`, which a pre-release could never be.
pub const ENDPOINT: &str = "https://github.com/jasonswrench-beep/OpenStage_Studio/releases/download/update-feed/latest.json";

/// The public half of the update key (the text of the `.pub` file `tools/make-update-key.ps1` makes). **Empty until that is
/// done**, and then the updater is "not set up": it cannot connect to anything.
pub const PUBKEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDAwQTBDQTgwRTRGRDkzNTQKUldSVWsvM2tnTXFnQURoQ0RkL1RKQ2J5T0cxNVFyMVRvbWsrdWgrZ3lBNlV3eU44bmVJR05iQzIK";

#[derive(Clone, Debug)]
pub struct Feed {
    pub endpoint: String,
    pub pubkey: String,
}

impl Feed {
    /// The feed this program checks. On a Mac it is none yet: the feed announces only the Windows setup, so a Mac's Studio
    /// is "not set up" and never connects; a newer Mac version is installed from its .dmg (docs/mac.md).
    pub fn built_in() -> Feed {
        if cfg!(target_os = "macos") {
            return Feed { endpoint: String::new(), pubkey: String::new() };
        }
        Feed { endpoint: ENDPOINT.to_string(), pubkey: PUBKEY.to_string() }
    }

    /// True when both the address and the key are present. Without them nothing is ever requested.
    pub fn is_set_up(&self) -> bool {
        !self.endpoint.trim().is_empty() && !self.pubkey.trim().is_empty()
    }

    /// The name of the computer the address is on, for saying who is asked.
    pub fn host(&self) -> String {
        tauri::Url::parse(&self.endpoint).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_default()
    }
}

/// Why an update cannot be checked or installed now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Blocked {
    NotSetUp,
    /// A job of the engine is running; the installer would close Studio and stop it.
    Busy,
}

impl Blocked {
    fn code(self) -> &'static str {
        match self {
            Blocked::NotSetUp => "not_set_up",
            Blocked::Busy => "busy",
        }
    }

    fn words(self) -> &'static str {
        match self {
            Blocked::NotSetUp => "this version of OpenStage Studio is not set up to check for updates",
            Blocked::Busy => "a job is running; the installer closes Studio, so wait for the job to end (or cancel it), then install",
        }
    }
}

pub fn blocked(feed: &Feed) -> Option<Blocked> {
    (!feed.is_set_up()).then_some(Blocked::NotSetUp)
}

/// What the Updates part of the Settings page shows before anything is asked.
pub fn state<R: Runtime>(app: &AppHandle<R>, feed: &Feed) -> Value {
    json!({
        "version": app.package_info().version.to_string(),
        "set_up": feed.is_set_up(),
        "host": feed.host(),
        "blocked": blocked(feed).map(Blocked::code),
    })
}

fn updater<R: Runtime>(app: &AppHandle<R>, feed: &Feed) -> Result<tauri_plugin_updater::Updater, String> {
    let url = tauri::Url::parse(&feed.endpoint).map_err(|e| format!("the update address is not valid ({e})"))?;
    app.updater_builder()
        .pubkey(feed.pubkey.clone())
        .endpoints(vec![url])
        .map_err(|e| e.to_string())?
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())
}

/// Asks the feed whether a version newer than this one exists. This is the one request, made only when this is called.
pub async fn check_update<R: Runtime>(app: &AppHandle<R>, feed: &Feed) -> Result<Option<Update>, String> {
    updater(app, feed)?.check().await.map_err(|e| format!("the check for updates did not work: {e}"))
}

/// The Check button: refused when not set up; otherwise one request to the feed.
pub async fn check<R: Runtime>(app: &AppHandle<R>, feed: &Feed) -> Result<Value, String> {
    if let Some(why) = blocked(feed) {
        return Err(why.words().to_string());
    }
    Ok(match check_update(app, feed).await? {
        Some(u) => json!({ "available": true, "version": u.version, "notes": u.body.clone().unwrap_or_default(), "date": u.date.map(|d| d.to_string()).unwrap_or_default() }),
        None => json!({ "available": false }),
    })
}

/// The Install button: checks again (the feed may have moved on), downloads, verifies the signature, and runs the installer
/// for this Windows account, which replaces the program; Studio ends when the installer starts.
pub async fn install<R: Runtime>(app: &AppHandle<R>, feed: &Feed, busy: bool) -> Result<Value, String> {
    if let Some(why) = blocked(feed).or(busy.then_some(Blocked::Busy)) {
        return Err(why.words().to_string());
    }
    let Some(update) = check_update(app, feed).await? else {
        return Ok(json!({ "installed": false }));
    };
    let handle = app.clone();
    let mut received: u64 = 0;
    let setup = update
        .download(
            move |chunk, total| {
                received += chunk as u64;
                let _ = handle.emit("update-progress", json!({ "received": received, "total": total }));
            },
            || {},
        )
        .await
        .map_err(|e| format!("the update was not installed: {e}"))?;
    // The download has passed its signature, which covers the file name written in it: that must be this version's
    // setup, so an older signed setup cannot be offered as a newer one.
    if !signed_for(&update.signature, &update.version) {
        return Err(format!("the update was not installed: its signature is not for version {}", update.version));
    }
    update.install(setup).map_err(|e| format!("the update was not installed: {e}"))?;
    Ok(json!({ "installed": true, "version": update.version }))
}

/// The setup a version is released as (`tools/build-installer.mjs`).
fn setup_name(version: &str) -> String {
    format!("OpenStage-Studio-{version}-Setup.exe")
}

/// Whether a signature's trusted comment names this version's setup. Only meaningful once the signature has been
/// checked, which is what makes the comment trustworthy.
fn signed_for(signature: &str, version: &str) -> bool {
    let text = base64_text(signature).unwrap_or_default();
    let comment = text.lines().find_map(|l| l.strip_prefix("trusted comment: ")).unwrap_or_default();
    let mut names = comment.split('\t').filter_map(|f| f.strip_prefix("file:"));
    names.next() == Some(setup_name(version).as_str()) && names.next().is_none()
}

fn base64_text(s: &str) -> Option<String> {
    let mut out = Vec::new();
    let (mut bits, mut n) = (0u32, 0);
    for c in s.trim().trim_end_matches('=').bytes().filter(|c| !c.is_ascii_whitespace()) {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        bits = (bits << 6) | v as u32;
        n += 6;
        if n >= 8 {
            n -= 8;
            out.push((bits >> n) as u8);
            bits &= (1 << n) - 1;
        }
    }
    String::from_utf8(out).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};

    // A test key pair's public half, a file signed with its private half, and another key's public half: PrismQDA's update
    // test fixtures, as Prism Transcribe uses them.
    const PUB: &str = include_str!("../tests/fixtures/update-test.pub");
    const OTHER_PUB: &str = include_str!("../tests/fixtures/update-other.pub");
    const SIGNATURE: &str = include_str!("../tests/fixtures/update-setup.bin.sig");
    const SETUP: &[u8] = include_bytes!("../tests/fixtures/update-setup.bin");

    fn app() -> tauri::App<MockRuntime> {
        app_at("")
    }

    /// The test program, as a given version (empty: its usual one).
    fn app_at(version: &str) -> tauri::App<MockRuntime> {
        let mut context = mock_context(noop_assets());
        if !version.is_empty() {
            context.package_info_mut().version = version.parse().unwrap();
        }
        context.config_mut().plugins.0.insert("updater".into(), json!({ "pubkey": "", "endpoints": [], "windows": { "installMode": "passive" } }));
        mock_builder().plugin(tauri_plugin_updater::Builder::new().build()).build(context).expect("the mock app builds")
    }

    struct Server {
        base: String,
        requests: Arc<Mutex<Vec<String>>>,
    }

    /// A feed on this computer: `/latest.json` announces `version` with the fixture's signature, and `/setup.exe` gives `bytes`.
    fn serve(version: &'static str, bytes: &'static [u8], status_for_feed: u16) -> Server {
        serve_signed(version, bytes.to_vec(), SIGNATURE.trim().to_string(), status_for_feed)
    }

    /// The same, for a file and a signature given at run time (a setup that was really built).
    fn serve_signed(version: &str, bytes: Vec<u8>, signature: String, status_for_feed: u16) -> Server {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let base = format!("http://127.0.0.1:{}", server.server_addr().to_ip().unwrap().port());
        let requests = Arc::new(Mutex::new(Vec::new()));
        let log = Arc::clone(&requests);
        let manifest = json!({
            "version": version,
            "notes": "Fixes for the test.",
            "pub_date": "2026-12-01T12:00:00Z",
            // The feed names the download for the system the test runs on (a Mac's Studio has no feed of its own yet, but
            // the check itself is the same).
            "platforms": { (if cfg!(target_os = "macos") { "darwin-aarch64" } else { "windows-x86_64" }): { "signature": signature, "url": format!("{base}/setup.exe") } },
        })
        .to_string();
        std::thread::spawn(move || {
            for request in server.incoming_requests() {
                let url = request.url().to_string();
                log.lock().unwrap().push(url.clone());
                let response = if url == "/latest.json" && status_for_feed == 200 {
                    tiny_http::Response::from_string(manifest.clone()).with_header("Content-Type: application/json".parse::<tiny_http::Header>().unwrap()).boxed()
                } else if url == "/setup.exe" {
                    tiny_http::Response::from_data(bytes.clone()).boxed()
                } else {
                    tiny_http::Response::from_string("not here").with_status_code(status_for_feed.max(404)).boxed()
                };
                let _ = request.respond(response);
            }
        });
        Server { base, requests }
    }

    fn feed(server: &Server, pubkey: &str) -> Feed {
        Feed { endpoint: format!("{}/latest.json", server.base), pubkey: pubkey.trim().to_string() }
    }

    fn block_on<T>(f: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    #[test]
    fn a_build_with_no_key_is_not_set_up_and_never_connects() {
        let app = app();
        let server = serve("9.9.9", SETUP, 200);
        let no_key = Feed { endpoint: format!("{}/latest.json", server.base), pubkey: String::new() };
        assert!(!no_key.is_set_up());
        assert_eq!(state(app.handle(), &no_key)["blocked"], "not_set_up");
        assert!(block_on(check(app.handle(), &no_key)).unwrap_err().contains("not set up"));
        assert!(block_on(install(app.handle(), &no_key, false)).unwrap_err().contains("not set up"));
        assert!(server.requests.lock().unwrap().is_empty(), "nothing was asked of the server");
        if cfg!(target_os = "macos") {
            assert!(!Feed::built_in().is_set_up(), "a Mac's Studio asks no feed yet");
        } else {
            assert_eq!(Feed::built_in().is_set_up(), !PUBKEY.is_empty());
            assert_eq!(Feed::built_in().host(), "github.com");
        }
        assert!(ENDPOINT.starts_with("https://"));
    }

    #[test]
    fn a_running_job_stops_the_install_before_any_connection() {
        let app = app();
        let server = serve("9.9.9", SETUP, 200);
        let f = feed(&server, PUB);
        assert!(block_on(install(app.handle(), &f, true)).unwrap_err().contains("job is running"));
        assert!(server.requests.lock().unwrap().is_empty(), "refused first");
        assert_eq!(state(app.handle(), &f)["blocked"], Value::Null);
    }

    #[test]
    fn a_newer_version_is_announced_with_its_notes_and_an_older_one_is_not() {
        let app = app();
        let newer = serve("9.9.9", SETUP, 200);
        let found = block_on(check(app.handle(), &feed(&newer, PUB))).unwrap();
        assert_eq!((found["available"].as_bool(), found["version"].as_str(), found["notes"].as_str()), (Some(true), Some("9.9.9"), Some("Fixes for the test.")));
        assert_eq!(newer.requests.lock().unwrap().as_slice(), ["/latest.json"], "one request, and not for the installer");
        let older = serve("0.0.1", SETUP, 200);
        assert_eq!(block_on(check(app.handle(), &feed(&older, PUB))).unwrap()["available"], false);
        let missing = serve("9.9.9", SETUP, 404);
        assert!(block_on(check(app.handle(), &feed(&missing, PUB))).is_err(), "a missing feed fails in words");
    }

    #[test]
    fn only_the_signed_download_passes() {
        let app = app();
        let good = serve("9.9.9", SETUP, 200);
        let update = block_on(check_update(app.handle(), &feed(&good, PUB))).unwrap().expect("a newer version");
        assert_eq!(block_on(update.download(|_, _| {}, || {})).expect("the signed file passes"), SETUP);
        let tampered: &'static [u8] = Box::leak({
            let mut b = SETUP.to_vec();
            b[3] ^= 1;
            b.into_boxed_slice()
        });
        let bad = serve("9.9.9", tampered, 200);
        let update = block_on(check_update(app.handle(), &feed(&bad, PUB))).unwrap().expect("announced");
        assert!(block_on(update.download(|_, _| {}, || {})).is_err(), "a changed byte is refused");
        let update = block_on(check_update(app.handle(), &feed(&good, OTHER_PUB))).unwrap().expect("announced");
        assert!(block_on(update.download(|_, _| {}, || {})).is_err(), "another key's signature is refused");
    }

    /// A signature as `tauri signer sign` writes it: base64 of the untrusted comment, the signature, the trusted comment
    /// (with the file's name) and the global signature. Only the trusted comment's words matter to `signed_for`.
    fn signature_naming(file: &str) -> String {
        let text = format!("untrusted comment: signature from tauri secret key\nRUQ=\ntrusted comment: timestamp:1795522934\tfile:{file}\nUGM=\n");
        let table = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::new();
        for chunk in text.as_bytes().chunks(3) {
            let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
            let n = (b[0] as u32) << 16 | (b[1] as u32) << 8 | b[2] as u32;
            for i in 0..4 {
                out.push(if i <= chunk.len() { table[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
            }
        }
        out
    }

    #[test]
    fn a_signature_is_for_one_version_only() {
        let sig = signature_naming("OpenStage-Studio-1.0.2-Setup.exe");
        assert!(signed_for(&sig, "1.0.2"));
        for other in ["1.0.1", "1.0.3", "1.0.2-alpha.1", "99.0.0", ""] {
            assert!(!signed_for(&sig, other), "{other}");
        }
        assert!(!signed_for(&signature_naming("OpenStage-Studio-1.0.2-Setup.exe\tfile:OpenStage-Studio-1.0.2-Setup.exe"), "1.0.2"), "one file only");
        assert!(!signed_for(&signature_naming("Prism-Transcribe_1.0.2_x64-setup.exe"), "1.0.2"), "another program's setup");
        assert!(!signed_for(SIGNATURE, "99.0.0"), "the test fixture's name is not a setup's");
        assert!(!signed_for("not base64!", "1.0.2") && !signed_for("", ""));
    }

    /// Run by hand on a release built with `tools/build-installer.mjs --sign --updates`, in a build whose `PUBKEY` is the key
    /// that signed it: `STUDIO_REAL_SETUP_DIR=<src-tauri\target\release-files> cargo test real_built -- --ignored`. The real,
    /// code-signed setup must pass its update signature with the key built into this program, and the same file with one
    /// byte changed must not.
    #[test]
    #[ignore = "needs a setup built with --updates; set STUDIO_REAL_SETUP_DIR to its folder"]
    fn a_real_built_setup_passes_its_update_signature_and_a_changed_byte_does_not() {
        let Some(dir) = std::env::var_os("STUDIO_REAL_SETUP_DIR") else { return };
        assert!(!PUBKEY.is_empty(), "this build has no public key to check with");
        let dir = std::path::PathBuf::from(dir);
        let manifest: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("latest.json")).unwrap()).unwrap();
        let platform = &manifest["platforms"]["windows-x86_64"];
        let signature = platform["signature"].as_str().unwrap().to_string();
        let name = platform["url"].as_str().unwrap().rsplit('/').next().unwrap().to_string();
        let bytes = std::fs::read(dir.join(&name)).unwrap();
        let version = manifest["version"].as_str().unwrap();
        assert!(signed_for(&signature, version) && !signed_for(&signature, "99.0.0"), "signed as this version's setup");
        // Announced as what it is, to a program older than any release.
        let app = app_at("0.0.1");
        let built_in = |s: &Server| Feed { endpoint: format!("{}/latest.json", s.base), pubkey: PUBKEY.to_string() };

        let good = serve_signed(version, bytes.clone(), signature.clone(), 200);
        let update = block_on(check_update(app.handle(), &built_in(&good))).unwrap().expect("a newer version");
        assert_eq!(block_on(update.download(|_, _| {}, || {})).expect("the built setup passes its signature"), bytes);

        let mut changed = bytes;
        let middle = changed.len() / 2;
        changed[middle] ^= 1;
        let bad = serve_signed(version, changed, signature, 200);
        let update = block_on(check_update(app.handle(), &built_in(&bad))).unwrap().expect("announced");
        assert!(block_on(update.download(|_, _| {}, || {})).is_err(), "one changed byte is refused");
    }
}
