import { describe, expect, it } from "vitest";
import { LOOK_BACK_FRAMES, openMic, QUIET_HINT_MS, type MicStep } from "./openMic";

const F = 40;
const n = (ms: number) => Math.round(ms / F);
/** Feeds levels and collects the steps that are not "none", with the frame index they came on. */
function feed(m: ReturnType<typeof openMic>, levels: number[], deaf = false, from = 0, clip = false) {
  const out: { i: number; step: MicStep }[] = [];
  levels.forEach((db, j) => {
    const step = m.frame(db, deaf, clip);
    if (step.kind !== "none") out.push({ i: from + j, step });
  });
  return out;
}
const q = (ms: number) => Array.from({ length: n(ms) }, () => -70);
const t = (db: number, ms: number) => Array.from({ length: n(ms) }, () => db);

describe("openMic", () => {
  it("speech opens a turn that reaches back to its first words, and the turn closes after the hang-over", () => {
    const m = openMic();
    const steps = feed(m, [...q(1000), ...t(-20, 2000), ...q(2000)]);
    expect(steps.map((s) => s.step.kind)).toEqual(["open", "close"]);
    const open = steps[0].step as Extract<MicStep, { kind: "open" }>;
    // Opened on the second near frame (index 26); the turn starts 0.2 s before the first one (index 25).
    expect(steps[0].i).toBe(26);
    expect(open.back).toBe(7);
    expect(open.back).toBeLessThanOrEqual(LOOK_BACK_FRAMES);
  });

  it("own: a turn is the customer's once the level is anchored, and not when it continues a capped turn", () => {
    const m = openMic();
    const first = feed(m, [...q(500), ...t(-20, 3000), ...q(1500)]);
    expect(first[0].step).toMatchObject({ kind: "open", own: false });
    const later = feed(m, [...t(-20, 12000), ...q(1500)]).filter((s) => s.step.kind === "open");
    expect(later.map((s) => (s.step as { own: boolean }).own)).toEqual([true, false]);
  });

  it("the look-back never asks for more frames than the phone keeps", () => {
    const m = openMic();
    const steps = feed(m, [...q(500), ...t(-20, 3000), ...q(1500), ...t(-32, 800), ...t(-20, 3000), ...q(1500)]);
    for (const s of steps) if (s.step.kind === "open") expect(s.step.back).toBeLessThanOrEqual(LOOK_BACK_FRAMES);
  });

  it("frames heard while KIBO's voice plays neither open the gate nor set the customer's level", () => {
    const m = openMic();
    // The greeting clip and a reply, loud, straight into the microphone.
    expect(feed(m, [...q(500), ...t(-10, 4000), ...q(500)], true)).toEqual([]);
    expect(m.level()).toBeNull();
    // Then the customer at -20 sets it, and the -10 voice is not their level.
    feed(m, [...q(500), ...t(-20, 3000), ...q(1500)]);
    expect(m.level()).toBeCloseTo(-20, 0);
  });

  it("KIBO starting to speak ends an open turn; the gate stays shut while it plays", () => {
    const m = openMic();
    const before = feed(m, [...q(500), ...t(-20, 1000)]);
    expect(before.map((s) => s.step.kind)).toEqual(["open"]);
    expect(m.frame(-20, true).kind).toBe("close");
    expect(feed(m, t(-20, 2000), true)).toEqual([]);
  });

  it("answered(): the AI began a reply, so the turn is over without a close step (the hold already ended)", () => {
    const m = openMic();
    feed(m, [...q(500), ...t(-20, 1000)]);
    m.answered();
    expect(m.frame(-70, false).kind).toBe("none");
    // New speech opens a new turn.
    expect(feed(m, t(-20, 200)).map((s) => s.step.kind)).toEqual(["open"]);
  });

  it("a finger hold takes over: the gate stops, and the held speech becomes the customer's level", () => {
    const m = openMic();
    feed(m, [...q(500), ...t(-20, 3000), ...q(1500)]);
    // A quiet customer 12 dB under: the gate keeps them out.
    expect(feed(m, t(-32, 1500)).filter((s) => s.step.kind === "open")).toEqual([]);
    m.press();
    expect(feed(m, t(-32, 2000))).toEqual([]);
    m.release();
    expect(m.level()).toBeCloseTo(-32, 0);
    expect(feed(m, [...q(1500), ...t(-32, 1000)]).map((s) => s.step.kind)).toEqual(["open"]);
  });

  it("a press during an open turn closes it with no step: the finger's release ends that hold", () => {
    const m = openMic();
    feed(m, [...q(500), ...t(-20, 1000)]);
    m.press();
    expect(m.frame(-20, false).kind).toBe("none");
    m.release();
  });

  it("about 3 s of speech under the bar and nothing over it: one hint to hold the button", () => {
    const m = openMic();
    feed(m, [...q(500), ...t(-20, 3000), ...q(1500)]);
    const steps = feed(m, t(-32, QUIET_HINT_MS + 3000));
    expect(steps.map((s) => s.step.kind)).toEqual(["hint"]);
    // Counted from the first quiet word: 3 s of it.
    expect(steps[0].i).toBe(n(QUIET_HINT_MS) - 1);
  });

  it("the hint waits for 3 s of quiet speech in total, and a turn the gate opens starts the count again", () => {
    const m = openMic();
    feed(m, [...q(500), ...t(-20, 3000), ...q(1500)]);
    expect(feed(m, [...t(-32, 2000), ...q(1500)])).toEqual([]);
    expect(feed(m, [...t(-20, 1000), ...q(1500)]).map((s) => s.step.kind)).toEqual(["open", "close"]);
    expect(feed(m, t(-32, 2000))).toEqual([]);
  });

  it("after a loud passer-by lifts the level, the customer's speech under it brings the hint to hold", () => {
    const m = openMic();
    feed(m, [...q(400), ...t(-26, 3000), ...q(2000), ...t(-18, 3000), ...q(2000)]);
    expect(m.level()).toBe(-18);
    const steps = feed(m, t(-26, QUIET_HINT_MS + 1000));
    expect(steps.map((s) => s.step.kind)).toEqual(["hint"]);
  });

  it("epoch: the gate's anchor changes (a lift or a hold), for what counts as the customer's own", () => {
    const m = openMic();
    feed(m, [...q(400), ...t(-36, 2000), ...q(2000)]);
    const before = m.epoch();
    feed(m, [...t(-26, 3000), ...q(2000)]);
    expect(m.epoch()).toBe(before + 1);
  });
});

