// KIBO's voice as the phone plays it, and its echo at the microphone, for bargein.mts. No API calls.
// - The voice: Live's own greeting clips (public/audio/greeting on feat/field-open, Live's voice as it answers),
//   decoded by ffmpeg to 24 kHz mono into work/ (git-ignored).
// - The echo: what played, delayed and scaled so its speech RMS is the played speech RMS plus the coupling (dB).
//   "clean" is a scaled copy. "speaker" is a phone speaker in a small room, mild: soft clipping (tanh with drive 2 on
//   the clip normalised to peak 1), a 300 Hz high-pass (2nd order), and a Schroeder reverb (4 combs, 2 all-passes,
//   RT60 0.3 s) mixed 10 dB under the dry signal; then scaled to the same speech RMS.
// Not modelled: a real echo canceller's residual, which is not a scaled copy of what played and changes as its filter
// adapts, and its double-talk suppression, which can pull the customer down while KIBO speaks (bargein.mts has one
// row for that).
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { decodeWav } from "../../bench/audio";
import { SR } from "../firstline/mix";

/** A seeded uniform [0, 1) generator (a 32-bit LCG): every mix is reproducible. */
export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Speech RMS, dBFS: samples over 1e-4 (the rehearsal's scaling rule, firstline/mix.ts). */
export function speechDb(x: Float32Array): number {
  let s = 0;
  let n = 0;
  for (const v of x)
    if (Math.abs(v) > 1e-4) {
      s += v * v;
      n++;
    }
  return 10 * Math.log10(s / Math.max(n, 1) + 1e-12);
}

/** The clip scaled so its speech RMS is `db`. */
export function scaleTo(x: Float32Array, db: number): Float32Array {
  const g = 10 ** ((db - speechDb(x)) / 20);
  return x.map((v) => v * g);
}

/** RMS in dB of y over the samples where `x` (the played clip) is speech. */
function rmsDbWhere(y: Float32Array, x: Float32Array): number {
  let s = 0;
  let n = 0;
  for (let i = 0; i < x.length; i++)
    if (Math.abs(x[i]) > 1e-4) {
      s += y[i] * y[i];
      n++;
    }
  return 10 * Math.log10(s / Math.max(n, 1) + 1e-12);
}

/** An mp3 decoded to 24 kHz mono into `work`, read back. Written under a per-process name and renamed into place, so
 *  runs side by side never read each other's half-written file. */
export function decodeMp3(file: string, work: string, name: string): Float32Array {
  mkdirSync(work, { recursive: true });
  const out = join(work, `${name.replace(/\W+/g, "_")}.24k.wav`);
  const tmp = `${out}.${process.pid}.tmp.wav`;
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", file, "-ac", "1", "-ar", String(SR), "-c:a", "pcm_s16le", tmp]);
  renameSync(tmp, out);
  return readWav24(out);
}

export function readWav24(file: string): Float32Array {
  const w = decodeWav(readFileSync(file));
  if (w.rate !== SR) throw new Error(`${file}: ${w.rate} Hz, not ${SR}`);
  return w.x;
}

function highpass(y: Float32Array, hz: number): void {
  const w = (2 * Math.PI * hz) / SR;
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const c = Math.cos(w);
  const a0 = 1 + alpha;
  const [b0, b1, b2, a1, a2] = [(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, (-2 * c) / a0, (1 - alpha) / a0];
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  for (let i = 0; i < y.length; i++) {
    const x0 = y[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    [x2, x1, y2, y1] = [x1, x0, y1, y0];
    y[i] = y0;
  }
}

function reverb(y: Float32Array, rt60: number): Float32Array {
  const out = new Float32Array(y.length);
  for (const ms of [29.7, 37.1, 41.1, 43.7]) {
    const d = Math.round((ms * SR) / 1000);
    const g = 10 ** ((-3 * (d / SR)) / rt60);
    const c = new Float32Array(y.length);
    for (let i = 0; i < y.length; i++) {
      c[i] = y[i] + (i >= d ? g * c[i - d] : 0);
      out[i] += c[i] / 4;
    }
  }
  for (const [ms, g] of [
    [5.0, 0.7],
    [1.7, 0.7],
  ]) {
    const d = Math.round((ms * SR) / 1000);
    const src = out.slice();
    for (let i = 0; i < y.length; i++) out[i] = -g * src[i] + (i >= d ? src[i - d] + g * out[i - d] : 0);
  }
  return out;
}

const rms = (y: Float32Array) => Math.sqrt(y.reduce((s, v) => s + v * v, 0) / Math.max(1, y.length));

export type Model = "clean" | "speaker";
const TAIL = Math.round(0.3 * SR);

/** The echo of `played` (the samples the phone plays), at speech RMS 0 dB over the played clip's speech: multiply by
 *  10^((played dB + coupling) / 20). Longer than the clip by the room's 0.3 s tail. */
export function unitEcho(played: Float32Array, model: Model): Float32Array {
  const y = new Float32Array(played.length + TAIL);
  if (model === "clean") y.set(played);
  else {
    let peak = 0;
    for (const v of played) peak = Math.max(peak, Math.abs(v));
    for (let i = 0; i < played.length; i++) y[i] = Math.tanh((2 * played[i]) / peak);
    highpass(y, 300);
    const wet = reverb(y, 0.3);
    const k = (10 ** (-10 / 20) * rms(y)) / rms(wet);
    for (let i = 0; i < y.length; i++) y[i] += k * wet[i];
  }
  const g = 10 ** (-rmsDbWhere(y, played) / 20);
  return y.map((v) => v * g);
}

/** White room noise at `db` dBFS RMS. */
export function noise(n: number, db: number, seed: number): Float32Array {
  const r = rng(seed);
  const a = 10 ** (db / 20) * Math.sqrt(3);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = (2 * r() - 1) * a;
  return x;
}
