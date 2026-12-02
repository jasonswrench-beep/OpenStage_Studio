import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
// @ts-expect-error The build tool is plain JavaScript.
import { builtInPubkey, folderFlags, missingFrom, namingUserFolder, NEEDED, nvidiaFiles, RELEASE, setupUrl, updateManifest, webviewMode } from "../tools/build-installer.mjs";
// @ts-expect-error The staging tool is plain JavaScript.
import { resourceMap } from "../tools/stage-app.mjs";

const ROOT = resolve(import.meta.dirname, "..");

test("the Rust builds are told to leave out this computer's folder names, the user folder first", () => {
  const flags = folderFlags("C:\\Users\\Someone", {}, "C:\\Work\\Studio") as string[];
  assert.equal(flags[0], "--remap-path-prefix=C:\\Users\\Someone=/home");
  assert.equal(flags[3], "--remap-path-prefix=C:\\Work\\Studio=/openstage-studio");
  assert.equal(flags.at(-1), "-Clink-arg=/PDBALTPATH:%_PDB%");
});

test("a file naming the user folder is found, in either slash, either case, as text or UTF-16", () => {
  const base = mkdtempSync(join(tmpdir(), "studio-names-"));
  try {
    const home = "C:\\Users\\Someone";
    const files = {
      plain: Buffer.from("nothing here"),
      back: Buffer.from("at C:\\Users\\someone\\x"),
      fwd: Buffer.from("at c:/users/Someone/x"),
      wide: Buffer.from("C:\\Users\\Someone\\y", "utf16le"),
      escaped: Buffer.from('"C:\\\\Users\\\\Someone\\\\z"'),
    };
    for (const [n, b] of Object.entries(files)) writeFileSync(join(base, n), b);
    const named = (namingUserFolder(Object.keys(files).map((n) => join(base, n)), home) as string[]).map((f) => f.split(/[\\/]/).pop());
    assert.deepEqual(named, ["back", "fwd", "wide", "escaped"]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("NVIDIA's files are caught in a setup, and Studio's own and Windows' are not", () => {
  const theirs = ["x\\cudart64_13.dll", "x\\bin\\cublasLt64_13.dll", "x/cufft64_12.dll", "x\\cudnn_ops64_9.dll", "x\\cudnn64_9.dll", "x\\nvinfer_10.dll", "x\\nvrtc64_130_0.dll", "x\\NVIDIA-notes.exe"];
  const ours = ["x\\studio-helper.exe", "x\\openstage-studio.exe", "x\\DirectML.dll", "x\\$PLUGINSDIR\\System.dll", "x\\node\\node.exe", "x\\third-party\\onnxruntime\\LICENSE.txt", "x\\cuda-notes.txt"];
  assert.deepEqual(nvidiaFiles([...theirs, ...ours]), theirs);
});

test("Studio's installer settings carry no NVIDIA file and no CUDA provider", async () => {
  const { readFileSync } = await import("node:fs");
  for (const f of ["src-tauri/tauri.conf.json", "src-tauri/tauri.installer.json"]) {
    const places = Object.keys(JSON.parse(readFileSync(join(ROOT, f), "utf8")).bundle?.resources ?? {});
    assert.deepEqual(nvidiaFiles(places), [], f);
    assert.ok(!places.some((p) => /onnxruntime_providers_(cuda|tensorrt)/i.test(p)), f);
  }
});

test("the installer script's way of getting the web view is read", () => {
  assert.equal(webviewMode('!define INSTALLWEBVIEW2MODE "embedBootstrapper"\n'), "embedBootstrapper");
  assert.equal(webviewMode("nothing"), null);
});

test("a setup missing a file Studio needs is caught", () => {
  const base = mkdtempSync(join(tmpdir(), "studio-setup-"));
  try {
    for (const p of NEEDED as string[]) {
      mkdirSync(join(base, ...p.split("/").slice(0, -1)), { recursive: true });
      writeFileSync(join(base, ...p.split("/")), "x");
    }
    assert.deepEqual(missingFrom(base), []);
    rmSync(join(base, "engine", "engine.mjs"));
    assert.deepEqual(missingFrom(base), ["engine/engine.mjs"]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("everything the installed app needs is carried as a resource", () => {
  const carried = new Set((resourceMap() as { to: string }[]).map((r) => r.to));
  for (const p of NEEDED as string[]) {
    if (p === "openstage-studio.exe") continue; // The app itself.
    const covered = carried.has(p) || [...carried].some((c) => c.endsWith("/") && p.startsWith(c));
    assert.ok(covered, `${p} is not among the installer's resources`);
  }
});

test("the engine answers in JSON lines, and refuses a job it does not have", () => {
  const r = spawnSync(process.execPath, [join(ROOT, "src", "engine", "main.ts"), "no-such-job"], { encoding: "utf8" });
  assert.equal(r.status, 2);
  const e = JSON.parse(r.stdout.trim());
  assert.equal(e.type, "failed");
  assert.match(e.message, /not one of the engine's jobs/);
});

test("the engine's jobs are the ones the window's shell allows, no more and no fewer", async () => {
  const { JOBS } = await import("../src/engine/main.ts");
  const rust = (await import("node:fs")).readFileSync(join(ROOT, "src-tauri", "src", "engine.rs"), "utf8");
  const listed = [.../const JOBS: &\[&str\] = &\[([^\]]*)\]/.exec(rust)![1].matchAll(/"([a-z-]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...listed].sort(), [...JOBS].sort());
});

test("the update feed's file names the release's setup on github.com, with its signature and notes", () => {
  const m = updateManifest({ version: "1.0.2", notes: "Fixes.", signature: "c2ln\n", name: "OpenStage-Studio-1.0.2-Setup.exe", date: new Date("2026-12-01T10:20:30.456Z") });
  assert.deepEqual(m, {
    version: "1.0.2",
    notes: "Fixes.",
    pub_date: "2026-12-01T10:20:30Z",
    platforms: { "windows-x86_64": { signature: "c2ln", url: "https://github.com/jasonswrench-beep/OpenStage_Studio/releases/download/v1.0.2/OpenStage-Studio-1.0.2-Setup.exe" } },
  });
  assert.equal(setupUrl(RELEASE, `OpenStage-Studio-${RELEASE}-Setup.exe`).startsWith("https://github.com/jasonswrench-beep/OpenStage_Studio/"), true);
});

test("the build reads the update key built into Studio, and the shell's feed is on github.com", () => {
  assert.equal(builtInPubkey('pub const PUBKEY: &str = "abc";'), "abc");
  assert.equal(builtInPubkey('pub const PUBKEY: &str = "";'), "");
  assert.equal(builtInPubkey("no key here"), null);
  const source = readFileSync(join(ROOT, "src-tauri", "src", "updates.rs"), "utf8");
  assert.notEqual(builtInPubkey(source), null, "updates.rs has PUBKEY");
  assert.match(source, /pub const ENDPOINT: &str = "https:\/\/github\.com\/jasonswrench-beep\/OpenStage_Studio\/releases\/download\/update-feed\/latest\.json";/);
  assert.match(source, /format!\("OpenStage-Studio-\{version\}-Setup\.exe"\)/, "the setup's name is the one the build gives it");
});

test("the window may use Studio's three update commands and none of the updater plugin's own", () => {
  const cap = JSON.parse(readFileSync(join(ROOT, "src-tauri", "capabilities", "default.json"), "utf8"));
  for (const p of ["allow-update-state", "allow-update-check", "allow-update-install"]) assert.ok(cap.permissions.includes(p), p);
  assert.deepEqual(cap.windows, ["main"], "the practice program's window gets none");
  assert.ok(!cap.permissions.some((p: string) => p.startsWith("updater:")), "no permission of the plugin itself");
  const build = readFileSync(join(ROOT, "src-tauri", "build.rs"), "utf8");
  for (const c of ["update_state", "update_check", "update_install"]) assert.ok(build.includes(`"${c}"`), c);
});

test("the version is the same everywhere a release names it", () => {
  const conf = JSON.parse(readFileSync(join(ROOT, "src-tauri", "tauri.conf.json"), "utf8"));
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const cargo = (dir: string) => /^version = "([^"]+)"/m.exec(readFileSync(join(ROOT, dir, "Cargo.toml"), "utf8"))![1];
  const server = /serverInfo: \{ name: "openstage-studio", version: "([^"]+)" \}/.exec(readFileSync(join(ROOT, "src", "connector", "server.ts"), "utf8"))![1];
  assert.deepEqual([conf.version, pkg.version, cargo("src-tauri"), cargo("studio-helper"), server], [RELEASE, RELEASE, RELEASE, RELEASE, RELEASE]);
});
