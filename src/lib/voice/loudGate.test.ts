import { describe, expect, it } from "vitest";
import { AMBIENT_MARGIN_DB, CLIP_RULES, CLIP_RULES_OFF, frameDb, loudGate, REACH_BACK } from "./loudGate";

// 40 ms frames, levels in dBFS; -70 is a quiet room.
const F = 40;
const q = (ms: number): number[] => Array.from({ length: Math.round(ms / F) }, () => -70);
const t = (db: number, ms: number): number[] => Array.from({ length: Math.round(ms / F) }, () => db);
const go = (levels: number[]) => {
  const g = loudGate();
  for (const e of levels) g.push(e);
  return g;
};
/** Is any segment open during [a, b) ms? */
const openIn = (segs: [number, number][], a: number, b: number) => segs.some(([s, e]) => s < b && e > a);

describe("loudGate", () => {
  it("opens on a cold 0.4 s 'Yes.' after silence", () => {
    expect(openIn(go([...q(1000), ...t(-20, 400), ...q(1500)]).segments(), 1000, 1400)).toBe(true);
  });

  it("the first turn sets the level, and a voice 10 dB quieter alone afterwards stays out", () => {
    const g = go([...q(500), ...t(-20, 3000), ...q(1500), ...t(-30, 4000), ...q(500)]);
    expect(g.level()).toBeCloseTo(-20, 0);
    expect(openIn(g.segments(), 5500, 9000)).toBe(false);
  });

  it("a customer 12 dB under their first turn does not open it (the phone falls back to hold to talk)", () => {
    const g = go([...q(500), ...t(-20, 3000), ...q(1500), ...t(-32, 4000), ...q(500)]);
    expect(openIn(g.segments(), 5500, 9000)).toBe(false);
  });

  it("accepted speech moves the level slowly, both ways", () => {
    const l = go([...q(500), ...t(-20, 3000), ...q(1500), ...t(-23, 6000), ...q(500)]).level()!;
    expect(l).toBeLessThan(-20.5);
    expect(l).toBeGreaterThan(-23.1);
  });

  it("a quieter voice the gate let through (4 dB under) does not drag the level down", () => {
    const g = go([...q(500), ...t(-20, 3000), ...t(-24, 8000), ...q(1000), ...t(-29, 3000), ...q(500)]);
    expect(g.level()!).toBeGreaterThan(-21);
    expect(openIn(g.segments(), 12800, 15500)).toBe(false);
  });

  it("a 0.3 s bang 10 dB louder does not raise the level", () => {
    expect(go([...q(500), ...t(-20, 2000), ...q(300), ...t(-10, 300), ...q(1500), ...t(-20, 1000)]).level()).toBeCloseTo(-20, 0);
  });

  it("a 0.3 s pause inside a sentence keeps one turn; a 1.2 s pause ends it 1 s after the last word", () => {
    expect(go([...q(500), ...t(-20, 1500), ...q(300), ...t(-20, 1500), ...q(2000)]).segments().length).toBe(1);
    const two = go([...q(500), ...t(-20, 1500), ...q(1200), ...t(-20, 1500), ...q(2000)]).segments();
    expect(two.length).toBe(2);
    expect(two[0][0]).toBeCloseTo(300, -2);
    expect(two[0][1]).toBeCloseTo(3000, -2);
  });

  it("ends a turn after 10 s open and starts the next at once; a 9 s sentence is one turn", () => {
    const g = loudGate();
    const opens: boolean[] = [];
    for (let i = 0; i < 25; i++) opens.push(g.push(-70));
    for (let i = 0; i < 625; i++) opens.push(g.push(-20));
    const segs = g.segments();
    expect(segs.length).toBe(3);
    for (const [s, e] of segs.slice(0, 2)) expect(e - s).toBeLessThanOrEqual(10000);
    expect(segs[1][0]).toBe(segs[0][1]);
    // The frame where the cap fires reports closed, so the phone sends the end of the turn.
    expect(opens.filter((o, i) => i > 0 && !o && opens[i - 1]).length).toBe(2);
    expect(go([...q(1000), ...t(-20, 9000), ...q(2000)]).segments().length).toBe(1);
  });

  it("pushFrame takes samples: a sine at amplitude 0.1 is about -23 dBFS and opens it", () => {
    const x = Float32Array.from({ length: 640 }, (_, i) => 0.1 * Math.sin((2 * Math.PI * 200 * i) / 16000));
    expect(frameDb(x)).toBeCloseTo(-23, 0);
    const g = loudGate();
    for (let i = 0; i < 25; i++) g.pushFrame(new Float32Array(640));
    let open = false;
    for (let i = 0; i < 10; i++) open = g.pushFrame(x);
    expect(open).toBe(true);
  });

  it("streams: the turns closed after a prefix are the same as in the whole run", () => {
    const frames = [...q(500), ...t(-20, 1500), ...q(1500), ...t(-22, 1000), ...q(1500), ...t(-20, 800), ...q(1500)];
    const full = go(frames).segments();
    for (const n of [40, 80, 120, 160]) expect(full.slice(0, go(frames.slice(0, n)).closedSegments().length)).toEqual(go(frames.slice(0, n)).closedSegments());
  });

  it("interrupt() ends an open turn at once, and the next turn needs new speech", () => {
    const g = loudGate();
    for (const e of [...q(500), ...t(-20, 1000)]) g.push(e);
    expect(g.isOpen).toBe(true);
    g.interrupt();
    expect(g.isOpen).toBe(false);
    expect(g.segments().length).toBe(1);
    // One more loud frame is not two near frames since the interruption.
    expect(g.push(-20)).toBe(false);
    expect(g.push(-20)).toBe(true);
  });

  it("anchorTo(): speech from a hold sets the level, so a quiet customer who held once opens it afterwards", () => {
    const g = loudGate();
    for (const e of [...q(500), ...t(-20, 3000), ...q(1500)]) g.push(e);
    g.anchorTo(t(-32, 2000));
    expect(g.level()).toBeCloseTo(-32, 0);
    for (const e of t(-32, 2000)) g.push(e);
    expect(g.isOpen).toBe(true);
  });

  it("anchorTo() ignores a hold shorter than 0.6 s", () => {
    const g = go([...q(500), ...t(-20, 3000), ...q(1500)]);
    g.anchorTo(t(-32, 400));
    expect(g.level()).toBeCloseTo(-20, 0);
  });

  it("anchored: false until the first turn closes, then true", () => {
    const g = loudGate();
    for (const e of [...q(500), ...t(-20, 3000)]) g.push(e);
    expect(g.anchored).toBe(false);
    for (const e of q(1500)) g.push(e);
    expect(g.anchored).toBe(true);
  });

  it("fromCap: a turn that opens straight out of a capped one says so; one after a pause does not", () => {
    const g = loudGate();
    for (const e of q(1000)) g.push(e);
    for (const e of t(-20, 12000)) g.push(e);
    expect(g.segments().length).toBe(2);
    expect(g.fromCap).toBe(true);
    for (const e of [...q(2000), ...t(-20, 1000)]) g.push(e);
    expect(g.fromCap).toBe(false);
  });

  it("under: speech under the bar with the gate closed; not silence, not speech it lets through", () => {
    const g = go([...q(500), ...t(-20, 3000), ...q(1500)]);
    expect(g.under).toBe(false);
    g.push(-32);
    expect(g.under).toBe(true);
    g.push(-70);
    expect(g.under).toBe(false);
    g.push(-20);
    expect(g.under).toBe(false);
  });

  // I-471 (Live, 11-27): a neighbour who spoke first in a turn of their own kept the anchor, and every later neighbour
  // turn passed. The anchor now rises to a louder accepted run (kibo-59: the field setting).
  it("a louder customer lifts the anchor a neighbour set first, and the neighbour's later sentence stays out", () => {
    // Neighbour -36 (0.4 to 2.4 s), customer -26 (4.4 to 7.4 s), the neighbour again (9.4 to 11.4 s).
    const g = go([...q(400), ...t(-36, 2000), ...q(2000), ...t(-26, 3000), ...q(2000), ...t(-36, 2000), ...q(1600)]);
    expect(g.level()).toBe(-26);
    expect(openIn(g.segments(), 4400, 7400)).toBe(true);
    expect(openIn(g.segments(), 9400, 11400)).toBe(false);
  });

  it("the cost: one loud passer-by sentence lifts it too, and the customer is then kept out (the hint, then a press)", () => {
    const g = go([...q(400), ...t(-26, 3000), ...q(2000), ...t(-18, 3000), ...q(2000), ...t(-26, 3000), ...q(1600)]);
    expect(g.level()).toBe(-18);
    expect(openIn(g.segments(), 10400, 13400)).toBe(false);
  });

  // kibo-59 11-27 (kibo-fd's f0012): a neighbour's anchor makes the bar low, a non-stop neighbour keeps every turn
  // running into the cap, and a rise that waited for an uncapped close never came. It now fires mid-turn.
  it("a neighbour talking non-stop from the start: the customer's sentence sets the level, the turn ends after it", () => {
    // Neighbour -36 from 0.4 s to 20 s; the customer at -26 from 6 to 9 s (the louder voice is what the mic hears).
    const g = go([...q(400), ...t(-36, 5600), ...t(-26, 3000), ...t(-36, 11000), ...q(1600)]);
    expect(g.level()).toBe(-26);
    const ends = g.segments().map(([, e]) => e);
    expect(ends.some((e) => e >= 9000 && e <= 10200)).toBe(true);
    expect(openIn(g.segments(), 10500, 20000)).toBe(false);
  });

  it("a neighbour sets the level, then talks non-stop: the customer's louder sentence lifts it mid-turn (f0012's shape)", () => {
    // Neighbour -36 0.4 to 2.4 s (a turn of its own: the level), a 1.2 s pause, then non-stop to 20 s; customer -26 6 to 9 s.
    const g = go([...q(400), ...t(-36, 2000), ...q(1200), ...t(-36, 2400), ...t(-26, 3000), ...t(-36, 11000), ...q(1600)]);
    expect(g.level()).toBe(-26);
    expect(g.epoch).toBe(1);
    const ends = g.segments().map(([, e]) => e);
    expect(ends.some((e) => e >= 9000 && e <= 10200)).toBe(true);
    expect(openIn(g.segments(), 10500, 20000)).toBe(false);
  });

  it("a capped turn lifts it too: a louder talker who never pauses becomes the level (the cost, at its worst)", () => {
    const g = go([...q(400), ...t(-26, 3000), ...q(2000), ...t(-18, 14000), ...q(1600)]);
    expect(g.level()).toBe(-18);
  });

  it("epoch: counts each lift and each hold's re-anchor, not the slow learning", () => {
    const g = go([...q(400), ...t(-26, 3000), ...q(2000), ...t(-24, 1200), ...q(1600)]);
    expect(g.epoch).toBe(0);
    for (const e of [...t(-16, 3000), ...q(1600)]) g.push(e);
    expect(g.epoch).toBe(1);
    g.anchorTo(t(-26, 1200));
    expect(g.epoch).toBe(2);
  });

  // The bench's reachBack (kibo-59 11-27): "near" cleared for the field build; REACH_BACK is the one switch back.
  // Customer -20 (0.4 to 3.4 s), then a neighbour at -30 straight into the customer's next words (5.0 to 7.0 to 8.6 s).
  const leadIn = [...q(400), ...t(-20, 3000), ...q(1600), ...t(-30, 2000), ...t(-20, 1600), ...q(1600)];
  const firstOpen = (segs: [number, number][], a: number) => Math.min(...segs.filter(([, e]) => e > a).map(([s]) => Math.max(s, a)));

  it("REACH_BACK is \"near\" in the field build (kibo-59 11-27): once anchored, a turn starts at its first frame over the bar, minus the pre-roll", () => {
    expect(REACH_BACK).toBe("near");
    const g = loudGate();
    for (const e of leadIn) g.push(e);
    expect(firstOpen(g.segments(), 5000)).toBe(6800);
  });

  it("reach back \"run\" (the bench's pick): an anchored turn reaches back to the start of the run, lead-in and all", () => {
    const g = loudGate("run");
    for (const e of leadIn) g.push(e);
    expect(firstOpen(g.segments(), 5000)).toBe(5000);
  });
});

