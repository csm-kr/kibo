import { describe, expect, it } from "vitest";
import { frameDb, loudGate } from "./loudGate";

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
});
