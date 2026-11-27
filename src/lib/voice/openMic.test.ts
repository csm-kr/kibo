import { describe, expect, it } from "vitest";
import { frameDb } from "./loudGate";
import { LOOK_BACK_FRAMES, openMic, OWN_REFERENCE, OWN_SHARE, QUIET_HINT_MS, type MicStep, type OwnRules } from "./openMic";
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

  it("own: decided at the close; the first turn (no level yet when it opened) and one that continues a capped turn are not the customer's", () => {
    const m = openMic();
    const first = feed(m, [...q(500), ...t(-20, 3000), ...q(1500)]);
    expect(first.map((s) => s.step)).toMatchObject([{ kind: "open" }, { kind: "close", own: false }]);
    const later = feed(m, [...t(-20, 12000), ...q(1500)]).filter((s) => s.step.kind === "close");
    expect(later.map((s) => (s.step as Extract<MicStep, { kind: "close" }>).own)).toEqual([true, false]);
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
    // A real hold: the gate waits for the reply (below).
    m.answered();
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
function anchored(rules?: OwnRules) {
  const m = openMic(rules);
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
 * and `talker` (if any) from `talkFromMs`. A cut-in stops KIBO (the hook): the frames after it are no longer deaf, the
 * echo of what had played still arrives for `delayMs`, and they are heard for `afterMs`. Returns the steps with their
 * frame index and the frame's end time.
 */
function playback(
  m: ReturnType<typeof openMic>,
  voice: Float32Array,
  couplingDb: number,
  opts: { delayMs?: number; talker?: Float32Array; talkFromMs?: number; barge?: boolean; afterMs?: number } = {},
) {
  const ref = playRef();
  ref.add(0, voice, RATE);
  const delay = ((opts.delayMs ?? 120) * RATE) / 1000;
  const gain = 10 ** (couplingDb / 20);
  const after = ((opts.afterMs ?? 1500) * RATE) / 1000;
  const room = noise(-60, ((voice.length + after) / RATE) * 1000, 7);
  const talkFrom = ((opts.talkFromMs ?? 0) * RATE) / 1000;
  const out: { i: number; step: MicStep; ms: number }[] = [];
  let cut = Infinity;
  for (let i = 0; ; i++) {
    if (cut === Infinity ? (i + 1) * FS > voice.length : i * FS >= cut + after) break;
    const x = new Float32Array(FS);
    for (let j = 0; j < FS; j++) {
      const n = i * FS + j;
      const src = n - delay;
      const echo = src >= 0 && src < voice.length && src < cut ? voice[src] * gain : 0;
      const talk = opts.talker && n >= talkFrom && n - talkFrom < opts.talker.length ? opts.talker[n - talkFrom] : 0;
      x[j] = echo + room[n] + talk;
    }
    const tEnd = ((i + 1) * F) / 1000;
    const deaf = cut === Infinity;
    const step = m.frame(frameDb(x), deaf, false, deaf && (opts.barge ?? true), deaf ? ref.at(tEnd) : null);
    if (step.kind !== "none") out.push({ i, step, ms: (i + 1) * F });
    if (step.kind === "barge") cut = (i + 1) * FS;
  }
  return out;
}
/** Syllables of noise at `db` dBFS (180 ms on, 70 ms off), as a voice: `ms` long. */
function speech(db: number, ms: number, seed: number) {
  const r = rng(seed);
  const a = 10 ** (db / 20) * Math.sqrt(3);
  return Float32Array.from({ length: Math.round((RATE * ms) / 1000) }, (_, i) => ((i / RATE) * 1000 % 250 < 180 ? a * r() : 0));
}
/** "sent": cut in and went up at once; "held": cut in, held for the check; then "heard" or "dropped". */
const kinds = (steps: { step: MicStep }[]) =>
  steps.map(({ step }) =>
    step.kind === "barge" ? (step.hold ? "held" : "sent") : step.kind === "bargeHeard" ? "heard" : step.kind === "bargeDropped" ? `dropped:${step.echo ? "echo" : "replay"}` : step.kind,
  );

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
    expect(kinds(steps)).toEqual(["sent"]);
    const b = steps[0].step as Extract<MicStep, { kind: "barge" }>;
    expect(steps[0].ms - 2000).toBeLessThanOrEqual(500);
    // Over an echo at the learnt coupling the cut goes up at once, not held.
    expect(b.hold).toBe(false);
    // The turn starts at the customer's first frame, 0.2 s pre-roll before it.
    expect(steps[0].ms - b.back * F).toBeGreaterThanOrEqual(2000 - 200 - F);
    expect(steps[0].ms - b.back * F).toBeLessThanOrEqual(2000);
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
      expect(kinds(steps), `echo ${-22 + coupling}, customer ${customer}`).toEqual(["sent"]);
      expect(steps[0].ms - 2000).toBeLessThanOrEqual(500);
    }
  });

  it("after the cut the turn is open: it runs on while the customer talks and closes 1 s after they stop", () => {
    const m = anchored();
    const steps = playback(m, kiboVoice(2500), -20, { talker: noise(-20, 2000, 3), talkFromMs: 2000 });
    expect(kinds(steps)).toEqual(["sent"]);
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
    expect(kinds(playback(m, kiboVoice(4000, 4), -20, { talker: noise(-20, 2000, 3), talkFromMs: 1000 }))).toEqual(["sent"]);
  });
});

