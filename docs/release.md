# The installer and the installed app

First built on 2026-11-15. Before this, Studio ran only from the repository, through the double-click files.

## What the installer is

One setup file, `OpenStage-Studio-<release>-Setup.exe`, that installs Studio for the person who runs it, with no
administrator rights, into `%LOCALAPPDATA%\OpenStage Studio`, with a Start menu entry and an entry in Add or Remove
Programs. `<setup> /S` does the same without asking anything. The first release was `0.1.0-alpha.1`; the current one is
`1.0.2` (`RELEASE` in `tools/build-installer.mjs`). The version in `tauri.conf.json`, `package.json`, `package-lock.json`,
the `Cargo.toml` files and the connector's `serverInfo` (`src/connector/server.ts`) is the release without its alpha or
beta part; change them together (`tests/installer.test.ts` checks they agree). From 1.0.1 an installed Studio can
update itself when the person asks, with Check for updates on the Settings page (`docs/updates.md`).

Installed, the window does everything the double-click files do: make a video, review it, plan and write scripts from a
manual, the queue, the release check, AI and connector setup, and settings. Each job is run by the **engine**: Studio's own
code (`src/engine/main.ts`, the same code the double-click files run) bundled into one file and run by a copy of Node.js
carried in the installer, so nothing else is needed on the computer.

What is inside the installer, by its place in the install folder:

