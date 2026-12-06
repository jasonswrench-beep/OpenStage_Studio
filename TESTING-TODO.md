# What only Jason can check

Things the build sessions cannot try themselves: a person's eyes and ears, real recordings, a screen reader, a hosted AI
key's cost, and decisions. Newest round first. Tick or delete an item once done.

## Studio on a Mac, 2026-12-06

Built: Studio for Apple silicon Macs (`docs/mac.md`). GitHub's Mac runs the tests and builds and checks the app; no person
has run it on a Mac yet. Use the signed test .dmg from the "Mac app" workflow's run page, on a Mac with Apple silicon and
macOS 13.4 or later.

- [ ] **Install**: open the .dmg, drag OpenStage Studio to Applications, open it. It should open with no warning about an
      unknown developer. Then open it again from Applications to see it remembers nothing odd.
- [ ] **The first take** (the practice program, Make a video with `examples/plan-a-lesson.json`): the Mac asks to let
      **OpenStage Studio** record the screen (not "node" or "studio-helper"). Allow it, quit and open Studio again, and
      make the video. Watch it: the practice program's window, the pointer, the callouts and the captions in place.
- [ ] **Same script, same video**: make the same video twice and check Studio says both are the same (the repeat check,
      `node src/pipeline/check-repeat.ts examples/plan-a-lesson.json` from the repository on the Mac, until there is a
      double-clickable way on a Mac).
- [ ] **Listen**: the Kokoro voice (Get the voice first), and one video with the Mac's own voices (narration engine
      "This computer's voices"). Both sound right, nothing cut off.
- [ ] **The built-in AI**: Get the AI, then a plan or a script with it. The Mac may ask about the downloaded server once.
- [ ] **A hosted AI key**: save one in AI settings, quit and open Studio, and see the key still works. Keychain Access
      should show an item "org.openstage.studio"; the settings file must not hold the key itself.
- [ ] **The accessibility driver**: a take with an accessibility-driver script. The Mac asks to let OpenStage Studio
      control the computer (Accessibility); allow it and try again.
- [ ] **VoiceOver**: Studio's pages with VoiceOver on (Command F5): every control reachable with Tab, read with its name,
      every dialog closing with Escape, status said in words. Nothing about VoiceOver is claimed until this is done.
- [ ] **The keyboard alone**: every page and dialog with Tab, Shift Tab, Return, Space and Escape. A Mac's "Keyboard
      navigation" setting (System Settings > Keyboard) may need to be on for Tab to reach buttons.
- [ ] **Sleep**: start the queue on a long run and leave the Mac alone; it must not sleep until the run ends.
- [ ] **Uninstall**: drag the app to the Bin. Your work stays in Documents/OpenStage Studio; the downloads and settings
      stay in your Library's Application Support/org.openstage.studio until you delete that folder.
- [ ] **Decide**: whether a Mac Studio gets Check for updates (it has none now; each new .dmg replaces the app), and
      whether Mac and Windows videos should look alike (CORE-REQUESTS.md, S9).

## Release 1.0.1 and Check for updates, 2026-12-01

Built: Check for updates on the Settings page, a button and never a timer, installing only a download signed with
Studio's update key (docs/updates.md). Tested on this computer against a feed on this computer only.

- [ ] **Back up the update key**: the folder `OpenStageStudio-update-key` in your profile folder, and its password (in your
      password manager). If either is lost, installed Studios can never be updated by the button again.
- [ ] **With a screen reader**, Settings > Updates: the version line, Check for updates, the result read out, the notes
      reachable with the keyboard, and the install confirmation closing with Escape.
- [ ] **The first real update**: once 1.0.2 is published, from an installed 1.0.1, Check for updates, read the notes,
      install, and see that Studio opens again as 1.0.2 with your work and downloads in place.

## The GPU Voice Pack, 2026-11-28

Built: Studio checks `%ProgramData%\GPU Voice Pack` at start, shows the one-time note on a computer with an NVIDIA card and
no pack in use, and the voice uses the pack's `bin` when the folder is kept to this person and the system
(docs/voice-models.md). The installer carries no NVIDIA file, and its build now stops if one is ever there.

- [ ] **Decide: where does ONNX Runtime's CUDA provider come from?** CUDA in Studio needs `onnxruntime_providers_cuda.dll`
      (94 MB) and `onnxruntime_providers_shared.dll` beside the helper, besides NVIDIA's files. They are ONNX Runtime's
      (MIT, not NVIDIA's) and must match the ONNX Runtime the helper is built with. Without them an installed Studio with
      the pack still uses DirectML when the computer is busy. Choices: (a) Studio's installer carries them (the setup grows
      from about 42 MB to about 80 MB); (b) Studio downloads them on request, pinned and checked like the voice; (c) the
      pack carries them, which ties every app of both suites to one ONNX Runtime version.
- [ ] **Confirm the pack's layout with PrismQDA's build:** NVIDIA's DLLs in `bin`, and `version.json` written last with
      `{"version": "..."}`. Studio looks only there.
