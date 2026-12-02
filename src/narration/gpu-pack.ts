// The GPU Voice Pack: an optional, separate installer, offered by Prism Hub and OpenStage Hub on a computer with an NVIDIA
// card, that holds NVIDIA's CUDA runtime and cuDNN for every app of both suites. Studio's own installer carries none of
// NVIDIA's files and works without it (the voice runs on the processor, or on the card through DirectML).
//
// The helper (`studio-helper gpu-pack`, studio-helper/src/gpu_pack.rs) says whether the computer has an NVIDIA card and
// whether the pack in %ProgramData%\GPU Voice Pack is installed and safe to use; the voice itself uses the pack's files
// only when it is. This file decides the window's one-time note.

import { runHelper } from "../pipeline/helper.ts";

/** The note, in the words agreed for every app of both suites. */
export const GPU_PACK_NOTE = "For faster voices, install the GPU Voice Pack from the Hub.";

export interface GpuPack {
  nvidia: boolean;
  /** installed: in use for the voice. missing: not there. refused: there, but another account could change it, so not used. */
  pack: { state: "installed"; version: string; folder: string } | { state: "missing" } | { state: "refused"; why: string };
}

const NOTHING: GpuPack = { nvidia: false, pack: { state: "missing" } };

/** What the helper said, checked; when it says nothing usable, no card and no pack (so no note). */
export function readGpuPack(events: { event: string; [key: string]: unknown }[]): GpuPack {
  const e = events.find((x) => x.event === "gpu-pack");
  if (!e || typeof e.nvidia !== "boolean" || !e.pack || typeof e.pack !== "object") return NOTHING;
  const p = e.pack as Record<string, unknown>;
  if (p.state === "installed" && typeof p.version === "string" && typeof p.folder === "string") return { nvidia: e.nvidia, pack: { state: "installed", version: p.version, folder: p.folder } };
  if (p.state === "refused" && typeof p.why === "string") return { nvidia: e.nvidia, pack: { state: "refused", why: p.why } };
  return { nvidia: e.nvidia, pack: { state: "missing" } };
}

/**
 * The note to show, or null: only on a computer with an NVIDIA card, only while the pack is not in use, and only once
 * (`shown` is whether it was ever shown on this computer). A pack that is there but refused counts as missing, as it does
 * in the hubs, which offer to install it again.
 *
 * Never in an installed Studio for now (`installedStudio`; Jason, 2026-12-01, for 1.0.1): the voice there can use the pack
 * only with ONNX Runtime's CUDA provider beside the helper, which the installer does not carry yet (TESTING-TODO.md), so the
 * pack would not make it faster. Not shown means not recorded as shown, so the note still comes once when it would help.
 */
export function gpuPackNote(state: GpuPack, shown: boolean, installedStudio = false): string | null {
  return state.nvidia && state.pack.state !== "installed" && !shown && !installedStudio ? GPU_PACK_NOTE : null;
}

/** Ask the helper. Without a helper, or if it fails, there is no card and no pack as far as the note goes. */
export async function askGpuPack(exe: string): Promise<GpuPack> {
  try {
    return readGpuPack(await runHelper(exe, ["gpu-pack"]));
  } catch {
    return NOTHING;
  }
}
