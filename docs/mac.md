# OpenStage Studio on a Mac

Studio for Apple silicon Macs, macOS 13.4 or later (the version ONNX Runtime's Mac library, which runs the voice, is built for; 2026-12-06, step 5 of the suite's Mac port). Intel Macs are not
built. Everything a Windows Studio does stays as it was; the Mac parts sit beside the Windows ones, chosen when the
program is built (`#[cfg(target_os = "macos")]` in Rust, `process.platform === "darwin"` in TypeScript).

Nothing here has been tried on a real Mac by a person yet. GitHub's Mac runs the tests and builds the app; what only a
person can try is in `TESTING-TODO.md`, "Studio on a Mac".

## What does what on a Mac

| Job | Windows | Mac |
| --- | --- | --- |
| Recording a window, writing the MP4, drawing text | the core (`capture-v0.2.0`) | the same core crates, their Mac side (ScreenCaptureKit, AVAssetWriter, Core Text) |
| A window's place and whether it is shown | Windows, directly | `studio-helper/src/mac.rs` (the Mac's window list; core request S8) |
| The narration voice | Kokoro on the processor or the graphics card | Kokoro on the processor (the graphics card voice is Windows only) |
| This computer's own voices | Windows' voices | the Mac's voices, through `/usr/bin/say` |
| Reading text on screen (the frame scan) | Windows' text recognition | Apple's Vision |
| The accessibility driver | UI Automation | the Mac's Accessibility API (`studio-helper/src/uia_mac.rs`) |
| A hosted AI service's key | protected with DPAPI | kept in the Keychain (service `org.openstage.studio`); the settings file holds only a reference |
| Comparing two videos | Windows' decoder | AVFoundation |
| Keeping the computer awake during a run | `SetThreadExecutionState` | `/usr/bin/caffeinate` |
| Settings, downloads (voice, AI model) | `%APPDATA%\org.openstage.studio`, `%LOCALAPPDATA%` | `~/Library/Application Support/org.openstage.studio` |
| A person's work | `Documents\OpenStage Studio` | `~/Documents/OpenStage Studio` |
| The built-in AI's runtime | llama.cpp b12359, Windows zip | llama.cpp b12359, the macOS arm64 .tar.gz (`tools/local-ai.json`, `runtimeMac`) |
| Updates | Check for updates (`docs/updates.md`) | none yet: a new .dmg replaces the app |

Scripts keep saying `"windows"` for the narration engine that uses this computer's own voices; on a Mac it means the
Mac's voices. The name stays so that no script format change is needed; a script that names a Windows voice gets a Mac
voice whose name contains it, or a message in words.

### Things that are Windows only for now

- The review page's check that a script is on this computer's own drive falls back to choosing the script by hand.
- Recording programs other than the practice program (OpenStage Author, Guide, the course's Tea Timer) looks for their
  Windows programs. The practice program, which is Studio itself, works.
- The GPU Voice Pack.

## Permissions a Mac asks for

The Mac asks the person once for each, and names OpenStage Studio (the helper and the engine run inside Studio's app, so
the Mac counts them as Studio):

- **Screen and System Audio Recording**, for a take.
- **Accessibility**, for the accessibility driver only.
- **Documents, Desktop, Downloads folders**, when the work folder or a chosen file is there (the reasons are in
  `src-tauri/mac/Info.plist`).

Whether the Mac really counts the helper as Studio (it is started by the engine, which Studio starts) is the first thing to
check on a real Mac.

## Building

`node tools/build-mac.mjs` on a Mac (or `--sign`, with a Developer ID). GitHub's Mac does it in
`.github/workflows/mac.yml`:

- A push to main or a pull request: the tests (TypeScript, the helper's and the window's Rust tests, the licence check),
  then the app unsigned, checked inside: the helper, Node.js and the engine start, nothing is missing, and nothing left in
  the app breaks its signature.
- Actions > Mac app > Run workflow, tag box empty: a signed, notarized, stapled test .dmg on the run's page,
  `OpenStage-Studio-test-<commit>-mac-apple-silicon.dmg`.
- With a tag (`v1.2.0`): the .dmg of exactly that tag, attached to its draft release only. Releases are still published by
  hand, and the rules of `CLAUDE.md` (commit, tag, then build) hold for the Mac too.

The app carries what the Windows installer carries: Studio's program, the helper beside it in `Contents/MacOS`, and in
`Contents/Resources` the engine, Node.js for the Mac (`tools/node-runtime.json`, `mac`, checked by its SHA-256), the
download lists, the examples and the licences. Node.js is signed with `src-tauri/mac/node.entitlements.plist` (its
JavaScript engine needs to make code as it runs); everything else is signed by Tauri with the hardened runtime.

Signing uses the repository's secrets `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID` and `APPLE_PASSWORD`,
the same Developer ID the other OpenStage apps use.

## Same script, same video

The rule holds on a Mac: each Mac gives the same video every time. A Mac and a Windows computer do not give the same
video as each other (the fonts and the system's voices differ; core request S9).

The same-video job of the workflow makes the example video twice on GitHub's Mac and compares them. GitHub's Mac does let
a program record the screen: on 2026-12-06 it passed, every one of 3284 frames identical to the pixel and the sound
identical (run 47714996268). The first try had found one difference: a Mac's web engine opens a drop-down list's own
system menu on the hook's made-up mouse press, and that menu's pictures are never alike, so the hook stops that on a Mac
(`demo-hook/hook.ts`, the click command). The job still never fails the run, in case GitHub's Mac changes what it allows;
its result is in the run's summary. The check on a real Mac is in TESTING-TODO.
