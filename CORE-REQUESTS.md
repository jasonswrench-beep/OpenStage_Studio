# Requests to the OpenStage shared core

What OpenStage Studio needs from the shared core (`jasonswrench-beep/openstage-core`) that the core does not offer yet.
Studio builds none of these itself; it waits for the core and then builds on what is published. Read with the core's
`CORE-NOTES.md`. Started 2026-11-15, Studio's development list round of that date.

## What Studio uses from the core today

- **C1, the capture format, tag `capture-v0.2.0`**: the window capture, the MP4 writer, the frame canvas and the text
  drawing (`openstage-capture-windows`, `-render`), and the recording reader (`openstage-capture-project`: `open_project`,
  `list_takes`, `read_take_log`), through `studio-helper`. Studio's own copy of this code (from OpenStage Author commit
  3c47a83, identical apart from two reworded comments) was removed on 2026-11-15.

## Requests

### S1. C5, the speech engine, with text to speech on this computer (Studio list item 2)

Studio's development list asks for an audio description track "through C5". C5 is still inside OpenStage Author (the
core's ROADMAP, "OpenStage Recorder: captions, Send to and audio description"). Until it is in the core, Studio writes the
description text only (in the script, a WebVTT description file and the transcript) and speaks none of it.

What Studio needs from C5:

1. **Text to speech on this computer**, callable from a Rust program (Studio's helper) or as a small program with a JSON
   interface: given text, a voice and a rate, a WAV file and its exact length. The same input must give the same sound,
   byte for byte, because Studio's videos must be the same every time they are made (its repeat check compares the sound
   given to the encoder).
2. **One shared install of the voice models** per computer, downloaded on request and checked against pinned SHA-256s,
   never bundled; and a way for a tool to ask whether a voice is installed.
3. **The voices' licences audited by the core** (Studio's rule: open model weights are audited one by one).
4. Studio already narrates with Kokoro-82M (ONNX Runtime and misaki-rs without espeak, `tools/kokoro-model.json`). If C5
   uses the same model, Studio can move its narration to C5 too, and the two would share one download. Studio would
   rather do that than keep a second speech path: say whether C5 will carry Kokoro.

### S2. C1: what an audio description track holds (Studio list item 2)

`capture.json` has `tracks.audioDescription`, empty in 0.2.5, with its contents "defined in later versions". Studio
writes descriptions per step today in its own files. When C1 defines the track, Studio will write a recording's
description track in that form wherever it writes into a capture project (it does not today; it only reads them). Please
also define:

- whether a description is spoken into the video's own sound (pausing it, extended description) or into a second sound
  file, and how a player chooses;
- the WebVTT form (`kind="descriptions"`) the video maker writes beside the MP4, so Studio, the Recorder and Author write
  the same file.

### S3. C1: the "send to" path, for Studio (Studio list item 1)

The core's ROADMAP lists "send to": one recording opened in OpenExplainer, OpenStage Studio or OpenStage Author without
exporting it by hand. Studio reads a recording folder today ("From a recording", `src/recording/import.ts`) when a person
chooses it. When the core defines how a recorder hands a recording to another tool (a command line, a file association,
or a small hand-off file), Studio will accept it. Studio needs only the recording folder's path and, if known, the take.

### S4. C1: a stable control id in the interaction log (Studio list item 1, nice to have)

A recording's `element` line holds a clicked control's name and role, not its automation id. Studio finds each control
again by name and role, in the program itself, and then uses the program's stable ids. An automation id in the `element`
line, when Windows gives one, would make that more reliable for programs whose names change with the language or the
content (a list item named after a document). Optional, a minor version.

### S6. The GPU Voice Pack check, shared by the apps that use it (2026-11-28)

PrismQDA, Prism Transcribe, OpenStage Studio and OpenStage Author each look for the GPU Voice Pack in
`%ProgramData%\GPU Voice Pack` and must trust it only when it is kept to the person, SYSTEM and the Administrators (any
account can make folders there and plant a DLL). Studio has its own copy for now (`studio-helper/src/gpu_pack.rs`: the
NVIDIA card question through DXGI, the folder's permissions, `version.json`, links refused, every file in `bin` checked),
because the pack and its note were asked for before the core had it. When the core offers one crate for this, Studio moves
to it and removes its copy. What Studio needs from it: the pack's state (installed with its version and DLL folder,
missing, or refused with a reason in words), whether the computer has an NVIDIA card, and the same rules the hubs use.

### S5. C1: a caption track's contents (Studio list item 2, later)

Studio makes captions from the script, not from speech. When C1 defines `tracks.captions`, Studio will be able to hand a
recording-based video's captions back to the capture project. Nothing is needed for Studio's own videos.

### S7. C1 on a Mac: the program's name in the permission messages (2026-12-06)

The core's Mac capture says "The Mac has not allowed OpenStage Recorder to record the screen..." (and the same for the
microphone). On a Mac the permission belongs to the app that started the recording, which for Studio is OpenStage Studio.
Studio's helper swaps the name in the message it passes on (`studio-helper/src/main.rs`) until the core lets a program
give its own name (for example a setting on `MacPlatform`, or messages that name no program).

### S8. C1 on a Mac: a window's place and whether it is shown (2026-12-06)

A take needs a window's rectangle in pixels and whether it is on screen, by its handle. The core's Mac code has both
(`window_exists`, `main_scale` and its window list) but keeps them inside the crate, so Studio's helper asks the Mac
itself in a few lines (`studio-helper/src/mac.rs`). When the core makes them public, Studio uses the core's and removes its
own. Windows needs nothing: Studio already asks Windows directly there, as before.

### S9. C1 on a Mac: the same text on both systems (2026-12-06, a question more than a request)

The core draws text with Segoe UI on Windows and the Mac's system font on a Mac, so a title card made on a Mac is not the
same picture as one made on Windows. Each computer still gives the same video every time (Studio's rule), but not the
same video as the other. If the suite wants one look on both, the core would need one font it carries on both systems
(an openly licensed one, audited). Studio is fine with the system fonts until Jason decides.