// The cut's own evidence (kibo-fd's offline evaluation of cd8ca90): once KIBO stops, its echo dies within the speaker
// path's delay, and a person goes on talking. A cut whose sound ended with KIBO is checked before anything goes up.
/** Words of `onMs` at `db`, `gapMs` apart: a short gappy line ("That's all. I'll pay.") that never holds 8 of 15 frames. */
function words(db: number, count: number, onMs: number, gapMs: number, seed: number) {
  const word = noise(db, onMs, seed);
  const gap = new Float32Array(Math.round((RATE * gapMs) / 1000));
  const out = new Float32Array(count * word.length + (count - 1) * gap.length);
  for (let k = 0; k < count; k++) out.set(word, k * (word.length + gap.length));
  return out;
}

describe("openMic: a line lost under KIBO's voice (I-485)", () => {
  it("a short gappy line at the customer's level over KIBO, too short to cut in, is reported lost within 1 s of its end", () => {
    const m = anchored();
    // Four words of 240 ms, 400 ms apart, from 1.5 s: the line ends at 1.5 + 4 * 0.24 + 3 * 0.4 = 3.66 s.
    const steps = playback(m, kiboVoice(6000), -20, { talker: words(-20, 4, 240, 400, 4), talkFromMs: 1500 });
    expect(kinds(steps)).toEqual(["lost"]);
    expect(steps[0].ms - 3660).toBeGreaterThan(0);
    expect(steps[0].ms - 3660).toBeLessThanOrEqual(1000);
  });

  it("with barge-in off (half-duplex) the same line is lost too: the phone was deaf while KIBO spoke", () => {
    const m = anchored();
    const steps = playback(m, kiboVoice(6000), -20, { talker: words(-20, 4, 240, 400, 4), talkFromMs: 1500, barge: false });
    expect(kinds(steps)).toEqual(["lost"]);
  });

  it("a line that cuts in is not lost; a cough, a neighbour 10 dB under and KIBO's own echo are never reported", () => {
    expect(kinds(playback(anchored(), kiboVoice(4000), -20, { talker: noise(-20, 2000, 3), talkFromMs: 2000 }))).toEqual(["sent"]);
    expect(playback(anchored(), kiboVoice(4000), -20, { talker: noise(-18, 250, 9), talkFromMs: 2000 })).toEqual([]);
    expect(playback(anchored(), kiboVoice(4000), -30, { talker: words(-30, 4, 240, 400, 5), talkFromMs: 1000 })).toEqual([]);
    for (const coupling of [-20, -3, 0]) expect(playback(anchored(), kiboVoice(6000, 11), coupling), `echo at ${coupling} dB`).toEqual([]);
  });

  it("not once barge-in has turned itself off: echo that fooled it would look like a lost line", () => {
    // Covered by "two cuts found to be echo ... turn barge-in off": after it, risen echo and a customer report nothing.
    const m = anchored();
    for (let k = 0; k < 4; k++) {
      playback(m, kiboVoice(4000, 10 + k), -14);
      feed(m, q(1000));
    }
    playback(m, kiboVoice(4000, 30), -3);
    feed(m, q(1000));
    playback(m, kiboVoice(4000, 32), 6);
    feed(m, q(1000));
    expect(m.bargeLog().off).toBe(true);
    expect(playback(m, kiboVoice(4000, 33), 14)).toEqual([]);
  });

  it("KIBO's echo after it jumps (before the coupling is relearnt) is not a lost line, barge-in on or off (kibo-fd 11-27)", () => {
    for (const barge of [true, false])
      for (const [from, to] of [[-16, -6], [-14, -4], [-20, -10]]) {
        const m = anchored();
        for (let k = 0; k < 4; k++) {
          playback(m, kiboVoice(4000, 10 + k), from, { barge });
          feed(m, q(1000));
        }
        const lost: string[] = [];
        for (let k = 0; k < 3; k++) {
          lost.push(...kinds(playback(m, kiboVoice(5000, 40 + k), to, { barge })).filter((x) => x === "lost"));
          feed(m, q(1000));
        }
        expect(lost, `barge ${barge}, ${from} to ${to} dB`).toEqual([]);
      }
  });

  it("a line said as KIBO begins gets no note: too few of KIBO's frames before it to tell it from risen echo (kibo-59 11-27, a known cost)", () => {
    const m = anchored();
    for (let k = 0; k < 4; k++) {
      playback(m, kiboVoice(4000, 10 + k), -20, { barge: false });
      feed(m, q(1000));
    }
    expect(kinds(playback(m, kiboVoice(6000, 22), -20, { talker: words(-20, 4, 240, 400, 4), talkFromMs: 100, barge: false }))).toEqual([]);
    feed(m, q(1000));
    // A second into the reply it does.
    expect(kinds(playback(m, kiboVoice(6000, 23), -20, { talker: words(-20, 4, 240, 400, 4), talkFromMs: 1000, barge: false }))).toEqual(["lost"]);
  });

  it("a line over KIBO after the coupling is learnt is still reported lost, barge-in on or off", () => {
    for (const barge of [true, false]) {
      const m = anchored();
      for (let k = 0; k < 4; k++) {
        playback(m, kiboVoice(4000, 10 + k), -20, { barge });
        feed(m, q(1000));
      }
      expect(kinds(playback(m, kiboVoice(6000, 20), -20, { talker: words(-20, 4, 240, 400, 4), talkFromMs: 1500, barge })), `barge ${barge}`).toEqual(["lost"]);
    }
  });

  it("two lines lost in one reply are reported once (the note says the same; a cap on any echo that slips through), and again in the next reply", () => {
    const m = anchored();
    const line = words(-20, 3, 240, 400, 6);
    const two = new Float32Array(line.length * 2 + RATE * 2);
    two.set(line, 0);
    two.set(line, line.length + RATE * 2);
    expect(kinds(playback(m, kiboVoice(8000), -20, { talker: two, talkFromMs: 1000 }))).toEqual(["lost"]);
    feed(m, q(1000));
    expect(kinds(playback(m, kiboVoice(8000, 21), -20, { talker: two, talkFromMs: 1000 }))).toEqual(["lost"]);
  });
});

