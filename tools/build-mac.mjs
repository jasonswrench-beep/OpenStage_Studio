// SPDX-License-Identifier: Apache-2.0
// Builds OpenStage Studio for Apple silicon Macs (macOS 13.4 or later): the app, and with --sign a .dmg. It runs on a Mac;
// GitHub's Mac does it (.github/workflows/mac.yml, docs/mac.md).
//
//   node tools/build-mac.mjs            the app, unsigned: a check that everything builds and is in its place
//   node tools/build-mac.mjs --sign     the app and the .dmg, every program in it signed with the identity in
//                                       APPLE_SIGNING_IDENTITY, and the app notarized by Apple (APPLE_ID, APPLE_PASSWORD, APPLE_TEAM_ID)
//
// What goes in is what the Windows installer carries (src-tauri/tauri.conf.json and tauri.installer.json), made for the Mac
// (src-tauri/tauri.mac.conf.json): Studio's program and, beside it in Contents/MacOS, the helper (Tauri's "external binary");
// in Contents/Resources the engine, Node.js for macOS on Apple silicon (tools/node-runtime.json, "mac", checked by its
// SHA-256), the download lists, the examples and the licences.
//
// Signing (--sign): Tauri signs Studio's program, the helper and the app, and sends the app to Apple's notary service. It does
// not sign a program placed among the resources, and Apple refuses an app with any program in it unsigned, so Node is signed
// first, with the hardened runtime, a secure timestamp and the entitlements its JavaScript engine needs
// (src-tauri/mac/node.entitlements.plist).
//
// Then the app is checked: everything in its place, the helper and Node start, the bundled engine answers, and (signed) every
// program in it is signed with the Developer ID, a timestamp and the hardened runtime, the ticket is stapled, and the Mac's
// own gatekeeper accepts it.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, closeSync, copyFileSync, existsSync, openSync, readSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TAURI = join(ROOT, "src-tauri");
const TARGET = "aarch64-apple-darwin";
const NODE_DIR = join(TAURI, "runtime", "node-mac");
const BUILD = join(TAURI, "mac-build");
const HELPER_DIR = join(ROOT, "studio-helper");
const RELEASE = JSON.parse(readFileSync(join(TAURI, "tauri.conf.json"), "utf8")).version;

const say = (words = "") => console.log(words);
function fail(words) {
  console.error(`\nThe Mac build stopped: ${words}`);
  process.exit(1);
}
function run(program, args, options = {}) {
  const r = spawnSync(program, args, { stdio: "inherit", ...options });
  if (r.status !== 0) fail(`${[program, ...args].join(" ")} did not work.`);
  return r;
}
const output = (program, args) => spawnSync(program, args, { encoding: "utf8" });
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/** Whether a file is a Mach-O program or library (by its first four bytes). */
function isMachO(file) {
  const head = Buffer.alloc(4);
  const fd = openSync(file, "r");
  try {
    if (readSync(fd, head, 0, 4, 0) < 4) return false;
  } finally {
    closeSync(fd);
  }
  const magic = head.readUInt32BE(0);
  return [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca].includes(magic);
}

function filesIn(folder) {
  const out = [];
  for (const name of readdirSync(folder)) {
    const p = join(folder, name);
    const s = statSync(p);
    if (s.isDirectory()) out.push(...filesIn(p));
    else if (s.isFile()) out.push(p);
  }
  return out;
}

/** The path settings both Rust programs are built with, so no folder of the building computer is written into either
 * (build-installer.mjs's, without the Windows linker's own flag). */
async function rustEnv(more = {}) {
  const { folderFlags } = await import("./build-installer.mjs");
  // Both programs are built for the oldest macOS the app runs on (tauri.mac.conf.json), which is the one ONNX Runtime's library is built for.
  // And without the linker's debug map, which names every library it read by its full path (ONNX Runtime's comes from a cache
  // in the user folder); a Mac program needs none of it to run, and its crash reports still name the functions.
  const env = { ...process.env, MACOSX_DEPLOYMENT_TARGET: "13.4", CARGO_PROFILE_RELEASE_STRIP: "debuginfo", ...more };
  delete env.RUSTFLAGS;
  env.CARGO_ENCODED_RUSTFLAGS = folderFlags().filter((f) => f.startsWith("--remap-path-prefix=")).join("\x1f");
  return env;
}

