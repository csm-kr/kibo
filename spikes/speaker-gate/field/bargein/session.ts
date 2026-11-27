// The phone's barge-in loop, offline: useLiveVoice.ts listen() (cd8ca90 on feat/field-open) around a build's own
// openMic() and playRef(), fed 40 ms frames of a rebuilt microphone signal on one clock (the AudioContext's, ms).
// - deaf: a source plays (from its start to its end or the cut) or the 300 ms mute tail after a natural end runs;
//   a cut drops the tail (cutIn: mutedUntil = 0).
// - clip: the greeting clip plays. barge: the switch on, no clip, the gate anchored (where the build has anchored();
//   d547451 has none and checks the anchor inside openMic). ref: playRef.at(frame end) while deaf, else null.
// - Every source is added to the reference when it starts (playBuffer); a cut clears it (stopPlayback).
// - The microphone hears the room and the customer as they are, and each source's echo D ms late; after a cut only
//   what had played reaches it.
// - Builds with the echo check (openMic().bargeLog(), kibo-1b's fix): "barge" stops KIBO and holds the turn; a later
//   "bargeHeard" sends it (from the barge's look-back) and "bargeDropped" sends nothing. Older builds send at the barge,
//   and so does a barge with hold false (5035e5a: a cut that does not look like KIBO's echo goes up at once).
import { FRAME, SR } from "../firstline/mix";
import { rng } from "./echo";

export interface Step {
  kind: string;
  back?: number;
  hold?: boolean;
  own?: boolean;
  echo?: boolean;
}
export interface Mic {
  /** `raw`: what played in the frame itself (Ref.raw), for builds that find the echo's lag themselves. */
  frame(db: number, deaf: boolean, clip?: boolean, barge?: boolean, ref?: number | null, raw?: number | null): Step;
  level(): number | null;
  anchored?(): boolean;
  epoch?(): number;
  bargeLog?(): { echo: number; unknown?: number; off: boolean };
}
export interface Ref {
  add(at: number, samples: Float32Array, rate: number): void;
  clear(): void;
  at(t: number): number | null;
  /** The level of what played in the 40 ms ending at `t`, with no lag window; builds without it get null. */
  raw?(t: number): number | null;
}
/** What the phone plays, and its echo at speech RMS 0 dB (echo.ts unitEcho). */
export interface Voice {
  played: Float32Array;
  echo: Float32Array;
}

export interface Session {
  mic: Mic;
  ref: Ref;
  /** The greeting clip, at 0 ms; null for none. */
  clip: Voice | null;
  replies: Voice[];
  firstReplyAt: number;
  /** After a reply's natural end and its mute tail, or after a cut, before the next reply arrives. */
  gapMs: number;
  /** The echo's speech RMS, dBFS, for source k (-1 = the clip). */
  echoDb(k: number): number;
  delayMs: number;
  /** The first frame ends at phaseMs + 40. */
  phaseMs: number;
  /** Room noise and the neighbour at the microphone, and the customer (kept apart for duckDb). */
  room: Float32Array;
  cust: Float32Array;
  /** The customer this many dB lower while KIBO's echo arrives (a canceller's double-talk suppression); 0 for none. */
  duckDb: number;
  barge: boolean;
  lengthMs: number;
  /** After a cut, the echo of what played rings on this long, decaying 60 dB per 300 ms (a room); 0 = it stops D ms
   *  after the cut, as before. */
  cutTailMs?: number;
  /** Keep each frame's levels (mic, KIBO's echo alone, the customer alone) in the result. */
  trace?: boolean;
  /** Customer lines placed `at` ms after reply k starts, already at their level. A cut moves every later reply, so a
   *  line meant for a reply goes here rather than into `cust`. */
  lines?: { k: number; at: number; x: Float32Array }[];
  /** The "canceller" echo model (kibo-59, 11-27): what a phone's echo canceller leaves, not a fixed copy of what played.
   *  The echo's level wanders (a new target in -10..+10 dB every 0.5-2 s, linear in dB between them); it jumps 15 dB
   *  for 0.2-0.5 s when the canceller re-adapts, at random (about once every 6 s) and 0-0.3 s after each end of the
   *  customer's speech (0.2 s or more of it); and a residue of white noise follows the echo's loudness (smoothed over
   *  300 ms, 10 dB under it) but not its shape. Seeded. */
  canceller?: { seed: number };
}