describe("openMic barge-in: the check after the cut (I-474)", () => {
  it("echo that rises after the coupling was learnt cuts in once: the cut is found to be echo, and no later reply is cut", () => {
    const m = anchored();
    const epoch = m.epoch();
    // A full history at -14 dB coupling.
    for (let k = 0; k < 4; k++) {
      expect(playback(m, kiboVoice(4000, 10 + k), -14)).toEqual([]);
      feed(m, q(1000));
    }
    // The echo rises 11 dB (-25 dBFS, within 6 dB of the customer's -20): every reply was cut, 108 of 108 offline.
    const runs: string[][] = [];
    for (let k = 0; k < 6; k++) {
      runs.push(kinds(playback(m, kiboVoice(4000, 20 + k), -3)));
      feed(m, q(1000));
    }
    expect(runs[0]).toEqual(["held", "dropped:echo"]);
    expect(runs.slice(1)).toEqual(Array.from({ length: 5 }, () => []));
    // The echo was never the customer: their level and the epoch did not move.
    expect(m.level()).toBeCloseTo(-20, 0);
    expect(m.epoch()).toBe(epoch);
    expect(m.bargeLog()).toEqual({ heard: 0, echo: 1, off: false });
  });

  it("echo that rises on KIBO's second sentence, after a pause in its voice, is still found to be echo (kibo-fd's judge of the timing rule)", () => {
    const m = anchored();
    for (let k = 0; k < 4; k++) {
      playback(m, kiboVoice(4000, 10 + k), -14);
      feed(m, q(1000));
    }
    // A short first sentence at the old coupling, a pause (nothing plays, so a new playback stretch), then the risen echo.
    expect(playback(m, kiboVoice(400, 60), -14)).toEqual([]);
    feed(m, q(400));
    expect(kinds(playback(m, kiboVoice(4000, 61), -3))).toEqual(["held", "dropped:echo"]);
    feed(m, q(1000));
    for (let k = 0; k < 3; k++) {
      expect(playback(m, kiboVoice(4000, 62 + k), -3)).toEqual([]);
      feed(m, q(1000));
    }
  });

  it("a customer far over a risen echo is held, and kept as they talk on", () => {
    const m = anchored();
    for (let k = 0; k < 4; k++) {
      playback(m, kiboVoice(4000, 10 + k), -14);
      feed(m, q(1000));
    }
    // The echo rises 8 dB, to -28: under the customer's bar (-26), so it cannot cut in alone, but the whole stretch sits
    // high. The customer at their level from 2 s.
    const steps = playback(m, kiboVoice(4000, 70), -6, { talker: speech(-20, 2500, 16), talkFromMs: 2000 });
    expect(kinds(steps).slice(0, 2)).toEqual(["held", "heard"]);
  });

  it("two cuts found to be echo in one voice session turn barge-in off for the rest of it", () => {
    const m = anchored();
    for (let k = 0; k < 4; k++) {
      playback(m, kiboVoice(4000, 10 + k), -14);
      feed(m, q(1000));
    }
    expect(kinds(playback(m, kiboVoice(4000, 30), -3))).toEqual(["held", "dropped:echo"]);
    feed(m, q(1000));
    playback(m, kiboVoice(4000, 31), -3);
    feed(m, q(1000));
    // It rises again, past the relearnt bar.
    expect(kinds(playback(m, kiboVoice(4000, 32), 6))).toEqual(["held", "dropped:echo"]);
    feed(m, q(1000));
    expect(m.bargeLog()).toEqual({ heard: 0, echo: 2, off: true });
    // Off: neither louder echo nor the customer far over it cuts in (today's half-duplex).
    expect(playback(m, kiboVoice(4000, 33), 14)).toEqual([]);
    feed(m, q(1000));
    expect(playback(m, kiboVoice(4000, 34), -20, { talker: noise(-12, 2000, 3), talkFromMs: 1000 })).toEqual([]);
  });

  it("a short sound at the customer's level over a normal echo cuts KIBO off and goes up, as a press would; it never counts against barge-in", () => {
    const m = anchored();
    playback(m, kiboVoice(3000), -20);
    feed(m, q(1000));
    for (let k = 0; k < 4; k++) {
      expect(kinds(playback(m, kiboVoice(4000, 40 + k), -20, { talker: noise(-18, 400, 9 + k), talkFromMs: 2000 }))).toEqual(["sent", "close"]);
      feed(m, q(1000));
    }
    expect(m.bargeLog()).toEqual({ heard: 4, echo: 0, off: false });
  });

  it("the opposite error: a customer line over a normal echo goes up whole wherever it ends, even at the cut", () => {
    const rows: string[] = [];
    for (let ms = 400; ms <= 1600; ms += 40) {
      const m = anchored();
      playback(m, kiboVoice(3000), -20);
      feed(m, q(1000));
      const steps = playback(m, kiboVoice(4000, 6), -20, { talker: speech(-20, ms, 11), talkFromMs: 1500 });
      const k = kinds(steps);
      if (k.length === 0) continue;
      const lineEnd = 1500 + ms;
      rows.push(`${ms}:${lineEnd - steps[0].ms}:${k[0]}`);
      expect(k[0], `line ${ms} ms, ends ${lineEnd - steps[0].ms} ms after the cut`).toBe("sent");
    }
    expect(rows.length).toBeGreaterThan(20);
  });

  it("a neighbour 10 dB under the customer talking through the risen echo does not make it a person", () => {
    const m = anchored();
    for (let k = 0; k < 4; k++) {
      playback(m, kiboVoice(4000, 10 + k), -14);
      feed(m, q(1000));
    }
    const steps = playback(m, kiboVoice(4000, 50), -3, { talker: speech(-30, 5000, 13), talkFromMs: 0 });
    expect(kinds(steps)).toEqual(["held", "dropped:echo"]);
  });

  it("a pause in the customer's line right after the cut (between two sentences) keeps the turn whole: no drop, no second turn on the rest (kibo-fd)", () => {
    for (const pauseAt of [0, 120, 240, 360]) {
      const m = anchored();
      playback(m, kiboVoice(3000), -20);
      feed(m, q(1000));
      // Speech from 1.5 s; KIBO is cut about 0.35 s in. Then a pause of 0.5 s, starting pauseAt ms after the cut.
      const cutGuess = 1500 + 340;
      const first = speech(-20, cutGuess - 1500 + pauseAt, 14);
      const line = new Float32Array(first.length + RATE / 2 + RATE * 1.5);
      line.set(first, 0);
      line.set(speech(-20, 1500, 15), first.length + RATE / 2);
      const steps = playback(m, kiboVoice(4000, 9), -20, { talker: line, talkFromMs: 1500, afterMs: 2500 });
      expect(kinds(steps), `pause ${pauseAt} ms after the cut`).toEqual(["sent"]);
    }
  });

  it("a customer who starts with KIBO looks like a risen echo (the whole stretch is loud): held, and kept as they talk on", () => {
    const m = anchored();
    playback(m, kiboVoice(3000), -20);
    feed(m, q(1000));
    expect(kinds(playback(m, kiboVoice(4000, 7), -20, { talker: speech(-20, 2500, 12), talkFromMs: 0 }))).toEqual(["held", "heard"]);
  });

  it("a finger during the check takes over: the check ends with no step", () => {
    const m = anchored();
    playback(m, kiboVoice(3000), -20);
    feed(m, q(1000));
    const steps = playback(m, kiboVoice(4000, 8), -20, { talker: speech(-20, 2500, 12), talkFromMs: 0, afterMs: 120 });
    expect(kinds(steps)).toEqual(["held"]);
    m.press();
    expect(feed(m, t(-20, 1000))).toEqual([]);
  });
});

