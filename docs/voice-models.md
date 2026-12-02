# Local voice models: the audited shortlist

Jason chose a downloadable local speech model as the default voice, and then Kokoro-82M run natively inside Studio's helper
(both 2026-11-14). That is built: see "What was built" at the end. The audit below was checked on 2026-11-14 against the model
cards, LICENSE files and source code (links further down).

What a model must have: weights that may be passed on and used commercially with no non-commercial clause; runtime code
that is permissive; a text front end (the part that turns spelling into sounds) that is not GPL, or a permissive
replacement; a way to run it on Windows without Python; and the same sound for the same text every time.

## The candidates

| Model | Size | Sound | English voices | Weights | Front end | Runs natively | Same every time | Verdict |
|---|---|---|---|---|---|---|---|---|
| Kokoro-82M 1.0 | 92 to 326 MB | 24 kHz | 28 (US and UK) | Apache-2.0 | misaki, Apache-2.0; its GPL fallback can be switched off; Rust ports are MIT | Yes (ONNX) | With a fixed seed, to be proven | Passes, with conditions |
| Supertonic 3 (or 2) | about 400 MB | 44.1 kHz | 10 | OpenRAIL-M, with use rules | None needed (reads letters directly) | Yes (official Rust example) | After seeding its noise | Passes, with conditions |
| MeloTTS English | not stated | not checked | 5 accents | MIT | Permissive, but needs a large language model and Python | No | With a fixed seed | Fallback only |
| Kitten TTS 0.8 | 25 to 80 MB | 24 kHz | 8 | Apache-2.0 | Needs espeak-ng (GPL) as shipped | Yes (ONNX) | Not documented | Fails as shipped |
| Kitten TTS 2 | 8 to 954 MB | 24 kHz | 115 | Community licence that ends above a revenue level | Needs espeak-ng (GPL) | Yes | Not documented | Fails |
| Piper voices | about 60 MB a voice | varies | many | Varies; the best known English voice is research only | Built in espeak-ng; the engine is GPL-3 | Yes | Noise in the model | Fails |
| Matcha-TTS | not stated | not stated | 1 | Not stated | Needs espeak-ng | Yes | With a fixed seed | Fails |

## Recommendation

1. **Kokoro-82M.** The best English narration of the group, many US and UK voices, Apache-2.0 weights. It is also the voice
   OpenStage Author already narrates with, so the suite would sound the same. Conditions: use its dictionary front end with
   the GPL fallback switched off, add a permissive way to say words missing from the dictionary (letter-to-sound rules or
   spelling them out), and prove that two runs give identical sound (seed the model's noise, or make it a fixed input).
2. **Supertonic.** No front end to license and official Rust code. Conditions: its licence's use rules must be passed on to
   users, including that machine-made content is disclosed (Studio already records how each video was narrated, so the
   disclosure line is available); its noise must be seeded for repeatable sound; its repository is archived, so it gets
   no more updates.

## Two ways to run Kokoro (Jason chose A)

- **A. Natively in Studio's helper** (recommended): the ONNX model run by a permissive runtime inside `studio-helper`, with a
  permissive Rust front end. No Python and no GPL anywhere. More work, and the front end's handling of unknown words needs
  testing on real manuals.
- **B. Reuse Author's narration voice**: run the Kokoro engine that OpenStage Author installs on request (a separate program,
  with its GPL parts installed by the person, as `docs/narration-setup.md` in Author explains). Quickest, and one voice for
  the whole suite, but it needs Author's install, brings Python back as a separate program, and its sound has not been
  checked for exact repeats.

## Pages opened

- https://huggingface.co/hexgrad/Kokoro-82M
- https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX
- https://raw.githubusercontent.com/hexgrad/kokoro/main/kokoro/istftnet.py
- https://github.com/hexgrad/misaki
- https://lib.rs/crates/misaki-rs
- https://docs.rs/crate/voice-g2p/latest/source/README.md
- https://huggingface.co/Supertone/supertonic-2
- https://huggingface.co/Supertone/supertonic-3 (and its LICENSE, onnx and voice_styles folders)
- https://github.com/supertone-inc/supertonic (and rust/src/helper.rs)
- https://github.com/KittenML/KittenTTS (and pyproject.toml)
- https://huggingface.co/KittenML/kitten-tts-mini-0.8
- https://huggingface.co/KittenML/kitten-tts-2
- https://github.com/OHF-Voice/piper1-gpl (and docs/LICENSING.md)
- https://github.com/myshell-ai/MeloTTS (and melo/text/english.py), https://huggingface.co/myshell-ai/MeloTTS-English
- https://github.com/shivammehta25/Matcha-TTS (and matcha/text/cleaners.py)

Not yet checked: MeloTTS's sound rate and size, Matcha's weights licence, Piper's voice sizes, whether the Kokoro and
Kitten ONNX files contain unseeded random steps, and whether the Rust front end builds on Windows.

## What was built (2026-11-14)

