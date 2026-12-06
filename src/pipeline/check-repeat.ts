// The acceptance test for repeatable takes: make the same script into a video twice, from scratch each time (new
// narration, a new take), and check that both runs give the same video.
//
// Four things are compared, from the inside out:
//   1. the take: the same still pictures, in the same order, for every step
//   2. the timeline: every picture, pointer place, click, callout and clip at the same frame
//   3. what went into the encoder: every frame's pixels and every sound sample (fingerprints from the assembly)
//   4. the finished MP4 files, read back with Windows' own decoder and compared frame by frame
//
// node src/pipeline/check-repeat.ts <script.json> [--monitor <n>]

import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { helperPath, runHelper } from "./helper.ts";
import { makeVideo, ROOT, type MadeVideo } from "./make-video.ts";
import { isMain } from "../util/is-main.ts";

export async function checkRepeat(scriptPath: string, log: (s: string) => void = console.log, monitor?: number): Promise<boolean> {
  const name = basename(scriptPath, ".json");
  const base = resolve(ROOT, "renders", `${name}-repeat`);
  rmSync(base, { recursive: true, force: true });
  // Both runs make their narration on the same device: by itself the helper moves the voice to the graphics card while the
  // computer is busy, which sounds the same but is not the same to the sample. OPENSTAGE_VOICE_DEVICE=cuda checks the card.
  process.env.OPENSTAGE_VOICE_DEVICE ||= "processor";
  log(`The voice runs on: ${process.env.OPENSTAGE_VOICE_DEVICE}.`);
  const runs: MadeVideo[] = [];
  for (const run of ["first", "second"]) {
    log(`\n=== The ${run} run ===`);
    const folder = join(base, run);
    runs.push(await makeVideo(scriptPath, folder, { log, clipDir: join(folder, "narration"), monitor, frameScan: false }));
  }
  const [a, b] = runs;
  // Through the accessibility driver the program's own effects are not held still, so the pictures need only be the
  // same to the eye (every frame at least 40 dB alike, as the comparison judges); the timing and sound must still match.
  const toTheEye = a.take.steps.length > 0 && JSON.parse(readFileSync(scriptPath, "utf8")).driver === "accessibility";
  const lines: string[] = [`Repeat check for ${basename(scriptPath)}${toTheEye ? " (accessibility driver: the same to the eye is enough)" : ""}`, ""];
  let same = true;
  const check = (ok: boolean, what: string, needed = true) => {
    if (needed) same &&= ok;
    lines.push(`${ok ? "SAME" : needed ? "DIFFERENT" : "DIFFERENT (allowed)"}: ${what}`);
  };

  const pictures = (m: MadeVideo) => JSON.stringify([m.take.start, ...m.take.steps.map((s) => [s.hover, ...s.changes])]);
  check(pictures(a) === pictures(b), `the take's still pictures (${a.take.steps.length} steps)`, !toTheEye);
  if (pictures(a) !== pictures(b)) {
    // Which pictures differ, so the cause can be looked for (the pictures are in each run's take folder, by these names).
    const differ: string[] = [];
    if (a.take.start !== b.take.start) differ.push(`the start (${a.take.start} and ${b.take.start})`);
    a.take.steps.forEach((s, i) => {
      const t = b.take.steps[i];
      if (!t) return differ.push(`step ${i + 1} (only in the first run)`);
      if (s.hover !== t.hover) differ.push(`step ${i + 1}'s hover (${s.hover} and ${t.hover})`);
      s.changes.forEach((c, j) => {
        if (c !== t.changes[j]) differ.push(`step ${i + 1}, change ${j + 1} of ${s.changes.length} (${c} and ${t.changes[j]})`);
      });
      if (s.changes.length !== t.changes.length) differ.push(`step ${i + 1}: ${s.changes.length} and ${t.changes.length} changes`);
    });
    lines.push(...differ.slice(0, 40).map((d) => `  differs: ${d}`), ...(differ.length > 40 ? [`  and ${differ.length - 40} more`] : []));
  }
  // The timeline names each picture by its fingerprint. Where the pictures need only be the same to the eye, the timeline
  // must still put every picture, pointer move, click, callout and clip at the same frame, so it is compared with the
  // pictures' names set aside; the pictures themselves are judged by the comparison of the finished videos below.
  const timing = (m: MadeVideo) => JSON.stringify(m.timeline, (k, v) => (toTheEye && k === "picture" ? "(a picture)" : v));
  check(timing(a) === timing(b), `the timeline (${a.timeline.frames} and ${b.timeline.frames} frames, ${(a.timeline.durationMs / 1000).toFixed(1)} seconds)${toTheEye ? ", every picture at the same frame" : ""}`);
  check(a.frameDigest === b.frameDigest, `every frame given to the encoder (fingerprints ${a.frameDigest} and ${b.frameDigest})`, !toTheEye);
  check(a.soundDigest === b.soundDigest, `the sound given to the encoder (fingerprints ${a.soundDigest} and ${b.soundDigest})`);
  const compared = await runHelper(helperPath(ROOT), ["compare", "--a", a.video, "--b", b.video]);
  const c = compared.find((e) => e.event === "compared")!;
  check(c.same === true, `the finished videos, read back: ${c.message}`);

  lines.push("", same ? `PASS: running the script twice gave the same video${toTheEye ? " to the eye" : ""}.` : "FAIL: the two runs differ (see above).");
  const report = lines.join("\n") + "\n";
  writeFileSync(join(base, "repeat-report.txt"), report);
  log(`\n${report}`);
  log(`The two videos and this report are in ${base}`);
  return same;
}

if (isMain(import.meta.url)) {
  const script = process.argv[2];
  if (!script) {
    console.error("Say which script to check.");
    process.exit(2);
  }
  const at = process.argv.indexOf("--monitor");
  checkRepeat(resolve(script), console.log, at > 0 ? Number(process.argv[at + 1]) : undefined).then(
    (ok) => process.exit(ok ? 0 : 1),
    (e) => {
      console.error(`\nThe check could not finish: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    },
  );
}
