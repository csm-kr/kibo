// Offline rebuild of scripts/rehearse-open.ts's fake microphone (feat/field-open), for replaying the phone's loudness
// gate. As the page does: each clip scaled so its speech (samples over 1e-4, about -80 dBFS) has an RMS of the given
// dBFS; the neighbour loops [Charon, Puck, Fenrir] for the condition with 1.5 s of silence after each clip; the
// customer's lines at given times. The page decodes into a 48 kHz context; here everything stays at the clips' 24 kHz
// (RMS-based levels move by well under 0.1 dB). No echo, no gain control, no speaker path: a headless page's mix.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const SR = 24000;
export const FRAME = SR / 25; // 40 ms

let dir = "";
/** The folder of the rehearsal's clips (e2e/fixtures/open on feat/field-open). */
export function useFixtures(folder: string): void {
  dir = folder;
}

export function readWav(name: string): Float32Array {
  const b = readFileSync(join(dir, `${name}.wav`));
  let p = 12;
  let fmt: { ch: number; rate: number; bits: number } | null = null;
  while (p < b.length) {
    const id = b.toString("ascii", p, p + 4);
    const n = b.readUInt32LE(p + 4);
    if (id === "fmt ") fmt = { ch: b.readUInt16LE(p + 10), rate: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    if (id === "data") {
      if (!fmt || fmt.ch !== 1 || fmt.bits !== 16 || fmt.rate !== SR) throw new Error(`${name}: unexpected format`);
      const out = new Float32Array(n / 2);
      for (let i = 0; i < out.length; i++) out[i] = b.readInt16LE(p + 8 + 2 * i) / 32768;
      return out;
    }
    p += 8 + n + (n % 2);
  }
  throw new Error(`${name}: no data`);
}

function speechDb(x: Float32Array): number {
  let s = 0;
  let n = 0;
  for (const v of x)
    if (Math.abs(v) > 1e-4) {
      s += v * v;
      n++;
    }
  return 10 * Math.log10(s / Math.max(n, 1) + 1e-12);
}

const cache = new Map<string, Float32Array>();
function clip(name: string): Float32Array {
  if (!cache.has(name)) cache.set(name, readWav(name));
  return cache.get(name)!;
}

export interface Mix {
  x: Float32Array;
  /** Sample-level activity (|x| > 1e-4 after scaling) of each talker, for scoring. */
  nb: Uint8Array;
  cu: Uint8Array;
  /** The customer's lines: [startMs, endMs, name]. */
  lines: [number, number, string][];
}

/**
 * @param neighbour "chat" | "menu" | null
 * @param nbStartMs when the neighbour's first clip starts (wall ms from t0)
 * @param lines customer lines: [clip name, start ms]
 * @param nbDb neighbour speech RMS (the rehearsal: -36); customer at custDb (-26)
 */
export function buildMix(neighbour: string | null, nbStartMs: number, lines: [string, number][], lengthMs: number, nbDb = -36, custDb = -26): Mix {
  const n = Math.round((lengthMs / 1000) * SR);
  const x = new Float32Array(n);
  const nb = new Uint8Array(n);
  const cu = new Uint8Array(n);
  const add = (name: string, atMs: number, db: number, mask: Uint8Array) => {
    const c = clip(name);
    const g = Math.pow(10, (db - speechDb(c)) / 20);
    const at = Math.round((atMs / 1000) * SR);
    for (let i = 0; i < c.length && at + i < n; i++) {
      if (at + i < 0) continue;
      x[at + i] += c[i] * g;
      if (Math.abs(c[i] * g) > 1e-4) mask[at + i] = 1;
    }
    return atMs + (c.length / SR) * 1000;
  };
  if (neighbour) {
    let t = nbStartMs;
    for (let i = 0; t < lengthMs; i++) {
      const end = add(`${neighbour}-${["Charon", "Puck", "Fenrir"][i % 3]}`, t, nbDb, nb);
      t = end + 1500;
    }
  }
  const out: [number, number, string][] = [];
  for (const [name, at] of lines) out.push([at, add(name, at, custDb, cu), name]);
  return { x, nb, cu, lines: out };
}

/** Activity of a mask in a wall window, ms (10 ms steps). */
export function activeMs(mask: Uint8Array, a: number, b: number): number {
  let ms = 0;
  for (let t = Math.max(0, a); t < b; t += 10) {
    const i0 = Math.round((t / 1000) * SR);
    const i1 = Math.min(mask.length, Math.round(((t + 10) / 1000) * SR));
    for (let i = i0; i < i1; i++)
      if (mask[i]) {
        ms += 10;
        break;
      }
  }
  return ms;
}

/** First and last active ms of a mask inside [a, b), or null. */
export function span(mask: Uint8Array, a: number, b: number): [number, number] | null {
  let first: number | null = null;
  let last: number | null = null;
  for (let t = Math.max(0, a); t < b; t += 10) {
    const i0 = Math.round((t / 1000) * SR);
    const i1 = Math.min(mask.length, Math.round(((t + 10) / 1000) * SR));
    for (let i = i0; i < i1; i++)
      if (mask[i]) {
        first ??= t;
        last = t + 10;
        break;
      }
  }
  return first === null ? null : [first, last!];
}

/** One frame's level, dB of full scale (the phone's frameDb on a 40 ms frame). */
export function frameDb(x: Float32Array, a: number, b: number): number {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return 10 * Math.log10(Math.max(s / Math.max(1, b - a), 1e-10));
}

/** The level of the 40 ms frame starting at wall ms t. */
export const levelAt = (m: Mix, t: number) => {
  const a = Math.round((t / 1000) * SR);
  return frameDb(m.x, a, a + FRAME);
};
