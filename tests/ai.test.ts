import test from "node:test";
import assert from "node:assert/strict";
import type { Answerer, Question } from "../src/ai/ask.ts";
import { jsonIn } from "../src/ai/ask.ts";
import { cleanStep, collapseRepeats, controlLines, planVideos, repairStep, writeMetadata, writeScript } from "../src/ai/roles.ts";
import { typingProblem } from "../src/ai/rehearse.ts";
import type { Step } from "../src/script/format.ts";
import { describeChoice, missing } from "../src/ai/settings.ts";
import { readProjectManual } from "../src/manual/import.ts";
import { chapterText, findChapter } from "../src/manual/manual.ts";
import { findProgram } from "../src/pipeline/programs.ts";
import type { Script } from "../src/script/format.ts";
import { fitsPattern, validateScript } from "../src/script/validate.ts";
import { matches, readZip, safeName } from "../src/util/zip.ts";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { forThisComputer, unpackRuntime, type LocalAiManifest } from "../src/ai/local.ts";
import { readTarGz } from "../src/util/tar.ts";

const ROOT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");

/** A stand-in model that gives the written answers in turn, and remembers what it was asked. */
function standIn(answers: string[]): Answerer & { asked: Question[] } {
  const asked: Question[] = [];
  return { name: "a stand-in model", pictures: false, asked, ask: async (q) => (asked.push(q), answers.shift() ?? "{}"), close: async () => undefined };
}

const program = findProgram("practice-planner");
const controls = [
  { id: "toolbar.lesson.new", label: "New lesson", role: "button", shownAtStart: true },
  { id: "editor.title", label: "Lesson title", role: "textbox", shownAtStart: false },
  { id: "toolbar.insert", label: "Insert", role: "button", shownAtStart: true },
  { id: "menu.insert.objective", label: "Learning objective", role: "menuitem", shownAtStart: false },
  { id: "editor.save", label: "Save lesson", role: "button", shownAtStart: false },
];
const check = (s: Script) => validateScript(s, { controls: controls.map((c) => c.id), controlPatterns: ["sidebar.lesson.*"] }).errors.map((e) => `${e.path}: ${e.message}`);
const MANUAL = "examples/manuals/Practice Planner Guide.openexplainer";

test("the invented manual reads as a documentation project, with its steps and what was clicked", () => {
  const m = readProjectManual(MANUAL);
  assert.equal(m.product, "Practice Planner");
  assert.deepEqual(m.chapters.map((c) => c.title), ["About this guide", "Planning lessons"]);
  const ch = findChapter(m, "planning");
  assert.equal(ch.topics.filter((t) => t.depth === 1).length, 6);
  const text = chapterText(ch);
  assert.match(text, /1\. On the toolbar, click \[\[New lesson\]\]\. \(clicked: button "New lesson"\)/);
  assert.match(text, /Result: A blank lesson opens on the right/);
  assert.throws(() => findChapter(m, "nowhere"), /has no chapter called "nowhere"/);
});

test("zip names that could reach outside a folder are refused", () => {
  assert.ok(safeName("topics/a.json"));
  for (const bad of ["../x", "/x", "C:x", "a\\b", "a/../b", ""]) assert.equal(safeName(bad), false, bad);
  assert.ok(matches("ggml-cpu-zen4.dll", "ggml-cpu*.dll"));
  assert.equal(matches("ggml-cpu-zen4.exe", "ggml-cpu*.dll"), false);
  assert.ok(readZip(readFileSync(MANUAL)).some((e) => e.name === "project.json"));
});

test("an answer's JSON is found among words and code fences", () => {
  assert.deepEqual(jsonIn('Here it is:\n```json\n{"a": [1, "}"]}\n```'), { a: [1, "}"] });
  assert.throws(() => jsonIn("no json"), /no JSON/);
});

test("the planner's videos get stable names, positions and the proposed status", async () => {
  const a = standIn([JSON.stringify({ playlist: "Planning lessons", videos: [{ title: "Make a new lesson", goal: "You can make a lesson.", covers: ["Making a new lesson"] }, { title: "Make a new lesson", goal: "Again." }] })]);
  const p = await planVideos(a, program, "Guide", "Planning lessons", "text");
  assert.deepEqual(p.videos.map((v) => [v.id, v.position, v.status]), [["make-a-new-lesson", 1, "proposed"], ["make-a-new-lesson-2", 2, "proposed"]]);
});

