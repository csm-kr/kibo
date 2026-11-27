import { describe, expect, it } from "vitest";
import { ECHO_LAG_EARLY_MS, ECHO_LAG_MAX_MS, playRef } from "./playRef";

const RATE = 24_000;
/** `ms` of a steady tone at `db` dBFS (RMS). */
const tone = (db: number, ms: number) => {
  const a = Math.SQRT2 * 10 ** (db / 20);
  return Float32Array.from({ length: (RATE * ms) / 1000 }, (_, i) => a * Math.sin((2 * Math.PI * 220 * i) / RATE));
};
const silence = (ms: number) => new Float32Array((RATE * ms) / 1000);
const join = (...xs: Float32Array[]) => {
  const out = new Float32Array(xs.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of xs) {
    out.set(x, at);
    at += x.length;
  }
  return out;
};

describe("playRef: how loud KIBO's own voice could be in a microphone frame", () => {
  it("nothing scheduled: no reference", () => {
    expect(playRef().at(1)).toBeNull();
  });

  it("a microphone frame ending at t hears what played up to ECHO_LAG_MAX_MS before it, and ECHO_LAG_EARLY_MS after", () => {
    const ref = playRef();
    // From 10.0 s: 0.5 s at -20 dBFS, 0.5 s silent, 0.5 s at -40 dBFS.
    ref.add(10, join(tone(-20, 500), silence(500), tone(-40, 500)), RATE);
    expect(ref.at(10.3)).toBeCloseTo(-20, 0);
    // The silent half second, but the loud part ended within the lag window: still -20.
    expect(ref.at(10.5 + (ECHO_LAG_MAX_MS - 100) / 1000)).toBeCloseTo(-20, 0);
    // Past the lag window: only silence in it.
    expect(ref.at(10.5 + (ECHO_LAG_MAX_MS + 100) / 1000)).toBeLessThan(-80);
    // Just before the quiet part starts, the early window already reaches it.
    expect(ref.at(11 - (ECHO_LAG_EARLY_MS - 20) / 1000)).toBeCloseTo(-40, 0);
    // Long after the last chunk ended: no reference.
    expect(ref.at(13)).toBeNull();
  });

  it("chunks scheduled back to back read as one stream; clear() forgets them (playback stopped)", () => {
    const ref = playRef();
    ref.add(5, tone(-30, 200), RATE);
    ref.add(5.2, tone(-25, 200), RATE);
    expect(ref.at(5.39)).toBeCloseTo(-25, 0);
    ref.clear();
    expect(ref.at(5.39)).toBeNull();
  });
});
