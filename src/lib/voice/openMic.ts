import { loudGate } from "./loudGate";

// VOICE_INPUT=open (ADR-014): the loudness gate (loudGate.ts) stands in for the finger. useLiveVoice gives it every
// microphone frame's level and turns its steps into what a hold does: "open" is a press, whose words reach back
// `back` frames to where the person began (the phone keeps the last LOOK_BACK_FRAMES frames); "close" is a release,
// which tells Live the audio ended. Pure, so the rules below are tested without a browser.
//
// - While the phone's voice plays, a reply is under way, or just after (`deaf`), the gate hears nothing: the greeting
//   clip and KIBO's replies come out of the speaker into the microphone, and must neither open a turn nor become the
//   customer's level. This is the existing half-duplex rule, held for the whole reply. Only the greeting clip's frames
//   (`clip`, and the deaf frames straight after it) reach the gate, as the room: the customer is listening then, so
//   until a turn anchors the bar sits over any talk heard there (loudGate.ts hearClip).
// - A finger always wins: a press stops the gate, and the held speech becomes the customer's level, so a quiet
//   customer, or one whose first turn was a neighbour's, is heard from then on.
// - About 3 s of speech under the bar with no turn opened: one hint to hold the button (also after a louder passer-by
//   lifted the level over the customer, loudGate.ts).
// - `epoch()`: how many times the level changed hands. useLiveVoice tells heard.ts the epoch each turn ended in, and a
//   turn that ended before the latest change does not count as the customer's.

/** How many frames the phone keeps for the look-back (1.2 s): the gate reaches back at most about 0.8 s. */
export const LOOK_BACK_FRAMES = 30;
/** Speech kept out for this long, counted while no turn opens: the screen suggests holding the button. */
export const QUIET_HINT_MS = 3000;
const FRAME_MS = 40;

/** `own` on an opening: the gate took it as the customer's speech, at their anchored level and not a turn running on
 *  out of the 10 s cap (heard.ts; the server's confirm guard). */
export type MicStep = { kind: "none" } | { kind: "open"; back: number; own: boolean } | { kind: "close" } | { kind: "hint" };
const NONE: MicStep = { kind: "none" };

export function openMic() {
  const g = loudGate();
  /** Frames the gate has heard. */
  let heard = 0;
  let held = false;
  let heldLevels: number[] = [];
  let underMs = 0;
  let hinted = false;
  /** The greeting clip plays, or the deaf frames run on straight after it (its mute tail). */
  let inClip = false;

  return {
    /** One microphone frame's level. `deaf`: the phone's voice plays or a reply is under way. `clip`: that voice is the
     *  greeting clip. */
    frame(db: number, deaf: boolean, clip = false): MicStep {
      if (held) {
        if (!deaf) heldLevels.push(db);
        return NONE;
      }
      if (deaf) {
        inClip ||= clip;
        if (inClip) g.hearClip(db);
        if (!g.isOpen) return NONE;
        g.interrupt();
        return { kind: "close" };
      }
      inClip = false;
      const was = g.isOpen;
      const open = g.push(db);
      heard++;
      if (open && !was) {
        underMs = 0;
        hinted = false;
        const segs = g.segments();
        const start = segs[segs.length - 1][0];
        const back = Math.min(LOOK_BACK_FRAMES, Math.round((heard * FRAME_MS - start) / FRAME_MS));
        return { kind: "open", back, own: g.anchored && !g.fromCap };
      }
      if (was && !open) return { kind: "close" };
      if (g.under) underMs += FRAME_MS;
      if (!hinted && underMs >= QUIET_HINT_MS) {
        hinted = true;
        return { kind: "hint" };
      }
      return NONE;
    },
    /** The AI began a reply: the turn is over (the hold machinery has already ended it). */
    answered(): void {
      g.interrupt();
    },
    /** The finger went down: the gate stops until it comes up. */
    press(): void {
      g.interrupt();
      held = true;
      heldLevels = [];
      underMs = 0;
      hinted = false;
    },
    /** The finger came up: what it held is the customer's level from now on. */
    release(): void {
      if (!held) return;
      held = false;
      g.anchorTo(heldLevels);
      heldLevels = [];
    },
    level: () => g.level(),
    epoch: () => g.epoch,
  };
}
