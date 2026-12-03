// The player: performs a locked script in the program, through the demo-mode hook, and saves a still picture after every
// change on screen. No AI is involved, and nothing here depends on how fast the computer is: the take records what the
// screen looks like after each change, and the timeline (src/timeline/build.ts) decides when each picture shows.
//
// The real mouse and keyboard are never used. The hook presses the controls directly, and the pointer the viewer follows
// is drawn on afterward, so nothing the person at the computer does can spoil a take. A step in another program's window
// (`window`, format version 4) is worked through Windows' accessibility interface instead (src/pipeline/outside.ts), also
// without the real mouse or keyboard.

import { parseKey, parseScroll, type Script, type Step } from "../script/format.ts";
import type { Rect, TakeLog, TakeStep } from "../timeline/build.ts";
import type { Command, ControlInfo, Hello, TextOnScreen } from "../../demo-hook/protocol.ts";
import { toFrame } from "../../demo-hook/protocol.ts";
import { accessibleScript } from "./targets.ts";
import { describeKey, outsideKey, type Outside } from "./outside.ts";

/** Something that sends a command to the program and waits for its answer. */
export interface Hook {
  send<T = unknown>(command: Command, timeoutMs?: number): Promise<T>;
}

/** Something that saves a still picture of the program's window and returns its id (its fingerprint). `shown`, when it can tell,
 * says whether the program's window is showing: a take that films the screen goes on while the program hides itself. */
export interface Camera {
  grab(): Promise<string>;
  shown?(): Promise<boolean>;
}

export interface PlayOptions {
  /** The size of the captured frame. */
  frame: [number, number];
  /** Said as the take goes, for the log. */
  log?: (line: string) => void;
  /** How many pieces a scroll is shown in. */
  scrollPieces?: number;
  /** Ask the program for the text on screen at every picture, for the frame scan. On unless switched off. */
  readText?: boolean;
  /** Called just before each step; an error it throws fails that step (rehearsal checks steps with it). Takes never use it. */
  beforeStep?: (index: number) => Promise<void>;
  /** The pause after the window settles, before each picture (AFTER_SETTLE_MS unless given; tests give 0). */
  afterSettleMs?: number;
  /** For steps in another program's window: Windows' accessibility interface (src/pipeline/outside.ts). */
  outside?: Outside;
  /** What the camera films: the program's window, or the whole display it is on, given as [left, top, width, height] on the desktop
   * (ProgramEntry.film). A step in another window needs the display; rehearsal, which films nothing, uses that window's display. */
  film?: { kind: "window" } | { kind: "screen"; display: [number, number, number, number] };
}

/** A place on the whole desktop, in screen pixels, as a place in the frame that films `display`. */
export function screenToFrame(rect: [number, number, number, number], display: [number, number, number, number], frame: [number, number]): Rect {
  const sx = frame[0] / display[2];
  const sy = frame[1] / display[3];
  return [Math.round((rect[0] - display[0]) * sx), Math.round((rect[1] - display[1]) * sy), Math.round(rect[2] * sx), Math.round(rect[3] * sy)];
}

/** The pause after the window settles and before each picture, for what Windows fades in by itself. */
export const AFTER_SETTLE_MS = 400;

/** How long a wait step with a target waits for its control to appear. */
export const WAIT_FOR_CONTROL_MS = 60_000;

export class StepFailed extends Error {
  readonly step: number;
  constructor(step: number, message: string) {
    super(`Step ${step + 1}: ${message}`);
    this.step = step;
  }
}