test("the scriptwriter is asked again with the problems until its script passes the check", async () => {
  const bad = { title: "Make a lesson", goal: "You can make a lesson.", startState: { demoProject: "demo-lessons-01" }, steps: [{ action: "click", target: "New lesson", narration: "Select New lesson." }] };
  const good = { ...bad, steps: [{ action: "Click", target: "toolbar.lesson.new", narration: "Select New lesson.", expect: "A blank lesson", extra: "dropped" }, { action: "type", target: "editor.title", value: "Leaves", narration: "Type a title." }] };
  const a = standIn([JSON.stringify(bad), JSON.stringify(good)]);
  const { script, rounds } = await writeScript(a, { program, video: { id: "v", title: "Make a lesson", goal: "You can make a lesson.", covers: [], position: 1, status: "approved" }, manualText: "1. Click New lesson.", controls, check });
  assert.equal(rounds, 2);
  assert.match(a.asked[1].user, /"New lesson" is not a control name/);
  assert.equal(script.steps[0].action, "click");
  assert.equal((script.steps[0] as unknown as Record<string, unknown>).extra, undefined);
  assert.equal(script.program.id, "practice-planner");
  assert.match(a.asked[0].user, /menu\.insert\.objective: "Learning objective" \(menuitem\) \[not shown at the start\]/);
});

test("a repair replaces the steps it names and keeps the rest", async () => {
  const script = { format: "openstage-studio-script", version: 2, title: "T", goal: "G", program: { id: "practice-planner", name: "Practice Planner" }, startState: { demoProject: "demo-lessons-01" },
    steps: [
      { action: "click", target: "toolbar.lesson.new", narration: "One." },
      { action: "click", target: "menu.insert.objective", narration: "Two." },
      { action: "click", target: "editor.save", narration: "Three." },
    ] } as unknown as Script;
  const a = standIn([JSON.stringify({ why: "The menu was not open.", from: 2, steps: [{ action: "click", target: "toolbar.insert", narration: "Open Insert." }, { action: "click", target: "menu.insert.objective", narration: "Two." }] })]);
  const fixed = await repairStep(a, { program, script, failed: 1, error: "The control is not on screen.", controlsNow: controls, textNow: ["Lesson title"], allControls: controls, check });
  assert.deepEqual(fixed.script.steps.map((s) => s.target), ["toolbar.lesson.new", "toolbar.insert", "menu.insert.objective", "editor.save"]);
  assert.equal(fixed.why, "The menu was not open.");
});

test("the metadata writer adds the description, tags and chapters, starting at step 1", async () => {
  const steps = Array.from({ length: 9 }, (_, i) => ({ action: "click", target: "toolbar.lesson.new", narration: `Step ${i + 1}.` }));
  const script = { title: "T", goal: "G", program: { id: "practice-planner", name: "Practice Planner" }, steps } as unknown as Script;
  const a = standIn([JSON.stringify({ description: "Plan a lesson.", tags: ["Planning", "lessons", "school"], chapters: [{ step: 2, name: "Start" }, { step: 3, name: "Write" }, { step: 4, name: "Too close" }, { step: 7, name: "Save" }] })]);
  const { script: out } = await writeMetadata(a, script);
  assert.deepEqual(out.publish, { description: "Plan a lesson.", tags: ["planning", "lessons", "school"] });
  assert.match(a.asked[0].user, /^The program: Practice Planner\./);
  // The first chapter is moved to step 1, and one too close to the one before it is dropped.
  assert.deepEqual(out.steps.map((s) => s.chapter ?? null), ["Start", null, "Write", null, null, null, "Save", null, null]);
});

test("a short script gets a description and tags but no chapters", async () => {
  const steps = Array.from({ length: 5 }, (_, i) => ({ action: "click", target: "toolbar.lesson.new", narration: `Step ${i + 1}.`, ...(i === 2 ? { chapter: "Old" } : {}) }));
  const script = { title: "T", goal: "G", program: { id: "practice-planner", name: "Practice Planner" }, steps } as unknown as Script;
  const a = standIn([JSON.stringify({ description: "Plan.", tags: ["a", "b", "c"], chapters: [{ step: 1, name: "One" }, { step: 3, name: "Two" }] })]);
  const { script: out } = await writeMetadata(a, script);
  assert.deepEqual(out.steps.map((s) => s.chapter ?? null), [null, null, null, null, null]);
});

