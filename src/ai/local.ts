// The built-in AI model: Qwen 3.5 (4 billion parameters), run on this computer by llama.cpp's server. Downloaded once,
// on request, from the pinned list in tools/local-ai.json, every file checked against its SHA-256 (the same pins the
// documentation tool uses). The server is started only while Studio needs it, listens on this computer only, and is
// stopped afterward. Nothing leaves the computer.

import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { availableParallelism } from "node:os";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { basename, join } from "node:path";
import { downloadVoice, voiceReady, type DownloadOptions, type VoiceManifest } from "../narration/voice-download.ts";
import { appRoot, downloadsRoot } from "../paths.ts";
import { readTarGz } from "../util/tar.ts";
import { matches, readZip, safeName } from "../util/zip.ts";

/** The runtime's archive and what is kept from it: a zip on Windows; on a Mac a .tar.gz, whose libraries are kept under the
 * short names the server loads them by (`rename`). `server` is the program's name (llama-server.exe if not given). */
export interface LocalRuntime {
  zip?: string;
  tar?: string;
  server?: string;
  keep: string[];
  rename?: Record<string, string>;
}

export interface LocalAiManifest extends VoiceManifest {
  model: string;
  modelName: string;
  runtime: LocalRuntime;
  /** The runtime for a Mac with Apple silicon, used in place of `runtime` there. */
  runtimeMac?: LocalRuntime;
  files: (VoiceManifest["files"][number] & { platform?: string })[];
}

/** The pinned list as this computer needs it: only the files for its system, and its system's runtime. */
export function forThisComputer(m: LocalAiManifest, platform: NodeJS.Platform = process.platform): LocalAiManifest {
  const runtime = platform === "darwin" ? m.runtimeMac : m.runtime;
  if (!runtime) throw new Error("The built-in AI model has no runtime for this kind of computer.");
  return { ...m, runtime, files: m.files.filter((f) => !f.platform || f.platform === platform) };
}

export function readLocalManifest(root = appRoot(), platform: NodeJS.Platform = process.platform): LocalAiManifest {
  return forThisComputer(JSON.parse(readFileSync(join(root, "tools", "local-ai.json"), "utf8")) as LocalAiManifest, platform);
}

const serverName = (m: LocalAiManifest) => m.runtime.server ?? "llama-server.exe";

/** Where the built-in model lives: Studio's data folder in local AppData, one folder per pinned version. */
export function localAiFolder(m: LocalAiManifest, env: NodeJS.ProcessEnv = process.env): string {
  return join(downloadsRoot(env), "ai", m.folder);
}

const runtimeFolder = (dir: string) => join(dir, "runtime");

/** Whether the model and its runtime are downloaded and unpacked. */
export function localAiReady(m: LocalAiManifest, dir = localAiFolder(m)): boolean {
  return voiceReady(dir, m) && existsSync(join(runtimeFolder(dir), serverName(m)));
}

/** Download everything (or carry on from where it stopped), then unpack the runtime's files from its zip. */
export async function downloadLocalAi(m: LocalAiManifest, o: DownloadOptions = {}, dir = localAiFolder(m)): Promise<void> {
  await downloadVoice(m, dir, o);
  unpackRuntime(m, dir);
}

/** Unpack only the runtime files the pinned list keeps, flat into the runtime folder. */
export function unpackRuntime(m: LocalAiManifest, dir: string): string[] {
  const out = runtimeFolder(dir);
  mkdirSync(out, { recursive: true });
  const kept: string[] = [];
  const archive = m.runtime.tar ?? m.runtime.zip;
  if (!archive) throw new Error("The built-in AI model's list names no runtime archive.");
  const data = readFileSync(join(dir, archive));
  for (const e of m.runtime.tar ? readTarGz(data) : readZip(data)) {
    if (!safeName(e.name)) continue;
    const found = basename(e.name);
    const name = m.runtime.rename?.[found] ?? found;
    if (!m.runtime.rename?.[found] && !m.runtime.keep.some((k) => matches(found, k))) continue;
    writeFileSync(join(out, name), e.read(), { mode: 0o755 });
    kept.push(name);
  }
  const server = serverName(m);
  if (!kept.includes(server)) throw new Error(`The runtime's archive did not hold ${server}.`);
  return kept;
}

/** A free port on this computer. */
async function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => ok(port));
    });
  });
}

export interface LocalServer {
  /** The chat-completions address, on this computer. */
  address: string;
  model: string;
  /** The server's one-time password. */
  key: string;
  stop(): Promise<void>;
}

/** Start the model's server and wait until it answers. The server is told to stay on this computer. */
export async function startLocalAi(m: LocalAiManifest, o: { log?: (s: string) => void; contextTokens?: number } = {}, dir = localAiFolder(m)): Promise<LocalServer> {
  if (!localAiReady(m, dir)) throw new Error("The built-in AI model is not downloaded yet. Run \"Set Up AI.bat\" and choose the built-in model.");
  const port = await freePort();
  const exe = join(runtimeFolder(dir), serverName(m));
  // A one-time password, given through the environment (never on the command line, which other programs can read), so
  // no other program on this computer can use the server while it runs.
  const key = randomBytes(24).toString("hex");
  // The same options as the documentation tool: this computer only, no web page, no slot list, no thinking, one request
  // at a time.
  const child: ChildProcess = spawn(exe, [
    "--model", join(dir, m.model),
    "--host", "127.0.0.1", "--port", String(port),
    "--ctx-size", String(Math.min(32768, Math.max(1024, o.contextTokens ?? 16384))),
    "--threads", String(Math.min(64, Math.max(1, availableParallelism() - 1))),
    "--parallel", "1",
    "--no-webui", "--no-slots",
    "--reasoning", "off",
    "--cache-ram", "256",
    "--timeout", "600",
  ], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true, env: { ...process.env, LLAMA_API_KEY: key } });
  let err = "";
  child.stderr?.on("data", (d: Buffer) => (err = (err + d.toString()).slice(-4000)));
  const base = `http://127.0.0.1:${port}`;
  o.log?.("Starting the built-in AI model (this takes a moment the first time).");
  const started = Date.now();
  for (;;) {
    if (child.exitCode !== null) throw new Error(`The built-in AI model stopped as it started: ${err.trim().split("\n").slice(-3).join(" ")}`);
    try {
      const r = await fetch(`${base}/health`, { headers: { Authorization: `Bearer ${key}` } });
      if (r.ok) break;
    } catch {
      // Not listening yet.
    }
    if (Date.now() - started > 180000) {
      child.kill();
      throw new Error("The built-in AI model did not start within three minutes.");
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return {
    address: `${base}/v1`,
    model: m.modelName,
    key,
    stop: async () => {
      if (child.exitCode === null) {
        child.kill();
        await new Promise((r) => setTimeout(r, 300));
      }
    },
  };
}