export interface Play {
  k: number;
  s: number;
  e: number;
  cut: boolean;
}
export interface Barge {
  t: number;
  back: number;
  /** Where the audio sent for the turn begins: the frame `back` frames before the barge frame's end. */
  sentFrom: number;
  play: number;
  /** "sent" at the barge (no echo check), else the check's verdict: "held" until then. */
  verdict: "sent" | "held" | "heard" | "dropped";
  verdictAt: number | null;
  own: boolean | null;
  echo: boolean | null;
}
export interface Logged {
  t: number;
  step: Step;
  level: number | null;
  epoch: number | null;
}
export interface Frame {
  t: number;
  mic: number;
  echo: number;
  cust: number;
}
export interface Result {
  plays: Play[];
  barges: Barge[];
  /** Every step other than "none", with the gate's level and epoch after it. */
  log: Logged[];
  trace: Frame[] | null;
  /** Where each of `lines` began, ms, in the order placed. */
  placed: { k: number; t: number }[];
  bargeLog: { echo: number; unknown?: number; off: boolean } | null;
  /** At the first reply's start: the gate's level and whether it is anchored (null where the build cannot say). */
  anchorLevel: number | null;
  anchored: boolean | null;
}

const MUTE_TAIL_MS = 300;

function canceller(seed: number) {
  const r = rng(seed);
  const nr = rng(seed ^ 0x5bd1e995);
  // The bursts after the customer's speech draw from their own stream, so the wander and the random bursts stay the
  // same whether or not a customer line is placed (paired sessions).
  const cr = rng(seed ^ 0x27d4eb2d);
  const knot = () => (2 * r() - 1) * 10;
  let k0 = 0;
  let v0 = knot();
  let k1 = 500 + r() * 1500;
  let v1 = knot();
  const burstMs = () => 200 + r() * 300;
  let bursts: [number, number][] = [];
  let nextRandom = -6000 * Math.log(1 - r());
  let custOn = 0;
  let env = 0;
  return {
    /** The echo's gain (linear) at ms t; t only moves forward. */
    gain(t: number): number {
      while (t >= k1) {
        k0 = k1;
        v0 = v1;
        k1 = k0 + 500 + r() * 1500;
        v1 = knot();
      }
      while (t >= nextRandom) {
        bursts.push([nextRandom, nextRandom + burstMs()]);
        nextRandom += -6000 * Math.log(1 - r());
      }
      let db = v0 + ((v1 - v0) * (t - k0)) / (k1 - k0);
      for (const [a, b] of bursts) if (t > a - 20 && t < b + 20) db += 15 * Math.min(1, (t - (a - 20)) / 20, (b + 20 - t) / 20);
      return 10 ** (db / 20);
    },
    /** After a frame ending at t: the echo's RMS there (for the residue) and the customer's level (for re-adapting).
     *  Returns the residue's RMS for this frame. */
    frame(t: number, echoRms: number, custDb: number): number {
      env += ((echoRms - env) * 40) / 300;
      if (custDb > -50) custOn++;
      else {
        if (custOn >= 5) {
          const a = t + cr() * 300;
          bursts.push([a, a + 200 + cr() * 300]);
        }
        custOn = 0;
      }
      bursts = bursts.filter(([, b]) => b + 20 > t - 40);
      return env * 10 ** (-10 / 20);
    },
    /** White noise at unit RMS. */
    noise: () => (2 * nr() - 1) * Math.sqrt(3),
  };
}
const ms2i = (ms: number) => Math.round((ms / 1000) * SR);

function frameDb(x: Float32Array): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return 10 * Math.log10(Math.max(s / x.length, 1e-10));
}