test("rehearsal flags typing onto words a one-line box already holds, unless they were selected first", () => {
  const box = (id: string, value: string, multiline = false) => ({ id, label: "Item 1", role: "textbox", rect: [0, 0, 1, 1] as [number, number, number, number], visible: true, enabled: true, value, multiline });
  const type = { action: "type", target: "editor.checklist.item.1", value: "Coloured pencils", narration: "x" } as Step;
  assert.match(typingProblem(type, undefined, box("editor.checklist.item.1", "Diary sheets")) ?? "", /already says "Diary sheets", so typing "Coloured pencils" would add to the end of it/);
  assert.equal(typingProblem(type, undefined, box("editor.checklist.item.1", "")), null, "an empty box is fine");
  assert.equal(typingProblem(type, undefined, box("editor.notes", "Plant one bean.", true)), null, "notes take more lines");
  const selectAll = { action: "key", target: "editor.checklist.item.1", value: "Ctrl+A", narration: "x" } as Step;
  assert.equal(typingProblem(type, selectAll, box("editor.checklist.item.1", "Diary sheets")), null, "Ctrl+A first replaces the words");
  assert.notEqual(typingProblem(type, { ...selectAll, target: "editor.title" }, box("editor.checklist.item.1", "Diary sheets")), null, "Ctrl+A on another box does not count");
  assert.equal(typingProblem({ ...type, action: "click" } as Step, undefined, box("editor.checklist.item.1", "Diary sheets")), null);
});

test("numbered controls that appear later count as real", () => {
  assert.ok(fitsPattern("sidebar.lesson.12", "sidebar.lesson.*"));
  assert.equal(fitsPattern("sidebar.lesson.x", "sidebar.lesson.*"), false);
  assert.equal(fitsPattern("sidebar.lesson.", "sidebar.lesson.*"), false);
  assert.ok(fitsPattern("speaker.2.attr.1.name", "speaker.*.attr.*.name"), "several numbers");
  assert.equal(fitsPattern("speaker.2.attr.x.name", "speaker.*.attr.*.name"), false);
  assert.equal(fitsPattern("speakerX2.attr.1.name", "speaker.*.attr.*.name"), false, "a dot is a dot");
  assert.ok(fitsPattern("prop.slide-narration-1-voice", "prop.**"), "** is the rest of a name");
  assert.ok(fitsPattern("tp.dialog-actions.button.1", "**"));
  assert.equal(fitsPattern("prop.", "prop.**"), false, "** is at least one character");
  assert.equal(fitsPattern("props.size", "prop.**"), false);
  assert.ok(fitsPattern("slides.item.3", "slides.item.*"), "one * is still only a number");
  assert.equal(fitsPattern("slides.item.x", "slides.item.*"), false);
  assert.match(controlLines(controls, program), /sidebar\.lesson\.\*: lesson number \* in the list/);
});

test("a repair may reach past the failed step to fix the same problem later on", async () => {
  const script = { format: "openstage-studio-script", version: 2, title: "T", goal: "G", program: { id: "practice-planner", name: "Practice Planner" }, startState: { demoProject: "demo-lessons-01" },
    steps: [
      { action: "click", target: "toolbar.old", narration: "One." },
      { action: "type", target: "editor.title", value: "Leaves", narration: "Two." },
      { action: "click", target: "toolbar.old", narration: "Three." },
      { action: "click", target: "editor.save", narration: "Four." },
    ] } as unknown as Script;
  const a = standIn([JSON.stringify({ why: "Renamed.", from: 1, to: 3, steps: [
    { action: "click", target: "toolbar.lesson.new", narration: "One." },
    { action: "type", target: "editor.title", value: "Leaves", narration: "Two." },
    { action: "click", target: "toolbar.lesson.new", narration: "Three." },
  ] })]);
  const fixed = await repairStep(a, { program, script, failed: 0, error: "There is no control called \"toolbar.old\" on screen.", controlsNow: controls, textNow: [], allControls: controls, check });
  assert.deepEqual([fixed.from, fixed.to], [1, 3]);
  assert.deepEqual(fixed.script.steps.map((s) => s.target), ["toolbar.lesson.new", "editor.title", "toolbar.lesson.new", "editor.save"]);
});

test("a repair that repeats a step where it joins the script is tidied, not refused", async () => {
  const script = { format: "openstage-studio-script", version: 2, title: "T", goal: "G", program: { id: "practice-planner", name: "Practice Planner" }, startState: { demoProject: "demo-lessons-01" },
    steps: [
      { action: "click", target: "toolbar.lesson.new", narration: "One." },
      { action: "type", target: "editor.title", value: "Leaves", narration: "Two." },
      { action: "click", target: "editor.save", narration: "Three." },
    ] } as unknown as Script;
  // The AI repeats step 1 at the start of its repair, and step 3 at the end.
  const a = standIn([JSON.stringify({ why: "Select first.", from: 2, steps: [
    { action: "click", target: "toolbar.lesson.new", narration: "One again." },
    { action: "key", target: "editor.title", value: "Ctrl+A", narration: "Select it." },
    { action: "type", value: "Leaves", narration: "Two." },
    { action: "click", target: "editor.save", narration: "Three." },
  ] })]);
  const fixed = await repairStep(a, { program, script, failed: 1, error: "x", controlsNow: controls, textNow: [], allControls: controls, check });
  assert.deepEqual(fixed.script.steps.map((s) => `${s.action} ${s.target ?? ""}`), ["click toolbar.lesson.new", "key editor.title", "type ", "click editor.save"]);
  assert.equal(fixed.rounds, 1);
  assert.deepEqual(collapseRepeats([{ action: "key", value: "Tab" }, { action: "key", value: "Tab" }] as Step[]).length, 2, "repeated keys are kept");
});