// I-517 (P0, Live 11-27): a neighbour's "네, 결제해 주세요" 10 dB under the customer opened the gate on two loud frames,
// and every gate turn after anchoring was "own", so it paid. Now a turn is the customer's only if enough of its own
// speech frames sit within OWN_UNDER_ANCHOR_DB of the anchor. Floor here: -70 (speech from -60); anchor -20, bar -26.
// The rule is off by default since kibo-fd's verdict (kibo-59 11-27): these tests switch it on.
const ON: OwnRules = { ownRule: true, ownReference: OWN_REFERENCE, ownShare: OWN_SHARE };
const close = (steps: { step: MicStep }[]) => steps.map((s) => s.step).filter((s): s is Extract<MicStep, { kind: "close" }> => s.kind === "close");
describe("openMic own per turn (I-517)", () => {
  it("a neighbour 14 dB under whose two loud frames open the gate is not the customer's", () => {
    const m = anchored(ON);
    const steps = feed(m, [...t(-34, 800), -25, -25, ...t(-34, 320), ...q(1500)]);
    expect(steps.map((s) => s.step.kind)).toEqual(["open", "close"]);
    expect(close(steps)[0].own).toBe(false);
  });

  it("the customer's yes at their level is theirs, and so is a bare 0.3 s \"네\"", () => {
    const m = anchored(ON);
    expect(close(feed(m, [...q(500), ...t(-20, 1300), ...q(1500)]))[0].own).toBe(true);
    expect(close(feed(m, [...q(500), ...t(-20, 300), ...q(1500)]))[0].own).toBe(true);
  });

  it("the customer's yes 3 dB under their level is theirs; a turn too short to judge (3 near frames) is not", () => {
    const m = anchored(ON);
    expect(close(feed(m, [...q(500), ...t(-23, 1300), ...q(1500)]))[0].own).toBe(true);
    expect(close(feed(m, [...q(500), ...t(-20, 120), ...q(1500)]))[0].own).toBe(false);
  });

  it("a limit, on record: a turn the customer's own words dominate stays theirs with a neighbour's yes inside it; a level rule cannot refuse that, the words check must", () => {
    const m = anchored(ON);
    // The customer's "잠깐만요, 아직이요" (1.2 s at their level), the neighbour's yes 14 dB under running on 1 s after.
    expect(close(feed(m, [...q(500), ...t(-20, 1200), ...t(-34, 1000), ...q(1500)]))[0].own).toBe(true);
  });

  it("after an order's worth of downward learning: against the current anchor a voice 7.5 dB under the first one is the customer's; against the highest since anchoring it is not", () => {
    for (const ownReference of ["current", "highest"] as const) {
      const m = openMic({ ownRule: true, ownReference, ownShare: OWN_SHARE });
      feed(m, [...q(500), ...t(-20, 3000), ...q(1500)]);
      // Three later turns 2.5 dB softer: the anchor learns down 0.5 dB per 0.6 s to them.
      for (let i = 0; i < 3; i++) feed(m, [...t(-22.5, 3000), ...q(1500)]);
      expect(m.level()).toBeCloseTo(-22.5, 0);
      const own = close(feed(m, [...t(-27.5, 1200), ...q(1500)]))[0].own;
      expect(own, ownReference).toBe(ownReference === "current");
    }
  });

  it("a finger on an open gate turn closes it with its verdict; with no turn open there is none", () => {
    const m = anchored(ON);
    expect(m.press()).toBeNull();
    m.release();
    feed(m, [...q(500), ...t(-20, 1000)]);
    expect(m.press()).toBe(true);
    m.release();
    feed(m, [...q(1500), ...t(-34, 400), -25, -25, ...t(-34, 200)]);
    expect(m.press()).toBe(false);
  });

  it("the close says what it judged: the reference anchor and bar, each frame's dB, and the near and speech counts", () => {
    const m = anchored(ON);
    const c = close(feed(m, [...t(-34, 800), -25, -25, ...t(-34, 320), ...q(1500)]))[0];
    expect(c.turn.anchor).toBeCloseTo(-20, 0);
    expect(c.turn.bar).toBeCloseTo(-26, 0);
    expect(c.turn.near).toBe(2);
    expect(c.turn.speech).toBeGreaterThanOrEqual(10);
    expect(c.turn.frames.length).toBeGreaterThan(c.turn.speech);
  });

  it("a barge cut's turn is judged the same way when it closes", () => {
    const m = anchored(ON);
    const steps = playback(m, kiboVoice(4000), -20, { talker: noise(-20, 1500, 3), talkFromMs: 2000, afterMs: 3000 });
    expect(kinds(steps)).toEqual(["sent", "close"]);
    expect(close(steps)[0].own).toBe(true);
  });
});

