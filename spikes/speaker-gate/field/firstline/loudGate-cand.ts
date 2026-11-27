// The loudness gate behind VOICE_INPUT=open (ADR-014): it decides from each 40 ms microphone frame's level whether
// the person at the phone is talking, so the microphone needs no press. Pure logic, no browser API; useLiveVoice
// feeds it through src/lib/voice/openMic.ts, which turns its opening and closing into the hold machinery's press and
// release.
//
// Copied from the speaker-gate bench (spikes/speaker-gate/candidates/l1-loud/gate.ts with its PICK settings, 11-27),
// keeping only what that pick uses. Chosen offline on 64 multi-turn mixes with a neighbour 10 dB quieter than the
// customer: the gate was open for about 20% of the time the neighbour talked alone (the bench's earlier rule 72%),
// and no customer sentence was cut in two (spikes/speaker-gate/README.md, candidates/l1-loud/README.md "The pick").
// With a neighbour as loud as the customer it removes nothing; that is what hold to talk is for.
//
// - Speech: a frame at least 10 dB over the room floor; the floor falls at once and rises 1 dB/s (WebRTC AGC2).
// - The level: the loudest 0.6 s of the first turn the gate opened for (the 75th percentile of each 0.6 s of a run of
//   speech, never louder than the 0.6 s before it, so a bang cannot set it). Until then the loudest such run in the
//   last 5 s, so the first speaker is always heard. After it, accepted speech within 3 dB of the level moves it
//   0.5 dB per 0.6 s, both ways, so a neighbour heard in an overlap cannot drag it down; accepted speech more than
//   3 dB louder (0.6 s of it, after the 0.6 s before) lifts it to that level at once, mid-turn and inside a capped
//   turn too (the bench's anchorRise, I-471: a neighbour who spoke first in a turn of their own otherwise kept the
//   level and every later neighbour turn passed; kibo-fd's f0012: a rise that waited for an uncapped close never came
//   while a neighbour talked non-stop). The bar moves with it, so the quieter neighbour falls under it and the turn
//   ends 1 s after the louder voice stops. The cost: a louder passer-by lifts it too, and the customer then gets the
//   hint to hold the button. A hold re-anchors it (anchorTo).
// - The bar: 6 dB under the level, never under the floor + 6 dB. Opens on 2 near frames of the last 3, from 0.2 s
//   before the first (or from where the run that set a new level began); closes 1 s after the last near frame, or
//   after 10 s open (a turn cap: at 0 dB the talk never pauses), and then opens again at once if the talk goes on.

const FRAME_MS = 40;
const DEPTH_DB = 6;
const HANG_MS = 1000;
const PRE_ROLL_MS = 200;
const COMMIT_MS = 600;
const RECENT_MS = 5000;
const MIN_OVER_FLOOR_DB = 6;
const FLOOR_RISE_DB_PER_S = 1;
const SPEECH_OVER_FLOOR_DB = 10;
/** Longer than any customer sentence on the bench (8.9 s) plus the pre-roll and the hang-over. */
export const MAX_TURN_MS = 10_000;
const LEARN_WITHIN_DB = 3;
const LEARN_DB_PER_CHUNK = 0.5;

/** Where an anchored turn that opens on a run already under way starts: "run", at the start of that run (the bench's
 *  pick), or "near", at its first frame over the bar (the bench's reachBack "near": a neighbour's lead-in is not sent,
 *  so Live hears the customer's short answers; chosen for the field build by kibo-59 11-27). The one switch. */
export const REACH_BACK: "run" | "near" = "near";

const COMMIT = COMMIT_MS / FRAME_MS;
const HANG = HANG_MS / FRAME_MS;

/** A frame's level in dBFS (samples in -1..1). */
export function frameDb(x: Float32Array): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return 10 * Math.log10(Math.max(s / Math.max(1, x.length), 1e-10));
}

function p75(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length * 0.75)];
}

/** The loudest 0.6 s of a run of levels, each 0.6 s no louder than the one before (the gate's own rule). */
function runLevel(levels: number[]): number | null {
  let best: number | null = null;
  let prev: number | null = null;
  for (let i = COMMIT; i <= levels.length; i += COMMIT) {
    const chunk = p75(levels.slice(i - COMMIT, i));
    const v = prev === null ? chunk : Math.min(chunk, prev);
    prev = chunk;
    best = best === null ? v : Math.max(best, v);
  }
  return best;
}