test("stray values from the AI are tidied before the check", () => {
  assert.deepEqual(cleanStep({ action: "TYPE", target: "editor.title", value: 30, narration: "x", expect: "", junk: 1 }), { action: "type", target: "editor.title", value: "30", narration: "x" });
});

test("a hosted choice says what it still needs, and never shows the key", () => {
  assert.match(missing({ choice: "hosted", preset: "claude" }) ?? "", /key/);
  assert.match(missing({ choice: "hosted", preset: "chatgpt", key: "k" }) ?? "", /model/);
  assert.equal(missing({ choice: "hosted", preset: "claude", key: "k" }), null);
  assert.equal(describeChoice({ choice: "hosted", preset: "claude", key: "secret" }).includes("secret"), false);
  assert.equal(describeChoice({ choice: "hosted", preset: "claude", key: "k" }), "Claude (Anthropic), model claude-opus-5-5");
});

/** A .tar.gz made here: plain files, a link and a folder, as llama.cpp's Mac archive has. */
function tarGz(entries: { name: string; body?: string; type?: string; link?: string }[]): Buffer {
  const blocks: Buffer[] = [];
  for (const e of entries) {
    const body = Buffer.from(e.body ?? "");
    const h = Buffer.alloc(512);
    h.write(e.name, 0, 100, "utf8");
    h.write("0000755\0", 100);
    h.write("0000000\0", 108);
    h.write("0000000\0", 116);
    h.write(body.length.toString(8).padStart(11, "0") + "\0", 124);
    h.write("00000000000\0", 136);
    h.write(e.type ?? "0", 156);
    if (e.link) h.write(e.link, 157, 100);
    h.write("ustar\0", 257, "latin1");
    h.write("00", 263);
    h.fill(" ", 148, 156);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "latin1");
    blocks.push(h, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

test("a .tar.gz is read: plain files only, and no name that reaches outside its folder", () => {
  const data = tarGz([
    { name: "llama-b1/", type: "5" },
    { name: "llama-b1/llama-server", body: "server" },
    { name: "llama-b1/libggml.1.0.0.dylib", body: "lib" },
    { name: "llama-b1/libggml.1.dylib", type: "2", link: "libggml.1.0.0.dylib" },
    { name: "../outside", body: "no" },
  ]);
  const found = readTarGz(data);
  assert.deepEqual(found.map((e) => e.name), ["llama-b1/llama-server", "llama-b1/libggml.1.0.0.dylib"]);
  assert.equal(found[0].read().toString(), "server");
  assert.throws(() => readTarGz(Buffer.from("not a tar")), /not a \.tar\.gz/);
});

test("on a Mac the AI runtime comes from its own archive, with its libraries under their short names", () => {
  const pinned = JSON.parse(readFileSync(join(ROOT_DIR, "tools", "local-ai.json"), "utf8")) as LocalAiManifest;
  const mac = forThisComputer(pinned, "darwin");
  const win = forThisComputer(pinned, "win32");
  assert.equal(mac.runtime.tar, "llama-b12359-bin-macos-arm64.tar.gz");
  assert.ok(mac.files.some((f) => f.path === mac.runtime.tar) && !mac.files.some((f) => f.path.endsWith(".zip")), "a Mac downloads only its own runtime");
  assert.ok(win.files.some((f) => f.path === win.runtime.zip) && !win.files.some((f) => f.path.endsWith(".tar.gz")), "Windows downloads only its own runtime");
  const dir = mkdtempSync(join(tmpdir(), "studio-ai-"));
  try {
    writeFileSync(join(dir, "r.tar.gz"), tarGz([
      { name: "b1/llama-server", body: "server" },
      { name: "b1/libggml.1.0.0.dylib", body: "lib" },
      { name: "b1/libggml.1.dylib", type: "2", link: "libggml.1.0.0.dylib" },
      { name: "b1/llama-cli", body: "not kept" },
    ]));
    const m = { ...mac, runtime: { tar: "r.tar.gz", server: "llama-server", keep: ["llama-server"], rename: { "libggml.1.0.0.dylib": "libggml.1.dylib" } } };
    assert.deepEqual(unpackRuntime(m, dir).sort(), ["libggml.1.dylib", "llama-server"]);
    assert.equal(readFileSync(join(dir, "runtime", "libggml.1.dylib"), "utf8"), "lib");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