// The greeting clip's window (kibo-fd 11-27, ordered by kibo-59): on the phone a neighbour already talking when the
// greeting ends took the first turn in 12 of 12 Live sessions (evidence/open-mic-live/neighbour-first-rise-mid-turn.jsonl),
// and the customer's first line then fell into KIBO's answer to it. The clip's frames are heard but not pushed.
describe("loudGate: the greeting clip's window", () => {
  /** Talk with short gaps, as speech has: 0.92 s at the level, then 80 ms of room. */
  const words = (db: number, ms: number): number[] => Array.from({ length: Math.round(ms / F) }, (_, i) => (i % 25 < 23 ? db : -70));
  /** The clip (about 1.9 s) and its 0.3 s mute tail, heard while deaf; then frames pushed from 0 ms. */
  const clipThen = (clip: number[], after: number[], rules = CLIP_RULES) => {
    const g = loudGate(REACH_BACK, rules);
    for (const e of clip) g.hearClip(e);
    for (const e of after) g.push(e);
    return g;
  };
  // The rehearsal's timing: a neighbour 10 dB under from the tap, the customer's first line about 3.7 s after the clip
  // ends (6.4 s from the tap), then the neighbour again.
  const nb = words(-36, 2200);
  const lineAt = 3720;
  const after = [...words(-36, lineAt), ...words(-26, 3960), ...words(-36, 3000)];
  const lineEnd = lineAt + 3960;

  it("the margin is 4 dB (offline: 3 dB let the neighbour take the first turn in 3 of 12 sessions)", () => {
    expect(AMBIENT_MARGIN_DB).toBe(4);
  });

  it("a neighbour 10 dB under, talking from the tap through the clip, does not open a turn before the customer", () => {
    // The first turn starts at the customer's first word, less the 0.2 s pre-roll.
    const g = clipThen(nb, after);
    expect(openIn(g.segments(), 0, lineAt - 200)).toBe(false);
    expect(openIn(g.segments(), lineAt, lineEnd)).toBe(true);
    // Without the clip's window (the gate before this change) the neighbour takes the first turn.
    expect(openIn(clipThen(nb, after, CLIP_RULES_OFF).segments(), 0, lineAt - 200)).toBe(true);
  });

  it("the customer's first line goes out whole: one turn from its first word (minus the pre-roll) to 1 s after its last", () => {
    const segs = clipThen(nb, after).segments().filter(([, e]) => e > lineAt);
    expect(segs.length).toBe(1);
    expect(segs[0][0]).toBeLessThanOrEqual(lineAt);
    expect(segs[0][0]).toBeGreaterThanOrEqual(lineAt - 200);
    expect(Math.abs(segs[0][1] - (lineEnd + 1000))).toBeLessThanOrEqual(120);
  });

  it("no talker during the clip and a quiet start: the gate is today's, frame for frame (a neighbour who starts after it still takes the first turn)", () => {
    const quiet = q(2200);
    for (const later of [
      [...q(1000), ...words(-26, 3960), ...q(1500)],
      [...q(1000), ...words(-36, 3000), ...words(-26, 3960), ...words(-36, 2000), ...q(1500)],
    ]) {
      const on = clipThen(quiet, later);
      const off = go(later);
      expect(on.segments()).toEqual(off.segments());
      expect(on.level()).toEqual(off.level());
    }
  });

  it("the clip's frames set the room floor, so a customer who speaks as the clip ends loses no words", () => {
    // The first pushed frame is speech: today the floor starts on it and the gate waits for a pause.
    const line = words(-26, 3960);
    const on = clipThen(q(2200), [...line, ...q(1500)]).segments();
    expect(on[0][0]).toBe(0);
    expect(go([...line, ...q(1500)]).segments()[0][0]).toBeGreaterThan(200);
  });

  it("until the first turn anchors, it starts at its first frame over the bar: a neighbour's talk running into the customer's is not sent", () => {
    const run = [...q(200), ...t(-36, 2000), ...t(-26, 3000), ...q(1500)];
    expect(clipThen(nb, run).segments()[0][0]).toBe(2000);
    // Without it the turn reaches back to the run's start (200 ms) minus the pre-roll: the neighbour's 2 s go out.
    expect(clipThen(nb, run, { ...CLIP_RULES, nearFirst: false }).segments()[0][0]).toBe(0);
  });

  // The cost, as measured offline on the rebuilt rehearsal mixes (kibo-fd 11-27), neighbour as loud as the customer:
  // the bar sits 4 dB over them both, so real speech opens it only on its loudest stretches, late. The customer's line
  // went out in fragments without its start in 11 of 12 sessions, and the hint to hold came in 1 of 12 (each fragment
  // restarts its count). Flat levels, as here, show the two ends: nothing opens, or a stretch 5 dB over opens late.
  it("a neighbour as loud as the customer: the line's start is kept out, and only a stretch over the bar opens a turn, late", () => {
    const loudNb = words(-26, 2200);
    const plain = clipThen(loudNb, [...words(-26, 3720), ...words(-26, 3960), ...q(1500)]);
    expect(plain.segments()).toEqual([]);
    // The customer stresses a word 5 dB over the rest 2 s into the line.
    const stressed = [...words(-26, 3720), ...words(-26, 2000), ...t(-21, 600), ...words(-26, 1360), ...q(1500)];
    const segs = clipThen(loudNb, stressed).segments();
    expect(segs.length).toBeGreaterThan(0);
    expect(openIn(segs, 0, 3720 + 1500)).toBe(false);
  });
});