// kibo-fd's verdict (11-27): the per-turn level rule fails bar T (the customer's own yes refused on Live, even alone),
// and no member of its family passes. Off by default, `own` means what it meant at 540a1f1: the gate took the turn
// at the customer's anchored level and not running on out of the cap, decided when it opens.
describe("openMic own with the level rule off (the default)", () => {
  it("a turn's own is decided when it opens and the close repeats it: a neighbour 14 dB under after anchoring is own, as at 540a1f1", () => {
    const m = anchored();
    const steps = feed(m, [...t(-34, 800), -25, -25, ...t(-34, 320), ...q(1500)]);
    expect(steps.map((s) => s.step)).toMatchObject([{ kind: "open", own: true }, { kind: "close", own: true }]);
  });

  it("the first turn (no level yet) is not own, at its open and its close", () => {
    const steps = feed(openMic(), [...q(500), ...t(-20, 3000), ...q(1500)]);
    expect(steps.map((s) => s.step)).toMatchObject([{ kind: "open", own: false }, { kind: "close", own: false }]);
  });

  it("a finger on an open gate turn gives that turn's open-time own", () => {
    const m = anchored();
    feed(m, [...q(1500), ...t(-34, 400), -25, -25, ...t(-34, 200)]);
    expect(m.press()).toBe(true);
  });

  it("with the rule on, an open carries no own (null): it is judged at the close", () => {
    const m = anchored(ON);
    const steps = feed(m, [...q(500), ...t(-20, 1300), ...q(1500)]);
    expect(steps.map((s) => s.step)).toMatchObject([{ kind: "open", own: null }, { kind: "close", own: true }]);
  });
});

