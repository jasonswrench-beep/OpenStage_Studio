// The Updates part of the Settings page: Studio's own updates, a button and never a timer (docs/updates.md). Nothing is
// asked of the update feed until the person presses Check for updates; installing is a second step, after a confirmation.
// The shell does the work (src-tauri/src/updates.rs): it checks the download against the update key built into Studio.
//
// Keyboard and screen reader: two buttons in the page's order; every outcome is said on the part's result line (a polite
// status), and the download's progress only every quarter, so a screen reader is not flooded. The confirmation is the
// system's own dialog, which closes with Escape.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ask } from "@tauri-apps/plugin-dialog";
import { busy } from "../engine.ts";
import { button, el, errorText, reportBlock, resultLine } from "../ui.ts";

interface UpdateState {
  version: string;
  set_up: boolean;
  host: string;
  blocked: string | null;
}

interface Found {
  available: boolean;
  version?: string;
  notes?: string;
}

/** The download's progress in words, said only when it reaches a new quarter (or every 10 MB when its size is unknown). */
export function progressWords(received: number, total: number | null | undefined, last: number): { step: number; words: string } | null {
  const mb = (n: number) => (n / 1048576).toFixed(1);
  if (total && total > 0) {
    const step = Math.min(4, Math.floor((received / total) * 4));
    return step > last ? { step, words: `Downloading: ${step * 25}% (${mb(received)} of ${mb(total)} MB).` } : null;
  }
  const step = Math.floor(received / (10 * 1048576));
  return step > last ? { step, words: `Downloading: ${mb(received)} MB so far.` } : null;
}

export async function updatesPart(): Promise<HTMLElement[]> {
  const result = resultLine();
  const found = el("div", {});
  let s: UpdateState;
  try {
    s = await invoke<UpdateState>("update_state");
  } catch (e) {
    return [el("h3", {}, "Updates"), el("p", {}, `Studio could not say whether it can check for updates: ${errorText(e)}`)];
  }
  if (!s.set_up) {
    return [
      el("h3", {}, "Updates"),
      el("p", {}, `This is OpenStage Studio ${s.version}. This version is not set up to check for updates: install a newer version by hand from Studio's releases page on github.com.`),
    ];
  }

  async function install(version: string) {
    const running = busy();
    if (running) {
      result.set(`A job is running (${running}). The installer closes Studio, so wait for the job to end or cancel it, then install.`, "bad");
      return;
    }
    const go = await ask(
      `Download OpenStage Studio ${version}, check that it is signed with Studio's update key, and install it?\n\nStudio closes while it installs and opens again when it is done. Your work, your settings and the downloaded voice and AI model stay where they are. If an assistant is using Studio's connector, close it first.`,
      { title: "Install the update", kind: "warning", okLabel: "Install", cancelLabel: "Not now" },
    );
    if (!go) {
      result.set("Nothing was installed.");
      return;
    }
    result.set(`Downloading OpenStage Studio ${version}...`);
    let last = 0;
    const stop = await listen<{ received: number; total: number | null }>("update-progress", (e) => {
      const p = progressWords(e.payload.received, e.payload.total, last);
      if (p) {
        last = p.step;
        result.set(p.words);
      }
    });
    try {
      const r = await invoke<{ installed: boolean; version?: string }>("update_install");
      result.set(r.installed ? `Installing ${r.version}: Studio closes now and opens again when it is done.` : "No newer version is offered any more, so nothing was installed.", r.installed ? "good" : "plain");
    } catch (e) {
      result.set(errorText(e), "bad");
    } finally {
      stop();
    }
  }

  const check = button("Check for updates", async () => {
    found.replaceChildren();
    result.set(`Asking ${s.host} for the newest version...`);
    try {
      const r = await invoke<Found>("update_check");
      if (!r.available || !r.version) {
        result.set(`OpenStage Studio ${s.version} is the newest version.`, "good");
        return;
      }
      const version = r.version;
      found.append(
        el("h4", {}, `Version ${version} is available`),
        reportBlock(`What is new in version ${version}`, r.notes?.trim() || "The release has no notes."),
        el("div", { className: "actions" }, button(`Download and install version ${version}…`, () => install(version))),
      );
      result.set(`Version ${version} is available. Its notes and the Download and install button follow this message.`, "good");
    } catch (e) {
      result.set(errorText(e), "bad");
    }
  }, { quiet: true });

  return [
    el("h3", {}, "Updates"),
    el("p", {}, `This is OpenStage Studio ${s.version}. Studio checks for a newer version only when you press Check for updates: it asks one address, ${s.host}, and sends nothing from your work. Installing is a second step that asks you first, and Studio installs only a download signed with its update key.`),
    el("div", { className: "actions" }, check),
    result.el,
    found,
  ];
}