| Place | What |
|---|---|
| `openstage-studio.exe` | The window (and the practice program, started with `--sample-program`) |
| `studio-helper.exe` | The helper: window capture, narration, frame drawing, MP4, accessibility driver |
| `engine\engine.mjs`, `engine\pdf.worker.mjs` | The engine, and PDF.js's worker file, which it loads by name |
| `node\node.exe`, `node\LICENSE.txt` | Node.js v24.22.3, pinned in `tools/node-runtime.json` |
| `tools\kokoro-model.json`, `tools\local-ai.json` | The download lists for the voice and the built-in model |
| `examples\` | The example scripts, the practice manual and the guard examples |
| `LICENSE.txt`, `NOTICE.txt`, `third-party\` | The licences |

Not inside: the voice (340 MB) and the built-in AI model (2.8 GB). Each downloads only when a person asks, on the Home and
AI pages, and is checked file by file.

## Where things go once installed

- **A person's work** (videos, series, packages, their blocklist): `Documents\OpenStage Studio`, or another folder chosen
  on the Settings page. The examples are copied into its `Examples` folder the first time.
- **Settings for this computer** (the work folder, the take screen, where OpenStage Author is, the AI choice and key, the
  connector): `%APPDATA%\org.openstage.studio\` (`studio.json`, `ai.json`, `connector.json`).
- **Downloads**: `%LOCALAPPDATA%\org.openstage.studio\voices` and `...\ai`. Before 2026-11-15 they were in
  `%LOCALAPPDATA%\OpenStage Studio`, which is now the install folder; anything still there is moved across the first time
  it is needed (`src/paths.ts`), so nothing is downloaded again and uninstalling cannot take the downloads with it.

Uninstalling removes only the files the installer put in the install folder. The interactive uninstaller also offers
"Delete app data", off unless ticked: it removes Studio's settings (the AI choice and key included) and the downloads
(`%APPDATA%\org.openstage.studio` and `%LOCALAPPDATA%\org.openstage.studio`), never the work folder.

Run from the repository, nothing changes: the work folder is the repository, the take screen is in `local-settings.json`,
and the double-click files work as before. `src/paths.ts` is the one place that decides.

## Making and trying an installer

Double-click, in this order:

1. **`Build Installer.bat`** runs `tools/build-installer.mjs` without signing. It fetches the pinned Node.js the first time
   (36 MB, checked by its SHA-256), bundles the engine, builds the helper, the app and the per-user installer, and checks
   them: every file Studio needs is in the setup, no file in it names this computer's user folder, and the web view's setup
   is carried inside (nothing is downloaded while installing). It writes
   `src-tauri\target\release-files\OpenStage-Studio-<release>-Setup.exe` and its SHA-256. The first build also needs the
   internet for Tauri's installer tool.
2. **`Check Engine.bat`** (optional, before installing): runs the bundled engine from a folder laid out like the install
   folder, with empty settings, and makes the example video through it; the frames must be the very ones the repository
   makes.
3. **`Test Installed App.bat`** installs the setup silently, then works the installed window only through Windows'
   accessibility interface, as a screen reader does: every page opens by its name and every control on it has a name; it
   sets the take screen on the Settings page, makes the example video from the window and opens its review. Then it
   uninstalls Studio and checks that the work folder and the downloads are still there. If Studio was installed before the
   test, it is updated and left installed.

A bare `cargo build --release` in `src-tauri` is not a release program: it loads its pages from the development server.
Use `Build Studio.bat` (or `npx tauri build --no-bundle`).

## Signing and publishing

A release is signed on the publisher's computer and published only with the owner's yes: `docs/code-signing.md`.

## What was found while building it

- **Studio's window and the practice program must start the browser engine with the same settings.** Takes run the
  practice program's browser engine with grey text smoothing (`src/pipeline/programs.ts`), and the engine refuses to
  share its data folder between two sets of settings, so a take started from Studio's window (then on the ordinary
  settings) got a blank program and timed out. Studio's window now starts with exactly a take's settings
  (`BROWSER_SETTINGS` in `src-tauri/src/main.rs`; a test keeps the two equal), and the two share the one data folder.
- **Two other cures were tried and dropped (2026-11-15).** A data folder of the practice program's own, and then drawing
  in software only, each let some takes differ from others by one to three levels of brightness on the rounded corners of
  a few controls, from run to run. An experiment of three takes per setting showed it in every setting but the shared
  folder, which gave the same pictures in six takes out of six and in every check since. The example's frame fingerprint
  is d81daf7a271b9332 (since 2026-12-01, from main at bc31430, with browser engine 158.0.4370.45). It differs from the
  1.0.0 code's fingerprint of the same day, 41a65a9dd4615bae, only by the focus ring on the "Remind me the day before" tick
  box in steps 17 to 19, which the hook's handling of tick boxes (merged from hook-frames) now shows. Earlier fingerprints:
  81d41989e3de3093 until the engine update, a142ffff977482cd on 2026-11-27, and 4bf7f41e0a77e4ea on 2026-11-28. The last
  three are all with engine 158.0.4370.45 (on 2026-11-28 from the code before the GPU Voice Pack check as well as after
  it), so something else on the computer changes the fingerprint from day to day; the cause is not known yet. Compare a
  change against the code before it on the same day, not against the fingerprint written here. On 2026-12-06 (1.0.2)
  it was 4bf7f41e0a77e4ea again, with the tick box's focus ring showing; a Mac gives its own
  (c1ddb3260a6069b6 on GitHub's Mac that day), never the same as Windows'.
- **A browser engine update can change the fingerprint.** After the engine updated (158.0.4370.33 on 2026-11-20, .45 on
  2026-11-25) the example gave a new fingerprint, the same from the code before and after the security fixes of
  2026-11-24, and every picture of the take alike in both. A new fingerprint with an engine update is expected; check that
  the code before the change gives it too. Run the check when nothing else builds or records: under load the second run
  of the old code came out a brightness level apart on some steps.
- **A program built in the repository runs the repository's engine only when told to.** An installer build leaves a bundled
  engine beside `target\release\openstage-studio.exe`, with its own older code and the installed work folder. Set
  `OPENSTAGE_STUDIO_DEV_REPO` to the repository's folder (`Review Video.bat` does) and the shell uses the repository's engine
  and folders instead; a debug build (`Run OpenStage Studio.bat`) finds the repository by itself. Until 2026-11-24 a release
  build looked for the repository in every folder above it, which let any account on the computer plant one
  (`src-tauri/src/engine.rs`). A release build started by hand without that setting runs the engine beside it.
- **Demo builds of the suite's programs are looked for beside the repository only when Studio runs from it**
  (`besideRepository` in `src/pipeline/programs.ts`). Until 2026-12-01 they were looked for beside the work folder, so
  with a work folder at the top of a drive another account could put a program there for Studio to run. Installed, a
  program is taken only from its environment variable (such as `OPENSTAGE_CAPTURE_EXE`), Studio's settings or its per-user
  install.
- **Every module thought it was the program being run** once bundled into one file, since they all share that file's
  address. `src/util/is-main.ts` decides; the bundle marks itself, and only the engine's own command line starts.
- **Installed, the engine first did nothing at all.** The shell handed Node.js the engine's path in Windows' long-path form
  (`\\?\C:\...`), which did not match the engine's own address, so it did not know it was the program being run. The shell
  now passes plain paths, and `isMain` compares paths without that prefix and in one letter case. The bundled-engine check
  had not caught it, because it starts the engine with plain paths; only the installed test did.
- **The silent uninstaller hands itself to a temporary copy and returns at once**, and from an AI assistant's packaged
  session that copy did nothing. The installed test runs it in place (`uninstall.exe /S _?=<install folder>`), which waits
  until it is done and leaves only itself, then removes it. Uninstalling from Add or Remove Programs is not affected.
- **Documents can be somewhere else.** A person may keep it elsewhere, such as in a synced folder; the window
  asks Windows for the Documents folder, so the work folder follows it.

## What was tried on the installed app (2026-11-15)

`Test Installed App.bat` on the unsigned setup: it installed silently; all 12 files Studio needs were in the install
folder; every page opened by its name and every control on every page had a name, through Windows' accessibility
interface; the take screen was set to display 2 on the Settings page; the example video was made from the installed window
on display 2 and its review opened with its Approve button; the examples were in the work folder; after uninstalling, the
work folder and the downloads were still there.

On 2026-11-16 the same test passed on the signed setup of 0.1.0 alpha 1, the file that was published. On 2026-11-27
it passed on the signed setup of 1.0.0, the file that was published, with a `src\engine\main.ts` planted in
`%LOCALAPPDATA%` (the folder above the install); the planted file never ran.

## Not tried yet

- The interactive installer wizard (only the silent install), a clean computer, or a second Windows account.
- A real screen reader on the new pages (the accessibility test checks names and that every page opens by its name, not
  how it sounds).
- Windows on ARM.
