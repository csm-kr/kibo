import { describe, expect, it } from "vitest";
import { frameDb } from "./loudGate";
import { LOOK_BACK_FRAMES, openMic, QUIET_HINT_MS, type MicStep } from "./openMic";
import { playRef } from "./playRef";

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

/** A customer anchored at -20 dBFS by their first turn. */
function anchored() {
  const m = openMic();
  feed(m, [...q(500), ...t(-20, 3000), ...q(1500)]);
  expect(m.level()).toBeCloseTo(-20, 0);
  return m;
}

// The signal path, sample by sample: KIBO's voice (syllables of noise at -22 dBFS, 180 ms on and 70 ms off) is
// scheduled in a playRef; the microphone hears it 120 ms later scaled by the coupling, plus room noise, plus whoever
// talks. Frames are 40 ms at 24 kHz, as the gate's.
const RATE = 24_000;
const FS = (RATE * F) / 1000;
function rng(seed: number) {
  let x = seed;
  return () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
}
function kiboVoice(ms: number, seed = 1) {
  const r = rng(seed);
  const a = Math.SQRT2 * 10 ** (-22 / 20) * Math.sqrt(3) / Math.SQRT2;
  return Float32Array.from({ length: (RATE * ms) / 1000 }, (_, i) => ((i / RATE) * 1000 % 250 < 180 ? a * r() : 0));
}
/** White noise at `db` dBFS RMS, `ms` long. */
function noise(db: number, ms: number, seed: number) {
  const r = rng(seed);
  const a = 10 ** (db / 20) * Math.sqrt(3);
  return Float32Array.from({ length: (RATE * ms) / 1000 }, () => a * r());
}
/**
 * KIBO plays `voice` from context time 0; the microphone hears it `delayMs` later at `couplingDb`, room noise at -60,
 * and `talker` (if any) from `talkFromMs`. Returns the steps with their frame index and the frame's end time.
 */
function playback(
  m: ReturnType<typeof openMic>,
  voice: Float32Array,
  couplingDb: number,
  opts: { delayMs?: number; talker?: Float32Array; talkFromMs?: number; barge?: boolean } = {},
) {
  const ref = playRef();
  ref.add(0, voice, RATE);
  const delay = ((opts.delayMs ?? 120) * RATE) / 1000;
  const gain = 10 ** (couplingDb / 20);
  const room = noise(-60, (voice.length / RATE) * 1000, 7);
  const talkFrom = ((opts.talkFromMs ?? 0) * RATE) / 1000;
  const out: { i: number; step: MicStep; ms: number }[] = [];
  for (let i = 0; (i + 1) * FS <= voice.length; i++) {
    const x = new Float32Array(FS);
    for (let j = 0; j < FS; j++) {
      const n = i * FS + j;
      const echo = n - delay >= 0 ? voice[n - delay] * gain : 0;
      const talk = opts.talker && n >= talkFrom && n - talkFrom < opts.talker.length ? opts.talker[n - talkFrom] : 0;
      x[j] = echo + room[n] + talk;
    }
    const tEnd = ((i + 1) * F) / 1000;
    const step = m.frame(frameDb(x), true, false, opts.barge ?? true, ref.at(tEnd));
    if (step.kind !== "none") out.push({ i, step, ms: (i + 1) * F });
    // A cut-in stops KIBO (the hook): the frames after it are no longer deaf.
    if (step.kind === "barge") break;
  }
  return out;
}