- [ ] **Security recheck follow-ups** (the security review's recheck notes, 2026-11-28): with the pack installed and the CUDA provider
      beside the helper, watch a CUDA voice run in Process Monitor for any NVIDIA DLL looked for outside the pack's `bin`
      (such as `nvrtc64_*.dll`); and make sure the pack's installer never adds `bin` to PATH. Loading only from `bin`
      (`SetDefaultDllDirectories` with `AddDllDirectory`) would also stop a computer-wide CUDA install being used: your
      call.
- [ ] With the pack installed from a hub: Studio shows no note, and on a busy computer the voice event names "the graphics
      card (CUDA)" (once the provider question is settled).
- [ ] With a screen reader (run from the repository; an installed Studio does not show the note until it carries the CUDA
      provider, Jason 2026-12-01): on first start on a computer with an NVIDIA card and no pack, the note is read out once; Tab
      reaches its Dismiss button; Dismiss puts the focus on the page's heading; the note does not come on the next start.

## The voice on the graphics card, 2026-11-26

- [x] **Listen: CUDA against the processor, and DirectML.** Three course lines, each made three ways, are in
      the PrismQDA course folder's `renders\voice-device-check` (`line-N-processor.wav`, `line-N-cuda.wav`,
      `line-N-directml.wav`; made again on 2026-11-27 from 2b462cd, as the first set was deleted with its note folder).
      Measured, CUDA is the processor's voice and DirectML is duller and hissier (docs/voice-models.md). Do your ears agree?
      **Jason, 2026-11-27:** "I cannot tell the difference between processor and cuda. Directml just BARELY softer."
- [x] **Decide: may the installer carry CUDA?** It needs NVIDIA's CUDA 13 runtime and cuDNN 9 (NVIDIA's licences, about
      1.5 GB), now only in `%LOCALAPPDATA%\openstage-cuda-trial` on this computer. Without them the voice stays on the
      processor, as before.
      **Jason, 2026-11-27: DirectML for installs.** The installer carries no NVIDIA files. An installed Studio uses DirectML
      (Windows' own `DirectML.dll`) when the computer is busy; Jason's own computer keeps CUDA. Built the same day: on a
      busy computer the voice tries CUDA, then DirectML, then the processor (docs/voice-models.md).

## Security fixes of 2026-11-24

The fixes the security review of 2026-11-17 asked for:

- [x] `Check Same Video.bat` (the demo-mode hook and the helper changed; neither should change a frame). Passed on the
      fixes on 2026-11-27, with the new fingerprint the browser engine update gave (docs/release.md).
- [ ] `Test Installed App.bat` on a setup with the fixes (the shell finds its engine and the work folder another way, and
      Studio's own page has a stricter rule for what it may reach).
- [ ] **Your AI key moves to a protected form** the first time this version reads your AI settings. An older Studio, or a
      checkout without the fix, then asks for the key again. Merge the fix everywhere you run Studio first.
- [ ] `Review Video.bat`: open a review and add a blurred box; it should still go straight into the script.

## Development list round of 2026-11-15/16

### Watch and listen

- [ ] **A video made from a recording.** `Check Recording.bat` leaves two in `renders\plan-a-lesson-from-a-recording-repeat`.
      Is the plain narration ("In the Subject list, choose Science.") acceptable as a first draft, or should the draft
      say more?
- [ ] **A lecture video.** `Check Lecture.bat` leaves two in `renders\lecture-check`. Are the slides readable at 1080p,
      and is their look (light background, the accent colour for the bar and bullets) right for your courses? A project
      setting for the slides' colours can be added.
- [ ] **The description track.** Load a video's `descriptions.vtt` as a descriptions track in a player or a video site
      that offers one, and judge whether it says what a viewer who cannot see the screen needs.

### Try with real things

- [ ] **A real recording.** Record Practice Planner with OpenStage Recorder (or Author's recorder) with the interaction log
      on (`record --interactions on`), then drag the `.capture` folder onto `Script From Recording.bat`. The example
      recording is written by hand; a real one may name controls differently (a drop-down list's choices especially).
- [ ] **A lecture from your own notes**, by hand (`Write Lecture.bat` with no AI chosen) and with your AI. The AI path has
      been checked only with tests, not with a real model.

### Accessibility

- [ ] **A screen reader on the new pages**: From a recording and Lecture (and the earlier ones). The automatic checks prove
      every control has a name and every page opens by its name, not how they sound.
- [ ] **Spoken description (WCAG 2.1 1.2.5, level AA).** Until the shared speech engine (C5) is in the core, the
      description is text only. Studio's narration already describes each step's action, and the transcript carries the
      descriptions (1.2.3, level A). Decide whether that is enough for your 2027 date for tutorial videos, or whether
      lectures with pictures need spoken description sooner (`CORE-REQUESTS.md`, S1).

### Checks that spend your hosted AI key

Not run this round, because they call the AI chosen in Set Up AI with your key: `Check AI Scripts.bat`, `Check Batch.bat`,
`Check Reach.bat` (its hosted AI part). The code they cover changed only slightly (the script format is version 3; AI-written
scripts now say so). Run them when you are happy to spend the credit.

### Installer and release

- [x] **A signed build**, tested and published as the 0.1.0 alpha 1 pre-release (2026-11-16, `docs/code-signing.md`).
- [x] **Release 1.0.0**, signed, tested and published as the first full release (2026-11-27, `docs/code-signing.md`).
- [x] **Decide what to do with 0.1.0 alpha 1**, which still has the flaw 1.0.0 fixes (an installed alpha runs a
      `src\engine\main.ts` found in a folder above it): leave it, say in its notes to use 1.0.0, or delete it.
      **Jason, 2026-12-01: say in its notes to use 1.0.0.** Done the same day: the alpha's release notes now open with
      a note that 1.0.0 replaces it, why, and to install 1.0.0 over it. The alpha stays published as a pre-release.
- [ ] **Install the published release by hand** from its GitHub page: the download, SmartScreen, the installer's own
      wizard (the test used the silent install), and a first look at the window.
- [ ] The installed-app test leaves its example video and the examples in your work folder (`Documents\OpenStage Studio`). Delete
      them if you like; Studio copies the examples again when needed.

### Decisions waiting on the shared core

See `CORE-REQUESTS.md`: C5 (spoken description, and maybe moving Studio's narration onto it), C1's description track,
"send to", and an automation id in a recording's log.