- `studio-helper/src/kokoro.rs` runs the ONNX model with ONNX Runtime (linked in, one thread; on the graphics card since
  2026-11-26, below) and turns
  words into sounds with misaki-rs built without its GPL fallback. Words its dictionary does not know go through Studio's
  own fallback: joined words are split where the case changes (OpenStage), two known words written as one are found, common
  endings are taken off, and anything left is spelled out letter by letter. Studio's pronunciation list comes first.
- `tools/kokoro-model.json` pins the model's revision and every file's size and SHA-256 (the model, its vocabulary and the 28
  English voices: 340 MB). `Get Voice.bat` downloads them into `%LOCALAPPDATA%\org.openstage.studio\voices\` (until 2026-11-15 `...\OpenStage Studio\voices\`, moved across by itself), with
  progress, carrying on after an interruption, and stopping on Ctrl+C; a file that does not match is refused.
- The default voice is `af_heart` (US English); any of the 28 can be named in `studio-project.json`.
- The same text gives the same sound every time: checked byte for byte, and in the acceptance test (two full runs from
  scratch, identical sound).
- `studio-helper phonemes --text "..."` shows how a line will be said, to check a pronunciation.
- Licences: ONNX Runtime includes Eigen, under the Mozilla Public License 2.0 (file-level copyleft, not GPL), and misaki-rs
  uses language-tokenizer, under the WTFPL. Both were accepted on 2026-11-14: Eigen is used unchanged and NOTICE says where
  its source is; the WTFPL has no conditions.

## The graphics card and the front end (2026-11-26)

- Where the model runs (`OPENSTAGE_VOICE_DEVICE`, read by the helper): by default on the processor while the computer is
  quiet, and on the graphics card while other work uses a tenth of the processor or more (Jason, 2026-11-26:
  "if there is any other work happening, go to the graphics card. It just sucks up too much of the CPU"): through CUDA
  where NVIDIA's files are, else through DirectML (2026-11-27, below). `processor`,
  `cuda`, `directml` and `graphics-card` (CUDA, else DirectML) choose one. A card must take the model and say a test word;
  if it does not, or fails part way, the voice is on the processor and the helper says why in a note. The `voice` event
  names the device. `Check Same Video.bat` keeps both of its runs on the processor unless told otherwise.
- CUDA needs NVIDIA's CUDA 13 runtime (cudart, cuBLAS, cuFFT) and cuDNN 9, which are under NVIDIA's own licences and are not
  part of Studio or its installer: the helper looks for them in `OPENSTAGE_CUDA_DIR`, else
  `%LOCALAPPDATA%\openstage-cuda-trial\bin`, else Windows' usual places. With ort's `cuda` and `copy-dylibs` features the
  build downloads ONNX Runtime's CUDA build (89 MB, from the same place as before; it carries DirectML too) and puts
  `onnxruntime_providers_cuda.dll` and `onnxruntime_providers_shared.dll` beside the helper. Without them, or without NVIDIA's
  files, CUDA is simply not taken. The installer carries none of them (Jason, 2026-11-27); NVIDIA's files come only in
  the GPU Voice Pack (below).
- Measured on 2026-11-26 (RTX 3050, eight course lines, against the processor): CUDA, with full 32-bit sums (TF32 off) and
  deterministic kernels, gives every line the same length to the sample, the same loudness (within 0.01 dB), the same pitch
  (median difference 0 cents) and a spectrum within 0.06 dB in every band (log-spectral distance about 0.5 dB, where the
  same recording shifted by 11 ms is about 3 dB): by every measure here the same voice, though not the same to the sample
  (Jason's ears are the last check, TESTING-TODO.md). It is 4 to 10 times as
  fast, and the same every run. DirectML on the same card is about 3 times as fast and the same every run, but its timbre is
  not the processor's: 3.5 to 5 dB less between 1 and 4 kHz, about 2 dB more above 4 kHz and 1.5 dB quieter, whatever its
  settings (graph optimisation, fusion, device). Jason's ears, 2026-11-27, on three course lines made all three ways: "I cannot
  tell the difference between processor and cuda. Directml just BARELY softer."
- **DirectML for installs (Jason, 2026-11-27).** On a busy computer the voice tries CUDA, then DirectML, then the processor.
  An installed Studio carries only `studio-helper.exe`, without ONNX Runtime's CUDA provider or NVIDIA's files, so CUDA is
  not taken there and the voice goes to DirectML; on a computer with NVIDIA's files and the provider beside the helper (the
  build folder), it stays on CUDA. DirectML needs nothing from Studio: Windows has `DirectML.dll` in System32 (1.15.6 on
  this computer, newer than the 1.15.4 the build copies beside the helper), and the helper alone in an empty folder ran the
  voice there. Before this, a card that did not take the voice used up ONNX Runtime's one environment, so the processor
  could not load after it ("only one environment is allowed per process") and an install narrated nothing while the
  computer was busy; the environment is now made once and kept.

## The GPU Voice Pack (2026-11-28)

The plan for both suites (Jason, 2026-11-28): one optional **GPU Voice Pack** installer holds NVIDIA's CUDA and cuDNN files
for every app; no app's main installer carries them, and every app still works on the processor. People get it from
Prism Hub or OpenStage Hub, which show it as an optional download on a computer with an NVIDIA card. It installs to
`%ProgramData%\GPU Voice Pack` and writes `version.json` there. PrismQDA builds the pack (only files NVIDIA's licence lists
as redistributable, with NVIDIA's licence notice); Studio does not build it and carries none of its files.

- **Studio's installer carries no NVIDIA file**, checked on 2026-11-28 in the setups of 1.0.0 (the published file, by its
  SHA-256) and 0.1.0 alpha 1: their only DLLs are the installer's own NSIS plugins. `Build Installer.bat` now stops if
  one is ever there (`nvidiaFiles` in `tools/build-installer.mjs`), and a test keeps NVIDIA files and ONNX Runtime's CUDA
  provider out of the installer's settings.
- **What Studio expects of the pack**: NVIDIA's DLLs in `%ProgramData%\GPU Voice Pack\bin`, and `version.json` holding
  `{"version": "<release>"}`, written last, as the hubs' own rules say (OpenStage Hub, `docs/how-it-works.md`, "Add-ons").
- **Trusted only when kept**: the folder, `version.json`, `bin` and every file in `bin` must be owned by this person,
  SYSTEM or the Administrators, with no permission that lets anyone else change them or add to them, and none of them may
  be a link or a junction (`studio-helper/src/gpu_pack.rs`, the hubs' test plus the link test). Any account can make
  folders under `%ProgramData%`, so a folder that fails could hold a DLL planted by another account; it is never put on
  the voice's search path, and the voice's note says why if CUDA then fails.
- **One handle, top folder first** (security recheck of 2026-11-28, G1). Each path is opened once without following
  links; the handle's own attributes say whether it is a link, and its owner and permissions are read from that same
  handle. Looking them up by name followed a junction, so another account could have swapped one in between the link
  test and the permission test. The top folder is checked before anything is read through it; once a real folder is
  found kept, no other account can turn it into a link or rename it (Users have no DELETE on it and no delete-child on
  `%ProgramData%`).
- **What the person is told** (G2). A pack folder made by another account, or open to one, cannot be fixed from the
  Hub, because the pack's installer refuses such a folder: the note says an administrator has to delete it. When only
  something inside the person's own folder is open to another account, it says to install the pack again.
- **The voice**: on a busy computer it tries CUDA, then DirectML, then the processor, as before. CUDA looks for NVIDIA's
  files in `OPENSTAGE_CUDA_DIR` (development), then the pack's `bin` when it is trusted, then
  `%LOCALAPPDATA%\openstage-cuda-trial\bin` (the development computer's trial copy), then Windows' usual places.
- **The note**: at start, `studio-helper gpu-pack` asks DXGI for the graphics adapters' vendor numbers (NVIDIA is 10DE;
  nothing about the computer leaves it) and checks the pack. With an NVIDIA card and no pack in use (none, or one that is
  refused), the window shows "For faster voices, install the GPU Voice Pack from the Hub." once on this computer, read out
  through the status line, with a Dismiss button that puts the focus on the page's heading. It is recorded as shown
  (`gpuPackNoteShown` in `studio.json`, or `local-settings.json` in the repository) when it is shown, so it never comes
  again. **An installed Studio does not show it yet** (Jason, 2026-12-01, for 1.0.1): its voice can use the pack only with
  ONNX Runtime's CUDA provider beside the helper, which the installer does not carry yet, so the pack would not make it
  faster. It is not recorded as shown there, so it comes once in the release that carries the provider.
- **Not yet decided: ONNX Runtime's CUDA provider.** CUDA in Studio also needs `onnxruntime_providers_cuda.dll` (94 MB) and
  `onnxruntime_providers_shared.dll` (11 KB) beside the helper. They are ONNX Runtime's (MIT), not NVIDIA's, and must be
  the very ONNX Runtime version the helper is built with. Studio's installer carries neither, so an installed Studio with
  the pack still goes to DirectML on a busy computer until this is decided (TESTING-TODO.md).

## The front end

- The fallback no longer spells out what it does not know. Letters and digits written together are said piece by piece
  (F6 "F six", F10 "F ten", P07 and INT-01 "zero seven" and "zero one", H.264 "H two six four", Shift+F6 "Shift plus F
  six"); a known word with an ending comes before splitting (copied is copy with -ed, not "co pied"); and a name is sounded
  out from its spelling (Priya, Delgado, Theo, Mei, Kokoro), stressed on the first syllable or, in a word of three or more
  that ends in a vowel, the last but one. Only initials (capitals) and what cannot be said as one word are spelled.
- A number with a decimal point keeps every digit: "51.50" is "fifty one point five zero", "2.0" "two point zero" and
  "1.1's" "one point one's" (the dictionary alone said "fifty one point five", "two" and only "s"). Other decimals, money and
  numbers with more than one point are left to the dictionary, which says them right; "1's" is "ones" (it was "s").
- A clip's key carries the front end's version (`KOKORO_WORDS` in `src/narration/narration.ts`), so clips made before a
  change are made again. Raise it with any change that says a word another way.
