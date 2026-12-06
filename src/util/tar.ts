// Reading .tar.gz files: the AI runtime's download for a Mac (llama.cpp's macOS build comes as one). Only reading, only plain
// files (links and folders are passed over), and every name is checked with the zip reader's rule before anything is made
// from it, so an archive cannot write outside the folder it is unpacked into.

import { gunzipSync } from "node:zlib";
import { safeName, type ZipEntry } from "./zip.ts";

const BLOCK = 512;

function text(b: Buffer, from: number, length: number): string {
  const raw = b.subarray(from, from + length);
  const end = raw.indexOf(0);
  return raw.subarray(0, end < 0 ? raw.length : end).toString("utf8");
}

function octal(b: Buffer, from: number, length: number): number {
  const t = text(b, from, length).trim();
  if (t === "") return 0;
  if (!/^[0-7]+$/.test(t)) throw new Error("This is not a tar file (or it is damaged).");
  return parseInt(t, 8);
}

/** The plain files in a .tar.gz, with their names (safe ones only; see `safeName`). Throws, in words, if it is not one.
 * Reading more than `mostRead` bytes unpacked is refused, so a small crafted file cannot fill the computer's memory. */
export function readTarGz(data: Buffer, mostRead = 1024 * 1024 * 1024): ZipEntry[] {
  let tar: Buffer;
  try {
    tar = gunzipSync(data, { maxOutputLength: mostRead });
  } catch {
    throw new Error("This is not a .tar.gz file (or it is damaged, or far too large).");
  }
  const entries: ZipEntry[] = [];
  let at = 0;
  let longName: string | undefined;
  let paxPath: string | undefined;
  while (at + BLOCK <= tar.length) {
    const header = tar.subarray(at, at + BLOCK);
    if (header.every((x) => x === 0)) break;
    const size = octal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 0x30);
    const body = at + BLOCK;
    if (body + size > tar.length) throw new Error("This tar file is cut short.");
    const bytes = tar.subarray(body, body + size);
    at = body + Math.ceil(size / BLOCK) * BLOCK;
    if (type === "L") {
      longName = text(bytes, 0, bytes.length);
      continue;
    }
    if (type === "x") {
      // A pax header: "<length> path=<name>\n" lines; only the name matters here.
      const m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(bytes.toString("utf8"));
      paxPath = m?.[1];
      continue;
    }
    if (type === "g") continue;
    const prefix = header.subarray(257, 262).toString("latin1") === "ustar" ? text(header, 345, 155) : "";
    const name = (paxPath ?? longName ?? (prefix ? `${prefix}/${text(header, 0, 100)}` : text(header, 0, 100))).replace(/^\.\//, "");
    longName = paxPath = undefined;
    if (type !== "0" && type !== "7") continue; // folders, links and the rest
    if (!safeName(name)) continue;
    entries.push({ name, size, read: () => Buffer.from(bytes) });
  }
  return entries;
}