// kibo-59 11-27: a held yes at the review must be the customer's whatever a neighbour does after the release. Only
// a real hold shuts the gate: the finger's own frames, at least SHORT_HOLD_MS, with speech in them (REVIEW-1b 1-3).
describe("openMic: after a real hold, the gate stays shut until the reply begins", () => {
  const hearsAgain = (m: ReturnType<typeof openMic>) => expect(feed(m, [...t(-20, 1500), ...q(1500)]).map((s) => s.step.kind)).toEqual(["open", "close"]);

  it("a hold that carried speech is real: a neighbour talking right after the release opens nothing; once the reply has begun the gate hears again", () => {
    const m = anchored();
    m.press();
    feed(m, t(-20, 1000));
    expect(m.release()).toBe(true);
    expect(m.shut()).toBe(true);
    expect(feed(m, [...t(-20, 2000), ...q(1500)])).toEqual([]);
    m.answered();
    expect(m.shut()).toBe(false);
    hearsAgain(m);
  });

  it("a tap is not real and leaves the gate hearing, even 1 s into a gate turn (short is timed from the finger)", () => {
    const m = anchored();
    m.press();
    feed(m, t(-20, 120));
    expect(m.release()).toBe(false);
    hearsAgain(m);
    // A neighbour's turn is open; the finger taps 1 s in.
    feed(m, [...q(500), ...t(-20, 1000)]);
    m.press();
    feed(m, t(-20, 120));
    expect(m.release()).toBe(false);
    expect(m.shut()).toBe(false);
  });

  it("a silent hold (room noise only) is not real: no shut", () => {
    const m = anchored();
    m.press();
    feed(m, t(-65, 600));
    expect(m.release()).toBe(false);
    hearsAgain(m);
  });

  it("only frames at the customer's level count as the hold's speech (kibo-fd 11-27): a silent press while a quieter neighbour talks is not real; before any anchor the floor rule stays", () => {
    const m = anchored();
    // The customer anchored at -20 (bar -26); a neighbour at -32 talks through an 800 ms silent press.
    m.press();
    feed(m, t(-32, 800));
    expect(m.release()).toBe(false);
    expect(m.shut()).toBe(false);
    // The customer's own held words, at -24: real.
    m.press();
    feed(m, t(-24, 800));
    expect(m.release()).toBe(true);
    // No anchor yet: anything 10 dB over the floor counts, as before.
    const fresh = openMic();
    feed(fresh, q(500));
    fresh.press();
    feed(fresh, t(-32, 800));
    expect(fresh.release()).toBe(true);
  });

  it("a hold re-anchors the gate only if it carried speech (I-524): a silent press in a quiet room leaves the customer's level and epoch", () => {
    const m = anchored();
    const epoch = m.epoch();
    // A silent 800 ms press in a quiet room: kibo-fd measured the anchor falling from -20.6 to -58.6.
    m.press();
    feed(m, q(800));
    expect(m.release()).toBe(false);
    expect(m.level()).toBeCloseTo(-20, 0);
    expect(m.epoch()).toBe(epoch);
  });

  it("a quiet customer the gate keeps out is let in after one hold: the hold carried their speech, so it is their level (I-524)", () => {
    const m = anchored();
    // 12 dB under the anchor: under the bar, and the hold is not real (count-only), but it is speech over the floor.
    expect(feed(m, t(-32, 1500)).filter((s) => s.step.kind === "open")).toEqual([]);
    m.press();
    feed(m, t(-32, 1500));
    expect(m.release()).toBe(false);
    expect(m.level()).toBeCloseTo(-32, 0);
    expect(feed(m, [...q(1500), ...t(-32, 1000)]).map((s) => s.step.kind)).toEqual(["open"]);
  });

  it("press, think, then a short word: the level is read from the first spoken frame, not the silence before it (I-524, kibo-fd seqb B2)", () => {
    const m = anchored();
    // A 0.5 s pause, "네" for 0.5 s, the finger up 0.2 s later: the anchor went to the room (-58.6).
    m.press();
    feed(m, [...q(500), ...t(-20, 500), ...q(200)]);
    m.release();
    expect(m.level()).toBeCloseTo(-20, 0);
    // A quiet customer who pauses before speaking is still let in (B3).
    const quiet = anchored();
    quiet.press();
    feed(quiet, [...q(500), ...t(-32, 800)]);
    quiet.release();
    expect(quiet.level()).toBeCloseTo(-32, 0);
  });

  it("a stated limit (I-524, as 540a1f1): a press held over someone else's speech while the customer is silent anchors to that voice", () => {
    const m = anchored();
    m.press();
    feed(m, t(-32, 800));
    m.release();
    // By level alone a neighbour 12 dB under and a quiet customer are the same (the test above).
    expect(m.level()).toBeCloseTo(-32, 0);
  });

  it("a tap after a real hold does not end the running shut", () => {
    const m = anchored();
    m.press();
    feed(m, t(-20, 1000));
    m.release();
    feed(m, q(1000));
    m.press();
    feed(m, t(-20, 120));
    m.release();
    expect(m.shut()).toBe(true);
    expect(feed(m, [...t(-20, 1500), ...q(500)])).toEqual([]);
  });

  it("the shut ends at the cap (5 s with no reply) or when the phone shows ready (reopen)", () => {
    const m = anchored();
    m.press();
    feed(m, t(-20, 1000));
    m.release();
    expect(feed(m, q(5000))).toEqual([]);
    expect(m.shut()).toBe(false);
    hearsAgain(m);
    m.press();
    feed(m, t(-20, 1000));
    m.release();
    m.reopen();
    expect(m.shut()).toBe(false);
    hearsAgain(m);
  });
});