describe("openMic barge-in against what KIBO plays (I-474)", () => {
  it("KIBO's own echo alone never cuts in, at any coupling from good to poor echo cancellation", () => {
    for (const delayMs of [40, 120, 240])
      for (const coupling of [-40, -30, -20, -10, -3, 0])
        for (const seed of [1, 2, 3]) {
          const m = anchored();
          expect(playback(m, kiboVoice(8000, coupling + 100 * seed), coupling, { delayMs }), `coupling ${coupling} dB, ${delayMs} ms, voice ${seed}`).toEqual([]);
        }
  });

  it("the customer 10 dB over the echo cuts in within 0.5 s, and the turn reaches back to their first words", () => {
    const m = anchored();
    const epoch = m.epoch();
    // Echo at -22 - 20 = -42 dBFS; the customer at -20 (their anchored level) from 2.0 s.
    const steps = playback(m, kiboVoice(4000), -20, { talker: noise(-20, 2000, 3), talkFromMs: 2000 });
    expect(steps.map((s) => s.step.kind)).toEqual(["barge"]);
    const b = steps[0].step as Extract<MicStep, { kind: "barge" }>;
    expect(steps[0].ms - 2000).toBeLessThanOrEqual(500);
    // The turn starts at the customer's first frame, 0.2 s pre-roll before it.
    expect(steps[0].ms - b.back * F).toBeGreaterThanOrEqual(2000 - 200 - F);
    expect(steps[0].ms - b.back * F).toBeLessThanOrEqual(2000);
    expect(b.own).toBe(true);
    // Nothing heard during playback moved the customer's level or the epoch.
    expect(m.epoch()).toBe(epoch);
    expect(m.level()).toBeCloseTo(-20, 0);
  });

  it("the customer exactly 10 dB over KIBO's echo cuts in too", () => {
    for (const [coupling, customer] of [
      [-8, -20],
      [-18, -30],
    ]) {
      const m = openMic();
      feed(m, [...q(500), ...t(customer, 3000), ...q(1500)]);
      // Echo at -22 + coupling = customer - 10.
      const steps = playback(m, kiboVoice(4000), coupling, { talker: noise(customer, 2000, 3), talkFromMs: 2000 });
      expect(steps.map((s) => s.step.kind), `echo ${-22 + coupling}, customer ${customer}`).toEqual(["barge"]);
      expect(steps[0].ms - 2000).toBeLessThanOrEqual(500);
    }
  });

  it("after the cut the turn is open: it runs on while the customer talks and closes 1 s after they stop", () => {
    const m = anchored();
    const steps = playback(m, kiboVoice(2500), -20, { talker: noise(-20, 2000, 3), talkFromMs: 2000 });
    expect(steps.map((s) => s.step.kind)).toEqual(["barge"]);
    // The hook stopped KIBO: the frames after the cut are no longer deaf.
    const after = feed(m, [...t(-20, 1500), ...q(1500)]);
    expect(after.map((s) => s.step.kind)).toEqual(["close"]);
  });

  it("a neighbour 10 dB under the customer's level talking during KIBO's reply does not cut in", () => {
    const m = anchored();
    expect(playback(m, kiboVoice(4000), -30, { talker: noise(-30, 3000, 5), talkFromMs: 1000 })).toEqual([]);
  });

  it("a short sound over KIBO (a cough, 0.25 s) does not cut in", () => {
    const m = anchored();
    expect(playback(m, kiboVoice(4000), -20, { talker: noise(-18, 250, 9), talkFromMs: 2000 })).toEqual([]);
  });

  it("a phone that leaves KIBO's voice as loud as the customer cannot cut in: the bar is over them (today's behaviour)", () => {
    const m = anchored();
    // Echo at -22 + 2 = -20 dBFS, the customer's own level; the customer talks at -20 too.
    expect(playback(m, kiboVoice(4000), 2, { talker: noise(-20, 2000, 3), talkFromMs: 2000 })).toEqual([]);
    // Even louder echo, and the customer 3 dB over it.
    expect(playback(anchored(), kiboVoice(4000), 6, { talker: noise(-17, 2000, 3), talkFromMs: 2000 })).toEqual([]);
  });

  it("not before a first turn has anchored the customer's level, and not where the hook does not allow it", () => {
    const m = openMic();
    expect(playback(m, kiboVoice(4000), -20, { talker: noise(-20, 2000, 3), talkFromMs: 2000 })).toEqual([]);
    const a = anchored();
    expect(playback(a, kiboVoice(4000), -20, { talker: noise(-20, 2000, 3), talkFromMs: 2000, barge: false })).toEqual([]);
  });

  it("never during the greeting clip", () => {
    const m = anchored();
    const ref = playRef();
    ref.add(0, kiboVoice(3000), RATE);
    const kinds = t(-15, 3000).map((db, i) => m.frame(db, true, true, true, ref.at(((i + 1) * F) / 1000)).kind);
    expect(kinds.every((k) => k === "none")).toBe(true);
  });

  it("the coupling is learnt across replies: a second reply with the same phone cuts in as the first", () => {
    const m = anchored();
    expect(playback(m, kiboVoice(3000), -20)).toEqual([]);
    feed(m, q(1000));
    expect(playback(m, kiboVoice(4000, 4), -20, { talker: noise(-20, 2000, 3), talkFromMs: 1000 }).map((s) => s.step.kind)).toEqual(["barge"]);
  });
});