/** Scratch candidates (kibo-fd, 11-27), all off by default so the gate equals loudGate.ts.
 *  ambientMargin (A): frames heard while deaf before the first pushed frame (the greeting clip) set an ambient level
 *    (the loudest 0.6 s of their speech, p75, as runLevel); until a turn anchors, the bar is at least ambient + margin.
 *  leadSettleMs (B): talk already under way when the clip ends cannot open or set the level until it pauses 0.5 s;
 *    for this long after the clip no turn opens; then the loudest run heard since (not the excluded talk) anchors. */
export interface CandOpts {
  ambientMargin?: number | null;
  leadSettleMs?: number | null;
  /** F: the clip's frames also feed the gate's room floor, so it does not start on the first pushed frame (which is
   *  speech when someone talks as the clip ends). */
  floorFromClip?: boolean;
  /** N: until a turn anchors, a turn starts at its first frame over the bar (minus the pre-roll), not at the start of
   *  the run it belongs to, so a neighbour's talk running into the customer's is not sent. */
  nearFirst?: boolean;
}

export function loudGate(reachBack: "run" | "near" = REACH_BACK, o: CandOpts = {}) {
  let ambFloor: number | null = null;
  const amb: number[] = [];
  let ambient: number | null = null;
  let lastDeafSpeech = -Infinity;
  let deafEnd = -Infinity;
  let excluded = false;
  let pauseFrames = 0;
  let settled = o.leadSettleMs == null;
  let firstPush = true;
  const leadRuns: number[] = [];
  let k = 0;
  let floor: number | null = null;
  /** Runs of speech before the level is anchored: their level and when they last spoke. */
  const runs: { level: number; at: number }[] = [];
  let level: number | null = null;
  let run: number[] = [];
  let runStart = 0;
  let prevChunk: number | null = null;
  let near: boolean[] = [];
  let open = false;
  let start = 0;
  let lastNearEnd = 0;
  let hang = 0;
  const closed: [number, number][] = [];
  /** The customer's level once known, and the loudest chunk of the first turn while it lasts. */
  let anchored: number | null = null;
  let firstTurnMax: number | null = null;
  let under = false;
  /** The last turn was ended by the cap, and the open turn began straight out of such a one. */
  let capped = false;
  let fromCap = false;
  /** How many times the anchor was lifted or re-anchored. */
  let epoch = 0;

  function closeTurn(seg: [number, number], byCap = false) {
    closed.push(seg);
    open = false;
    capped = byCap;
    if (anchored === null && firstTurnMax !== null) anchored = firstTurnMax;
  }

  /** Updates the floor and the level; returns whether the frame is speech. */
  function track(e: number, t: number): boolean {
    floor = floor === null || e < floor ? e : floor + Math.min(e - floor, (FLOOR_RISE_DB_PER_S * FRAME_MS) / 1000);
    const speech = e >= floor + SPEECH_OVER_FLOOR_DB;
    if (speech) {
      if (!run.length) {
        runStart = t;
        prevChunk = null;
      }
      run.push(e);
    } else run = [];
    if (run.length >= COMMIT && run.length % COMMIT === 0) {
      const chunk = p75(run.slice(-COMMIT));
      const v = prevChunk === null ? chunk : Math.min(chunk, prevChunk);
      runs.push({ level: v, at: t });
      prevChunk = chunk;
      if (open) {
        if (anchored === null) firstTurnMax = Math.max(firstTurnMax ?? -Infinity, v);
        else if (Math.abs(v - anchored) <= LEARN_WITHIN_DB) anchored += Math.max(-LEARN_DB_PER_CHUNK, Math.min(LEARN_DB_PER_CHUNK, v - anchored));
        else if (v > anchored) {
          anchored = v;
          epoch++;
        }
      }
    }
    while (runs.length && t - runs[0].at > RECENT_MS) runs.shift();
    level = anchored ?? (runs.length ? Math.max(...runs.map((r) => r.level)) : null);
    return speech;
  }

  function push(e: number): boolean {
    const t = k * FRAME_MS;
    if (firstPush) {
      firstPush = false;
      if (o.ambientMargin != null && amb.length >= 5) {
        const v = runLevel(amb);
        ambient = v ?? p75(amb);
      }
      excluded = o.leadSettleMs != null && deafEnd - lastDeafSpeech <= 500;
    }
    const nRunsBefore = runs.length;
    const speech = track(e, t);
    if (excluded) {
      pauseFrames = speech ? 0 : pauseFrames + 1;
      if (pauseFrames * FRAME_MS >= 500) excluded = false;
    } else if (o.leadSettleMs != null && !settled && runs.length > nRunsBefore) leadRuns.push(runs[runs.length - 1].level);
    if (!settled && t >= o.leadSettleMs!) {
      settled = true;
      if (anchored === null && leadRuns.length) {
        anchored = Math.max(...leadRuns);
        level = anchored;
      }
    }
    let bar = Math.max(floor! + MIN_OVER_FLOOR_DB, level === null ? -Infinity : level - DEPTH_DB);
    if (anchored === null && ambient !== null) bar = Math.max(bar, ambient + o.ambientMargin!);
    const isNear = speech && e >= bar && !excluded && settled;
    near.push(isNear);
    if (near.length > 3) near.shift();
    if (isNear) lastNearEnd = t + FRAME_MS;
    if (!open && isNear && near.filter(Boolean).length >= 2) {
      open = true;
      const firstNear = t - FRAME_MS * (near.length - 1 - near.indexOf(true));
      const prevEnd = closed.length ? closed[closed.length - 1][1] : 0;
      // When a run's own level just lowered the bar, its earlier frames belong to the same talker: reach back.
      const reach = run.length >= COMMIT && !(reachBack === "near" && anchored !== null) && !(o.nearFirst && anchored === null);
      const from = reach ? Math.min(firstNear, runStart) : firstNear;
      start = Math.max(prevEnd, from - PRE_ROLL_MS, 0);
      fromCap = capped && start - prevEnd < HANG_MS;
      hang = HANG;
    } else if (open) {
      if (isNear) hang = HANG;
      else hang--;
      if (hang <= 0) closeTurn([start, lastNearEnd + HANG_MS]);
      // The cap: this frame closes the turn; the next near frame opens a new one from here.
      else if (t + FRAME_MS - start >= MAX_TURN_MS) closeTurn([start, t + FRAME_MS], true);
    }
    under = speech && !isNear && !open;
    k++;
    return open;
  }

  return {
    /** One frame's level in dBFS; returns whether the gate is open after it. */
    push,
    /** One microphone frame of samples; returns whether the gate is open after it. */
    pushFrame: (x: Float32Array) => push(frameDb(x)),
    get isOpen() {
      return open;
    },
    /** The level is the customer's (their first turn, or a hold), not only the loudest recent talker. */
    get anchored() {
      return anchored !== null;
    },
    /** How many times the level changed hands: a louder turn lifted it, or a hold re-anchored it. A turn let in before
     *  the latest change is not taken as the customer's (heard.ts). */
    get epoch() {
      return epoch;
    },
    /** The open turn began straight out of one the cap ended: the same stretch of talk, whoever's it is. */
    get fromCap() {
      return fromCap;
    },
    /** The last frame was speech the gate kept out: someone talked under the bar. */
    get under() {
      return under;
    },
    /** Ends an open turn now (the AI began to answer, or a finger took over); the next turn needs new speech. */
    interrupt() {
      if (open) closeTurn([start, Math.max(k * FRAME_MS, start + FRAME_MS)]);
      near = [];
      run = [];
      hang = 0;
    },
    /** The levels of a hold (the person's own speech, by their press) set the level; under 0.6 s changes nothing. */
    anchorTo(levels: number[]) {
      const v = runLevel(levels);
      if (v === null) return;
      anchored = v;
      level = v;
      epoch++;
    },
    level: () => level,
    /** A frame heard while deaf (the clip or a reply). Only the frames before the first pushed one count. */
    deafFrame(e: number, wallMs: number) {
      if (!firstPush) return;
      ambFloor = ambFloor === null || e < ambFloor ? e : ambFloor + Math.min(e - ambFloor, (FLOOR_RISE_DB_PER_S * FRAME_MS) / 1000);
      if (o.floorFromClip) floor = floor === null || e < floor ? e : floor + Math.min(e - floor, (FLOOR_RISE_DB_PER_S * FRAME_MS) / 1000);
      if (e >= ambFloor + SPEECH_OVER_FLOOR_DB) {
        amb.push(e);
        lastDeafSpeech = wallMs + FRAME_MS;
      }
      deafEnd = wallMs + FRAME_MS;
    },
    ambient: () => ambient,
    closedSegments: () => [...closed],
    /** Closed turns and the open one up to now, in ms from the first frame. */
    segments: (): [number, number][] => (open ? [...closed, [start, Math.max(k * FRAME_MS, lastNearEnd + HANG_MS)]] : [...closed]),
  };
}
