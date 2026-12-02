# Updates: the Check for updates button

Studio makes no connection of its own for an update except when a person asks: **Settings > Updates > Check for
updates**. This page says what the button does, why it can be trusted, and what the maintainer does so a release is
offered by it. It follows PrismQDA's and Prism Transcribe's design (same author), chosen for Studio by Jason on 2026-12-01
for release 1.0.1.

## What a person sees

- Nothing is checked at start, in the background, or on a schedule.
- Pressing **Check for updates** asks one address (the update feed, `latest.json` on github.com) whether a newer version
  has been published. The request carries what every web request carries (the program's version and the kind of
  computer) and nothing from the person's work.
- If there is a newer version, the page shows its number and its notes. **Download and install** is a second step, with
  a confirmation in the system's own dialog. The installer is downloaded, **its signature is checked against the key built
  into Studio**, and it runs for the current Windows account (no administrator rights), replacing Studio, which opens
  again. A file whose signature does not match, or that is signed as another version's setup, is refused and nothing is
  installed. The person's work, settings, and the downloaded voice and AI model stay where they are.
- Nothing is installed while a job runs (the installer closes Studio and would stop it). The confirmation also says to
  close an assistant that uses Studio's connector, whose engine runs from Studio's install folder.
- Every outcome is said in words on the part's result line; the download's progress is said every quarter.
- A Studio built before the update key was set up says so ("not set up") and cannot connect to anything. 1.0.0 and
  0.1.0 alpha 1 have no button at all: they are updated by installing the new setup by hand, over them.

## How it is built

- `src-tauri/src/updates.rs` uses Tauri's updater plugin, but only when the window's own commands ask (`update_state`,
  `update_check`, `update_install`; only the main window's capability allows them, and it is given none of the plugin's
  own permissions). The address (`ENDPOINT`) and the public key (`PUBKEY`) are constants there; while `PUBKEY` is empty
  the updater is not set up. The check has a 20-second timeout; a failure is shown in words and changes nothing.
- The window's part is `src/app/pages/updates.ts`, on the Settings page.
- The update signature is a separate key from the code-signing certificate: the code signature tells Windows who made the
  setup; the update signature tells Studio that this file is the maintainer's. It is made **after** the code signature,
  over the exact bytes people download, and it names the version and the setup's file: Studio installs a download only
  if both are the version that was announced, so an older signed setup cannot be passed off as a newer one.
- Tests (`cargo test` in `src-tauri`), with a feed on this computer: a build with no key never connects; a running job
  is refused before any connection; a newer version is announced with its notes and an older one is not; a missing feed
  fails in words; a download passes only when it matches its signature (a changed byte, or a signature by another key,
  is refused); a signature counts only for the setup of its own version. The test key and signed file are PrismQDA's
  fixtures (`src-tauri/tests/fixtures/update-*`, kept byte for byte by `.gitattributes`). `tests/installer.test.ts`
  checks the feed file the build writes and that the window may use only the three commands.

## Making the key (once)

Double-click `Make Update Key.bat` (it runs `tools\make-update-key.ps1`). It asks for a password (twice), makes
`openstage-studio-update.key` and `.pub` in `OpenStageStudio-update-key` in your profile folder, outside the repository,
and puts the public half into `PUBKEY` in `updates.rs`; commit that change. **Back up the folder and the password.** If
either is lost, installed Studios can never be updated by the button again (a new setup would have to be installed by hand
once, carrying a new key). If someone else gets both, make a new key at once and publish a setup built with it.

## Making a release that the button offers

1. Raise the version (docs/code-signing.md), write the notes in `docs/release-notes/<version>.md` (the release page) and
   `docs/release-notes/<version>.txt` (plain text, what the button shows), commit, and tag the commit `v<version>`.
2. Build with the key, from the tagged commit, with the desktop file **BUILD SIGNED STUDIO RELEASE.bat**: it checks the
   checkout is clean at the tag, asks for the update key's password (hidden, kept only in its window's memory), signs in
   to Azure for code signing, and runs
   `node tools/build-installer.mjs --sign --updates --notes docs/release-notes/<version>.txt`. That stops before building
   if the key is missing, if the password is wrong, or if `PUBKEY` is empty or is not the key's public half. It signs the
   setup in `src-tauri\target\release-files\` with the update key and writes `latest.json` there, pointing at
   `https://github.com/jasonswrench-beep/OpenStage_Studio/releases/download/v<version>/<setup>`.
3. Publish the release `v<version>` with the setup and its `.sha256.txt` (docs/code-signing.md).
4. Publish the feed: the release `update-feed` (a pre-release made once, titled "Update feed: not a download") holds one
   file, `latest.json`. Replace it:
   `gh release upload update-feed src-tauri\target\release-files\latest.json --clobber --repo jasonswrench-beep/OpenStage_Studio`.
5. Check from a computer with the older version installed (1.0.1 or later): Check for updates, read the notes, install,
   see the version.

**Versions** are compared as semantic versions: `1.0.1` is older than `1.0.2`. Every release needs a higher number, or it
is not offered.

**Withdrawing a release:** put the previous `latest.json` back in the feed. People who installed the bad version install
the earlier setup by hand.

## What it does not do

No automatic checks, no downloads without a go-ahead, no telemetry, no account.
