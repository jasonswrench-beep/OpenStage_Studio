// The other windows a script step may name (`window`, format version 4), by program. A step in another window is worked through
// Windows' accessibility interface, so without this list a script could name any window on the desktop (a console, a browser) and
// have Studio click and type in it. A program not listed here has no steps in other windows. Kept apart from
// src/pipeline/programs.ts so the script check (also run in Studio's window) can read it. The helper checks again that the window
// belongs to a program Studio started (studio-helper/src/uia.rs, pick_window).

export const OTHER_WINDOWS: Readonly<Record<string, readonly string[]>> = {
  // OpenStage Capture: the made-up program it captures (Tea Timer and its Settings window), its own Cancel and Stop windows, and the
  // window for choosing a part of the screen.
  // OpenStage Capture Express: the made-up program it captures.
  "openstage-capture-express": ["Tea Timer"],
  "openstage-capture": ["Tea Timer", "Tea Timer Settings", "OpenExplainer is capturing", "OpenExplainer is capturing clicks", "Select the part of the screen to capture"],
};

/** The windows a script for `programId` may name in a step's `window`. */
export function otherWindows(programId: string | undefined): readonly string[] {
  return (programId && Object.hasOwn(OTHER_WINDOWS, programId) ? OTHER_WINDOWS[programId] : undefined) ?? [];
}