/** Node.js for the Mac, as pinned, unless the same build is already unpacked. */
async function fetchNode() {
  const pin = JSON.parse(readFileSync(join(ROOT, "tools", "node-runtime.json"), "utf8")).mac;
  if (!pin) fail("tools/node-runtime.json has no \"mac\" entry.");
  const infoFile = join(NODE_DIR, "runtime-info.json");
  const info = existsSync(infoFile) ? JSON.parse(readFileSync(infoFile, "utf8")) : null;
  if (info?.sha256 === pin.sha256 && existsSync(join(NODE_DIR, "node")) && sha256(readFileSync(join(NODE_DIR, "node"))) === info.nodeSha256) {
    return say(`  Node.js for the Mac, as pinned (already here)`);
  }
  say(`  downloading ${pin.url} (${(pin.size / 1048576).toFixed(0)} MB)`);
  const res = await fetch(pin.url);
  if (!res.ok) fail(`Node.js could not be downloaded: ${res.status} ${res.statusText}.`);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length !== pin.size || sha256(data) !== pin.sha256) fail(`the Node.js download is not the pinned file (SHA-256 ${sha256(data)}, ${data.length} bytes).`);
  const { readTarGz } = await import("../src/util/tar.ts");
  rmSync(NODE_DIR, { recursive: true, force: true });
  mkdirSync(NODE_DIR, { recursive: true });
  const entries = readTarGz(data);
  for (const [from, to] of Object.entries(pin.keep)) {
    const e = entries.find((x) => x.name === from);
    if (!e) fail(`${from} is not in the Node.js download.`);
    writeFileSync(join(NODE_DIR, to), e.read());
  }
  chmodSync(join(NODE_DIR, "node"), 0o755);
  writeFileSync(infoFile, JSON.stringify({ sha256: pin.sha256, nodeSha256: sha256(readFileSync(join(NODE_DIR, "node"))) }, null, 2) + "\n");
  say("  Node.js for the Mac: checked and unpacked (node and its LICENSE)");
}

/** The helper for Apple silicon, where Tauri looks for an external binary. */
async function buildHelper() {
  run("cargo", ["build", "--release", "--locked", "--target", TARGET, "--manifest-path", join(HELPER_DIR, "Cargo.toml")], { env: await rustEnv() });
  const built = join(HELPER_DIR, "target", TARGET, "release", "studio-helper");
  if (!existsSync(built)) fail("the helper did not build.");
  mkdirSync(join(TAURI, "mac"), { recursive: true });
  const dest = join(TAURI, "mac", `studio-helper-${TARGET}`);
  copyFileSync(built, dest);
  chmodSync(dest, 0o755);
  return dest;
}

function signNode(identity) {
  say(`  signing Node.js as ${identity}`);
  run("codesign", ["--force", "--options", "runtime", "--timestamp", "--sign", identity, "--entitlements", join(TAURI, "mac", "node.entitlements.plist"), join(NODE_DIR, "node")], { stdio: ["ignore", "ignore", "inherit"] });
}

/** Tauri's settings for this build: the Mac overlay, written where Tauri is given it. */
function tauriConfig() {
  const config = JSON.parse(readFileSync(join(TAURI, "tauri.mac.conf.json"), "utf8"));
  delete config.$schema;
  mkdirSync(BUILD, { recursive: true });
  const file = join(BUILD, "tauri.mac.build.json");
  writeFileSync(file, JSON.stringify(config, null, 2) + "\n");
  return file;
}

function appPath() {
  const dir = join(TAURI, "target", TARGET, "release", "bundle", "macos");
  const found = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".app")) : [];
  if (found.length !== 1) fail(`expected one app in ${dir}, found ${found.length}.`);
  return join(dir, found[0]);
}

function checkApp(app, signed) {
  say(`Checking ${app}...`);
  const contents = join(app, "Contents");
  const res = join(contents, "Resources");
  const must = [
    join(contents, "MacOS", "openstage-studio"),
    join(contents, "MacOS", "studio-helper"),
    join(res, "node", "node"),
    join(res, "node", "LICENSE.txt"),
    join(res, "engine", "engine.mjs"),
    join(res, "engine", "pdf.worker.mjs"),
    join(res, "tools", "kokoro-model.json"),
    join(res, "tools", "local-ai.json"),
    join(res, "examples", "plan-a-lesson.json"),
    join(res, "LICENSE.txt"),
    join(res, "NOTICE.txt"),
  ];
  const missing = must.filter((p) => !existsSync(p)).map((p) => relative(app, p));
  if (missing.length) fail(`the app lacks: ${missing.join(", ")}`);
  if (existsSync(join(res, "studio-helper.exe"))) fail("the app carries the Windows helper.");
  for (const key of ["NSDocumentsFolderUsageDescription", "NSDesktopFolderUsageDescription", "NSDownloadsFolderUsageDescription", "NSAppTransportSecurity:NSAllowsLocalNetworking"]) {
    if (output("/usr/libexec/PlistBuddy", ["-c", `Print :${key}`, join(contents, "Info.plist")]).status !== 0) fail(`Info.plist has no ${key}.`);
  }
  const arch = output("lipo", ["-archs", join(contents, "MacOS", "studio-helper")]).stdout.trim();
  if (arch !== "arm64") fail(`the helper is built for "${arch}", not Apple silicon.`);
  // The helper answers (it lists the Mac's voices, which needs no permission), Node runs, and the bundled engine answers.
  const voices = output(join(contents, "MacOS", "studio-helper"), ["voices"]);
  if (voices.status !== 0 || !voices.stdout.includes('"event":"voices"')) fail(`the helper did not list the Mac's voices: ${voices.stderr || voices.stdout}`);
  say(`  the helper starts and lists ${JSON.parse(voices.stdout.trim().split("\n").pop()).voices.length} of the Mac's voices`);
  const node = output(join(res, "node", "node"), ["--version"]);
  if (node.status !== 0) fail("the app's Node.js did not start.");
  say(`  Node.js ${node.stdout.trim()} starts`);
  const before = new Set(filesIn(contents));
  const engine = spawnSync(join(res, "node", "node"), [join(res, "engine", "engine.mjs"), "no-such-job"], { encoding: "utf8", env: { ...process.env, OPENSTAGE_STUDIO_RESOURCES: res } });
  if (!`${engine.stdout}${engine.stderr}`.includes("no-such-job")) fail(`the bundled engine did not answer: ${engine.stderr || engine.stdout}`);
  say("  the bundled engine starts and refuses a job it does not have");
  const added = filesIn(contents).filter((f) => !before.has(f));
  if (added.length) fail(`starting the programs left files in the app, which breaks its signature: ${added[0]}`);
  const programs = filesIn(contents).filter(isMachO);
  say(`  ${programs.length} programs in the app: ${programs.map((p) => relative(contents, p)).join(", ")}`);
  if (!signed) return;
  run("codesign", ["--verify", "--deep", "--strict", "--verbose=2", app]);
  const unsigned = programs.filter((p) => {
    const info = output("codesign", ["-dv", "--verbose=2", p]).stderr;
    return !info.includes("Authority=Developer ID Application") || !info.includes("Timestamp=") || !/flags=.*runtime/.test(info);
  });
  if (unsigned.length) fail(`these are not signed with the Developer ID, a timestamp and the hardened runtime: ${unsigned.map((p) => relative(app, p)).join(", ")}`);
  const nodeEntitlements = output("codesign", ["-d", "--entitlements", "-", "--xml", join(res, "node", "node")]).stdout;
  if (!nodeEntitlements.includes("com.apple.security.cs.allow-jit")) fail("Node.js is not signed with com.apple.security.cs.allow-jit; it would not run.");
  run("xcrun", ["stapler", "validate", app]);
  run("spctl", ["--assess", "--type", "execute", "--verbose=2", app]);
  say("  signed, notarized, stapled, and accepted by the Mac's gatekeeper");
}