// The greeting clip's window (kibo-fd 11-27): what the microphone hears while the phone's clip plays is the room, since
// the customer is listening; it stays deaf, and until a turn anchors the bar sits over that room (loudGate.ts).
describe("openMic: the greeting clip's window", () => {
  const words = (db: number, ms: number) => Array.from({ length: n(ms) }, (_, i) => (i % 25 < 23 ? db : -70));

  it("frames heard while the clip plays, and in the deaf tail after it, set the room's level: a neighbour there stays out", () => {
    const m = openMic();
    expect(feed(m, words(-36, 1900), true, 0, true)).toEqual([]);
    expect(feed(m, words(-36, 320), true)).toEqual([]);
    expect(feed(m, words(-36, 3700)).filter((s) => s.step.kind === "open")).toEqual([]);
    expect(feed(m, [...words(-26, 3000), ...q(1500)]).map((s) => s.step.kind)).toEqual(["open", "close"]);
  });

  it("a reply's deaf frames after the gate has heard are not the clip's: a neighbour talking through a reply is not the room", () => {
    const m = openMic();
    feed(m, q(1000));
    feed(m, words(-36, 3000), true);
    expect(feed(m, words(-36, 2000)).map((s) => s.step.kind)).toEqual(["open"]);
  });

  // The mechanism at flat levels. On the rebuilt rehearsal mixes at 0 dB (kibo-fd 11-27) real speech mostly opened the
  // gate in fragments instead, and the hint came in 1 of 12 sessions (loudGate.test.ts, "a neighbour as loud").
  it("the under-bar hint still fires: while the clip's bar keeps a voice out, 3 s of it brings one hint to hold", () => {
    const m = openMic();
    feed(m, words(-26, 1900), true, 0, true);
    const steps = feed(m, words(-26, QUIET_HINT_MS + 3000));
    expect(steps.map((s) => s.step.kind)).toEqual(["hint"]);
  });

  it("fails safe: a loud echo of the clip itself would keep the customer out, and the hint follows", () => {
    // Headless runs have no speaker-to-microphone path; on a phone the clip's residue after echo cancellation is unmeasured.
    const m = openMic();
    feed(m, words(-16, 1900), true, 0, true);
    const steps = feed(m, words(-26, QUIET_HINT_MS + 1000));
    expect(steps.map((s) => s.step.kind)).toEqual(["hint"]);
  });
});