export async function play(given: Script, hook: Hook, camera: Camera, options: PlayOptions): Promise<TakeLog> {
  // For the accessibility driver, steps that name a control by role and name get an id to pass along.
  const script = accessibleScript(given);
  const log = options.log ?? (() => undefined);
  const hello = await hook.send<Hello>({ cmd: "hello" });
  log(`Connected to ${hello.program}: ${hello.controls} controls${hello.hookVersion ? "" : " (through the accessibility driver)"}, page ${hello.viewport[0]} by ${hello.viewport[1]}.`);

  const settle = () => hook.send({ cmd: "settle" });
  // The text on screen at each picture, read from the page (the frame scan also reads the pictures themselves). A program
  // with an older hook has no text command; the frame scan then reads the pictures alone.
  const pageText: Record<string, { text: string; rect: Rect }[]> = {};
  let readText = options.readText !== false && hello.hookVersion >= 2;
  if (options.readText !== false && !readText) log(`${hello.hookVersion ? "This program's demo hook cannot" : "The accessibility driver does not"} report the text on screen; the frame scan will read the pictures only.`);
  // Whether the program's window shows. While it is hidden (OpenStage Capture hides itself to capture) the page cannot be asked to
  // settle and shows no text; the camera, filming the screen, waits for the screen to stop changing by itself.
  const shows = async () => (camera.shown ? camera.shown() : true);
  const shot = async () => {
    if (await shows()) await settle();
    // Windows draws some parts itself, outside the page, and fades them in (a scroller's scroll bar, when a list first appears):
    // the page has settled before they have. A short pause lets them finish, so the picture is the same in every take
    // (2026-11-20: Prism Transcribe's editor, one take caught the scroll bar's arrow a shade lighter).
    await new Promise((r) => setTimeout(r, options.afterSettleMs ?? AFTER_SETTLE_MS));
    const id = await camera.grab();
    if (readText && !pageText[id] && (await shows())) {
      try {
        const answer = await hook.send<{ viewport: [number, number]; items: TextOnScreen[] }>({ cmd: "text" });
        pageText[id] = answer.items.map((t) => ({ text: t.text, rect: toFrame(t.rect, answer.viewport, options.frame) }));
      } catch (e) {
        readText = false;
        log(`The program did not report its text (${e instanceof Error ? e.message : String(e)}); the frame scan will read the pictures only.`);
      }
    }
    return id;
  };
  const where = async (id: string, words?: string, caret?: "before" | "after"): Promise<{ rect: Rect; label: string; role: string }> => {
    const answer = await hook.send<{ viewport: [number, number]; control: ControlInfo }>({ cmd: "position", id, ...(words ? { words, ...(caret ? { caret } : {}) } : {}) });
    if (!answer.control.visible) throw new Error(`The control "${id}" is not on screen.`);
    return { rect: toFrame(answer.control.rect, answer.viewport, options.frame), label: answer.control.label, role: answer.control.role };
  };

  /** Wait until a control is on screen, at most WAIT_FOR_CONTROL_MS. */
  const until = async (id: string) => {
    const end = Date.now() + WAIT_FOR_CONTROL_MS;
    for (;;) {
      try {
        const answer = await hook.send<{ control: ControlInfo }>({ cmd: "position", id });
        if (answer.control.visible) return;
      } catch {
        // Not on screen yet.
      }
      if (Date.now() > end) throw new Error(`The control "${id}" did not appear within ${WAIT_FOR_CONTROL_MS / 1000} seconds.`);
      await new Promise((r) => setTimeout(r, 200));
    }
  };

  await hook.send({ cmd: "reset" });
  await hook.send({ cmd: "loadDemo", name: script.startState.demoProject });
  const start = await shot();
  const steps: TakeStep[] = [];

  for (let index = 0; index < script.steps.length; index++) {
    const step = script.steps[index];
    try {
      await options.beforeStep?.(index);
      steps.push(await playStep(index, step));
    } catch (e) {
      throw e instanceof StepFailed ? e : new StepFailed(index, e instanceof Error ? e.message : String(e));
    }
    log(`Step ${index + 1} of ${script.steps.length} done: ${step.action}${step.target ? ` ${step.target}` : ""}.`);
  }
  await hook.send({ cmd: "hover", id: null });
  return { width: options.frame[0], height: options.frame[1], start, steps, ...(readText ? { pageText } : {}) };

  /** A step in another program's window: found and worked through Windows' accessibility interface. For a click, the program is told
   * first where it lands (hook version 11), so a program that records clicks in other programs records it before the control
   * reacts, as it would a real click. */
  async function playOutsideStep(index: number, step: Step): Promise<TakeStep> {
    const out: TakeStep = { index, changes: [] };
    const hands = options.outside;
    if (!hands) throw new Error(`This step is in the window "${step.window}", and this run cannot reach other programs' windows.`);
    if (options.film?.kind === "window") throw new Error(`This step is in the window "${step.window}", but the take films only the program's own window. The program's entry needs film "screen" (src/pipeline/programs.ts).`);
    const win = step.window!;
    const key = outsideKey(step);
    const named = !!(key.id || key.name);
    if (step.action === "wait") {
      if (named) {
        const end = Date.now() + WAIT_FOR_CONTROL_MS;
        for (;;) {
          const seen = await hands.locate(win, key).then((c) => c.visible, () => false);
          if (seen) break;
          if (Date.now() > end) throw new Error(`${describeKey(key)} did not appear in the window "${win}" within ${WAIT_FOR_CONTROL_MS / 1000} seconds.`);
          await new Promise((r) => setTimeout(r, 200));
        }
      }
      out.changes.push(await shot());
      return out;
    }
    const c = await hands.locate(win, key);
    if (!c.visible) throw new Error(`${describeKey(key)} in the window "${c.window}" is not on screen.`);
    if (!c.enabled) throw new Error(`${describeKey(key)} in the window "${c.window}" is switched off.`);
    const display = options.film?.kind === "screen" ? options.film.display : c.display;
    if (!display) throw new Error(`Could not tell which display the window "${c.window}" is on.`);
    out.target = { rect: screenToFrame(c.rect, display, options.frame), label: c.name, role: c.role };
    // No hover look without the mouse (as with the accessibility driver): the pointer arrives over the control as it is.
    out.hover = await shot();
    if (step.action === "click") {
      // The accessibility driver (version 0) passes it on to a program that reads Studio's clicks (ProgramEntry.clicksFile).
      if (hello.hookVersion >= 11 || hello.hookVersion === 0) {
        const [x, y, w, h] = c.rect;
        await hook.send({ cmd: "outsideClick", x: Math.round(x + w / 2), y: Math.round(y + h / 2), window: c.window, ...(c.name ? { label: c.name } : {}) });
      }
      await hands.press(win, key, "invoke");
      // The program's own control that shows what the click started is done (OpenStage Capture's Review your clicks, after Stop).
      if (step.until) await until(step.until);
      out.changes.push(await shot());
    } else if (step.action === "type") {
      const text = step.value ?? "";
      if (c.role === "combobox") {
        await hands.press(win, key, "choose", text);
        out.changes.push(await shot());
      } else {
        // The box's words are replaced, as a person selects them and types over them (a number box that says 0 becomes 580, not
        // 0580); a box with nothing in it is left as it is.
        if (c.value) {
          await hands.press(win, key, "setValue", "");
          out.changes.push(await shot());
        }
        for (const ch of text) {
          await hands.press(win, key, "append", ch);
          out.changes.push(await shot());
        }
      }
    } else throw new Error(`A step in another program's window is a click, typing or a wait, not ${step.action}.`);
    return out;
  }

  async function playStep(index: number, step: Step): Promise<TakeStep> {
    if (step.window !== undefined) return playOutsideStep(index, step);
    const out: TakeStep = { index, changes: [] };
    const calloutId = step.callout ? ("around" in step.callout ? step.callout.around : "to" in step.callout ? step.callout.to : step.callout.near) : undefined;
    if (step.words && !(hello.hookVersion >= 5)) {
      throw new Error(`${hello.hookVersion ? "This program's demo hook is older than version 5 and cannot" : "The accessibility driver cannot"} click on words inside a control.`);
    }
    // A control below or above what shows is scrolled into view first, as a person scrolls to it before reaching for it or before
    // the viewer is shown it (hook version 10). Without this, a step acted on a control out of sight and the video showed nothing.
    const toReveal = step.action === "open" ? undefined : step.action === "wait" ? calloutId : (step.target ?? calloutId);
    // The accessibility driver (hook version 0) scrolls a control into view all at once, and says the amount was 0.
    if (toReveal && (hello.hookVersion >= 10 || hello.hookVersion === 0)) {
      const { amount } = await hook.send<{ amount: number }>({ cmd: "reveal", id: toReveal });
      if (amount) {
        const pieces = options.scrollPieces ?? 6;
        out.reveal = [];
        let done = 0;
        for (let k = 1; k <= pieces; k++) {
          const next = Math.round((amount * k) / pieces);
          await hook.send({ cmd: "reveal", id: toReveal, amount: next - done });
          done = next;
          out.reveal.push(await shot());
        }
      }
    }
    if (step.target && step.action !== "open" && step.action !== "wait") {
      // On words, the pointer goes to the words rather than the middle of the control.
      out.target = await where(step.target, step.words, step.caret);
      // The pointer arrives over the control: show the program's hover look.
      await hook.send({ cmd: "hover", id: step.target });
      out.hover = await shot();
    }
    if (calloutId) out.callout = await where(calloutId);

    switch (step.action) {
      case "click":
        await hook.send({ cmd: "click", id: step.target!, ...(step.words ? { words: step.words, ...(step.caret ? { caret: step.caret } : {}) } : {}) });
        if (step.until) await until(step.until);
        out.changes.push(await shot());
        break;
      case "type": {
        const text = step.value ?? "";
        const role = out.target?.role ?? "";
        if (step.target) {
          // Click into the field first, as a person would.
          await hook.send({ cmd: "click", id: step.target });
          out.changes.push(await shot());
        }
        if (role === "combobox") {
          await hook.send({ cmd: "type", ...(step.target ? { id: step.target } : {}), text });
          out.changes.push(await shot());
        } else {
          for (const ch of text) {
            // With a target, every key names its field, so typing never depends on where the page thinks the focus is.
            await hook.send({ cmd: "type", ...(step.target ? { id: step.target } : {}), text: ch });
            out.changes.push(await shot());
          }
        }
        break;
      }
      case "key": {
        const key = parseKey(step.value ?? "")!;
        // A repeated key is pressed that many times, with a picture after each press.
        for (let n = 0; n < (step.repeat ?? 1); n++) {
          await hook.send({ cmd: "key", ...(step.target ? { id: step.target } : {}), key: key.key, modifiers: key.modifiers });
          if (step.until && n === (step.repeat ?? 1) - 1) await until(step.until);
          out.changes.push(await shot());
        }
        break;
      }
      case "scroll": {
        const s = parseScroll(step.value)!;
        const pieces = options.scrollPieces ?? 6;
        let done = 0;
        for (let k = 1; k <= pieces; k++) {
          const target = Math.round((s.amount * k) / pieces);
          await hook.send({ cmd: "scroll", ...(step.target ? { id: step.target } : {}), axis: s.axis, amount: target - done });
          done = target;
          out.changes.push(await shot());
        }
        break;
      }
      case "open":
        await hook.send({ cmd: "reset" });
        await hook.send({ cmd: "loadDemo", name: step.value! });
        out.changes.push(await shot());
        break;
      case "wait":
        // With a target: until that control is on screen (the program finishing work of its own). Only the picture afterward is
        // used, so how long it took never shows in the video.
        if (step.target) await until(step.target);
        out.changes.push(await shot());
        break;
      case "drag":
        throw new Error("Drag is not performed in this version.");
    }
    if (step.target) await hook.send({ cmd: "hover", id: null });
    return out;
  }
}