async function main(argv) {
  if (process.platform !== "darwin") fail("this builds the Mac app, on a Mac (GitHub's Mac does it: .github/workflows/mac.yml).");
  const sign = argv.includes("--sign");
  const identity = process.env.APPLE_SIGNING_IDENTITY ?? "";
  if (sign && !identity) fail("--sign needs APPLE_SIGNING_IDENTITY (the workflow reads it from the certificate).");
  say(`OpenStage Studio ${RELEASE} for Apple silicon Macs${sign ? ", signed and notarized" : ", unsigned (a check build)"}.`);

  say("1. Node.js, which runs the engine.");
  await fetchNode();
  say("2. The engine.");
  const { bundleEngine } = await import("./bundle-engine.mjs");
  const { bytes } = await bundleEngine({ quiet: true });
  say(`  bundled: ${(bytes / 1048576).toFixed(1)} MB, with PDF.js's worker beside it`);
  say("3. The helper.");
  await buildHelper();
  if (sign) signNode(identity);
  say("4. The app" + (sign ? ", its .dmg, and Apple's notarization." : "."));
  const tauri = [join(ROOT, "node_modules", "@tauri-apps", "cli", "tauri.js"), "build", "--target", TARGET, "--config", tauriConfig()];
  tauri.push(...(sign ? ["--bundles", "app,dmg"] : ["--bundles", "app", "--no-sign"]));
  const env = await rustEnv();
  // Tauri is never given the update key: a Mac's Studio has no update feed yet (docs/mac.md).
  for (const name of ["TAURI_SIGNING_PRIVATE_KEY", "TAURI_SIGNING_PRIVATE_KEY_PATH", "TAURI_SIGNING_PRIVATE_KEY_PASSWORD"]) delete env[name];
  run(process.execPath, tauri, { cwd: ROOT, env });
  const app = appPath();
  // Every place a program or the engine names this computer's user folder, as text. One is allowed: ONNX Runtime's library
  // (the voice) carries the source paths of the computer it was built on, which is also a GitHub Mac whose user is "runner",
  // so on GitHub's Mac those paths look like ours. They are the library's own, the same on every computer that builds Studio.
  const home = homedir();
  const theirs = [`${home}/work/ort-artifacts/`];
  const named = [];
  for (const file of [join(app, "Contents", "MacOS", "openstage-studio"), join(app, "Contents", "MacOS", "studio-helper"), join(TAURI, "engine", "engine.mjs")]) {
    const text = readFileSync(file).toString("latin1");
    for (let at = text.indexOf(home); at >= 0; at = text.indexOf(home, at + 1)) {
      if (theirs.some((t) => text.startsWith(t, at))) continue;
      named.push(`${relative(ROOT, file)}: ${JSON.stringify(text.slice(Math.max(0, at - 40), at + 160).replace(/[^ -~]/g, "."))}`);
      break;
    }
  }
  if (named.length) fail(`these name this computer's user folder:\n  ${named.join("\n  ")}`);
  say("  neither program, nor the engine, names this computer's user folder");
  checkApp(app, sign);
  say(`\nBuilt ${app}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main(process.argv.slice(2));
}
