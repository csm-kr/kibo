// The phone's barge-in loop, offline: useLiveVoice.ts listen() (cd8ca90 on feat/field-open) around a build's own
// openMic() and playRef(), fed 40 ms frames of a rebuilt microphone signal on one clock (the AudioContext's, ms).
// - deaf: a source plays (from its start to its end or the cut) or the 300 ms mute tail after a natural end runs;
//   a cut drops the tail (cutIn: mutedUntil = 0).
// - clip: the greeting clip plays. barge: the switch on, no clip, the gate anchored (where the build has anchored();
//   d547451 has none and checks the anchor inside openMic). ref: playRef.at(frame end) while deaf, else null.
// - Every source is added to the reference when it starts (playBuffer); a cut clears it (stopPlayback).
// - The microphone hears the room and the customer as they are, and each source's echo D ms late; after a cut only
//   what had played reaches it.
import { FRAME, SR } from "../firstline/mix";

export interface Mic {
  frame(db: number, deaf: boolean, clip?: boolean, barge?: boolean, ref?: number | null): { kind: string; back?: number };
  level(): number | null;
  anchored?(): boolean;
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
}
export interface Result {
  plays: Play[];
  barges: Barge[];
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
  const begin = (k: number, s: number) => {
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
    const live = plays.filter((p) => a + FRAME > p.at && a < p.at + (p.cut ? ms2i(p.e - p.s) : p.v.echo.length));
    for (let j = 0; j < FRAME; j++) {
      const i = a + j;
      let x = o.room[i] ?? 0;
      let echoing = false;
      for (const p of live) {
        const n = i - p.at;
        const limit = p.cut ? ms2i(p.e - p.s) : p.v.echo.length;
        if (n >= 0 && n < limit) {
          x += p.gain * p.v.echo[n];
          echoing = true;
        }
      }
      x += (o.cust[i] ?? 0) * (echoing ? duck : 1);
      buf[j] = x;
    }
    const sources = plays.find((p) => p.s <= t && t < p.e) ?? null;
    const playing = sources !== null || t < mutedUntil;
    const clip = sources !== null && sources.k < 0;
    const canCut = o.barge && !clip && (o.mic.anchored ? o.mic.anchored() : true);
    const step = o.mic.frame(frameDb(buf), playing, clip, canCut, playing ? o.ref.at(t / 1000) : null);
    if (step.kind === "barge") {
      const back = step.back ?? 0;
      const p = sources ?? last;
      barges.push({ t, back, sentFrom: t - 40 * back, play: p ? p.k : -2 });
      if (sources) {
        sources.e = t;
        sources.cut = true;
      }
      o.ref.clear();
      mutedUntil = 0;
      if (next < o.replies.length) nextAt = t + o.gapMs;
    }
  }
  return { plays: plays.map(({ k, s, e, cut }) => ({ k, s, e, cut })), barges, anchorLevel, anchored };
}
