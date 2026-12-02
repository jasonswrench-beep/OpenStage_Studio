import test from "node:test";
import assert from "node:assert/strict";
import { GPU_PACK_NOTE, gpuPackNote, readGpuPack } from "../src/narration/gpu-pack.ts";

const said = (nvidia: unknown, pack: unknown) => [{ event: "gpu-pack", nvidia, pack }];

test("the helper's answer about the GPU Voice Pack is read, and anything else counts as no card and no pack", () => {
  assert.deepEqual(readGpuPack(said(true, { state: "missing" })), { nvidia: true, pack: { state: "missing" } });
  assert.deepEqual(readGpuPack(said(true, { state: "installed", version: "1.0.0", folder: "C:\\ProgramData\\GPU Voice Pack" })), {
    nvidia: true,
    pack: { state: "installed", version: "1.0.0", folder: "C:\\ProgramData\\GPU Voice Pack" },
  });
  assert.deepEqual(readGpuPack(said(false, { state: "refused", why: "another account can change it" })), { nvidia: false, pack: { state: "refused", why: "another account can change it" } });
  // An installed pack with no version is not taken as installed.
  assert.deepEqual(readGpuPack(said(true, { state: "installed" })), { nvidia: true, pack: { state: "missing" } });
  for (const nothing of [[], [{ event: "error", message: "x" }], said("yes", { state: "missing" }), said(true, null)]) {
    assert.deepEqual(readGpuPack(nothing), { nvidia: false, pack: { state: "missing" } });
  }
});

test("the note shows once, only with an NVIDIA card, and only while the pack is not in use", () => {
  assert.equal(GPU_PACK_NOTE, "For faster voices, install the GPU Voice Pack from the Hub.");
  const missing = { nvidia: true, pack: { state: "missing" as const } };
  assert.equal(gpuPackNote(missing, false), GPU_PACK_NOTE);
  assert.equal(gpuPackNote(missing, true), null, "already shown on this computer");
  assert.equal(gpuPackNote({ nvidia: false, pack: { state: "missing" } }, false), null, "no NVIDIA card");
  assert.equal(gpuPackNote({ nvidia: true, pack: { state: "installed", version: "1.0.0", folder: "x" } }, false), null, "the pack is in use");
  assert.equal(gpuPackNote(missing, false, true), null, "never in an installed Studio until it carries the CUDA provider");
  assert.equal(gpuPackNote(missing, false, false), GPU_PACK_NOTE, "run from the repository, it still shows");
  // A pack another account could change is not used, so it counts as missing, as in the hubs.
  assert.equal(gpuPackNote({ nvidia: true, pack: { state: "refused", why: "x" } }, false), GPU_PACK_NOTE);
});
