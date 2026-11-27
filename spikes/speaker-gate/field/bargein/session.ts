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

export interface Step {
  kind: string;
  back?: number;
  hold?: boolean;
  own?: boolean;
  echo?: boolean;
}
export interface Mic {
  frame(db: number, deaf: boolean, clip?: boolean, barge?: boolean, ref?: number | null): Step;
  level(): number | null;
  anchored?(): boolean;
  epoch?(): number;
  bargeLog?(): { echo: number; unknown?: number; off: boolean };
}
export interface Ref {
  add(at: number, samples: Float32Array, rate: number): void;
  clear(): void;
  at(t: number): number | null;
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
          const v = decay === 1 ? p.gain * p.v.echo[n] : p.gain * (n < p.v.echo.length ? p.v.echo[n] : 0) * decay;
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
      if (trace) {
        eSum += e * e;
        cSum += c * c;
      }
    }
    const sources = plays.find((p) => p.s <= t && t < p.e) ?? null;
    const playing = sources !== null || t < mutedUntil;
    const clip = sources !== null && sources.k < 0;
    const canCut = o.barge && !clip && (o.mic.anchored ? o.mic.anchored() : true);
    const mic = frameDb(buf);
    if (trace) trace.push({ t, mic, echo: 10 * Math.log10(Math.max(eSum / FRAME, 1e-10)), cust: 10 * Math.log10(Math.max(cSum / FRAME, 1e-10)) });
    const step = o.mic.frame(mic, playing, clip, canCut, playing ? o.ref.at(t / 1000) : null);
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