export function runSession(o: Session): Result {
  const plays: (Play & { v: Voice; gain: number; at: number; ended: boolean })[] = [];
  const barges: Barge[] = [];
  const log: Logged[] = [];
  const trace: Frame[] | null = o.trace ? [] : null;
  const checked = typeof o.mic.bargeLog === "function";
  const tail = ms2i(o.cutTailMs ?? 0);
  const echoEnd = (p: (typeof plays)[number]) => (p.cut ? ms2i(p.e - p.s) + tail : p.v.echo.length);
  const placed: { k: number; t: number; a: number; x: Float32Array }[] = [];
  const begin = (k: number, s: number) => {
    for (const l of o.lines ?? []) if (l.k === k) placed.push({ k, t: s + l.at, a: ms2i(s + l.at), x: l.x });
    const v = k < 0 ? o.clip! : o.replies[k];
    plays.push({ k, s, e: s + (v.played.length / SR) * 1000, cut: false, v, gain: 10 ** (o.echoDb(k) / 20), at: ms2i(s + o.delayMs), ended: false });
    o.ref.add(s / 1000, v.played, SR);
  };
  if (o.clip) begin(-1, 0);
  let next = 0;
  let nextAt = o.firstReplyAt;
  let mutedUntil = 0;
  let anchorLevel: number | null = null;
  let anchored: boolean | null = null;
  const duck = 10 ** (-o.duckDb / 20);
  const buf = new Float32Array(FRAME);
  const cz = o.canceller ? canceller(o.canceller.seed) : null;
  for (let t = o.phaseMs + 40; t <= o.lengthMs; t += 40) {
    const last = plays[plays.length - 1];
    // A natural end: the mute tail runs, and the next reply arrives after the gap.
    if (last && !last.cut && !last.ended && t >= last.e) {
      last.ended = true;
      mutedUntil = last.e + MUTE_TAIL_MS;
      if (last.k >= 0) nextAt = mutedUntil + o.gapMs;
    }
    if (next < o.replies.length && nextAt < t && !plays.some((p) => p.s <= t && t < p.e)) {
      if (next === 0) {
        anchorLevel = o.mic.level();
        anchored = o.mic.anchored ? o.mic.anchored() : null;
      }
      begin(next++, nextAt);
      nextAt = Infinity;
    }
    const a = ms2i(t - 40);
    const live = plays.filter((p) => a + FRAME > p.at && a < p.at + echoEnd(p));
    let eSum = 0;
    let cSum = 0;
    const g0 = cz ? cz.gain(t - 40) : 1;
    const g1 = cz ? cz.gain(t) : 1;
    for (let j = 0; j < FRAME; j++) {
      const i = a + j;
      let x = o.room[i] ?? 0;
      let e = 0;
      let echoing = false;
      for (const p of live) {
        const n = i - p.at;
        const limit = echoEnd(p);
        if (n >= 0 && n < limit) {
          const cutN = ms2i(p.e - p.s);
          const decay = p.cut && n >= cutN ? 10 ** ((-3 * (n - cutN)) / ms2i(300)) : 1;
          const v0 = decay === 1 ? p.gain * p.v.echo[n] : p.gain * (n < p.v.echo.length ? p.v.echo[n] : 0) * decay;
          const v = cz ? v0 * (g0 + ((g1 - g0) * j) / FRAME) : v0;
          x += v;
          e += v;
          echoing = true;
        }
      }
      let cv = o.cust[i] ?? 0;
      for (const l of placed) {
        const n = i - l.a;
        if (n >= 0 && n < l.x.length) cv += l.x[n];
      }
      const c = cv * (echoing ? duck : 1);
      x += c;
      buf[j] = x;
      if (trace || cz) {
        eSum += e * e;
        cSum += c * c;
      }
    }
    if (cz) {
      const res = cz.frame(t, Math.sqrt(eSum / FRAME), 10 * Math.log10(Math.max(cSum / FRAME, 1e-10)));
      if (res > 0) for (let j = 0; j < FRAME; j++) buf[j] += res * cz.noise();
    }
    const sources = plays.find((p) => p.s <= t && t < p.e) ?? null;
    const playing = sources !== null || t < mutedUntil;
    const clip = sources !== null && sources.k < 0;
    const canCut = o.barge && !clip && (o.mic.anchored ? o.mic.anchored() : true);
    const mic = frameDb(buf);
    if (trace) trace.push({ t, mic, echo: 10 * Math.log10(Math.max(eSum / FRAME, 1e-10)), cust: 10 * Math.log10(Math.max(cSum / FRAME, 1e-10)) });
    const step = o.mic.frame(mic, playing, clip, canCut, playing ? o.ref.at(t / 1000) : null, playing ? (o.ref.raw?.(t / 1000) ?? null) : null);
    if (step.kind !== "none") log.push({ t, step, level: o.mic.level(), epoch: o.mic.epoch ? o.mic.epoch() : null });
    if (step.kind === "bargeHeard" || step.kind === "bargeDropped") {
      const b = barges[barges.length - 1];
      if (!b || b.verdict !== "held") throw new Error(`${step.kind} at ${t} ms with no held barge`);
      b.verdict = step.kind === "bargeHeard" ? "heard" : "dropped";
      b.verdictAt = t;
      b.own = step.own ?? null;
      b.echo = step.echo ?? null;
    }
    if (step.kind === "barge") {
      const back = step.back ?? 0;
      const p = sources ?? last;
      const held = checked && step.hold !== false;
      barges.push({ t, back, sentFrom: t - 40 * back, play: p ? p.k : -2, verdict: held ? "held" : checked ? "heard" : "sent", verdictAt: held ? null : t, own: held ? null : (step.own ?? null), echo: null });
      if (sources) {
        sources.e = t;
        sources.cut = true;
      }
      o.ref.clear();
      mutedUntil = 0;
      if (next < o.replies.length) nextAt = t + o.gapMs;
    }
  }
  return { plays: plays.map(({ k, s, e, cut }) => ({ k, s, e, cut })), barges, log, trace, placed: placed.map(({ k, t }) => ({ k, t })), bargeLog: checked ? o.mic.bargeLog!() : null, anchorLevel, anchored };
}
