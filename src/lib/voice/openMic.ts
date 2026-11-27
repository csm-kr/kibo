import { SHORT_HOLD_MS } from "./hold";
import { DEPTH_DB, loudGate, SPEECH_OVER_FLOOR_DB } from "./loudGate";

// VOICE_INPUT=open (ADR-014): the loudness gate (loudGate.ts) stands in for the finger. useLiveVoice gives it every
// microphone frame's level and turns its steps into what a hold does: "open" is a press, whose words reach back
// `back` frames to where the person began (the phone keeps the last LOOK_BACK_FRAMES frames); "close" is a release,
// which tells Live the audio ended. Pure, so the rules below are tested without a browser.
//
// - While the phone's voice plays, a reply is under way, or just after (`deaf`), the gate hears nothing: the greeting
//   clip and KIBO's replies come out of the speaker into the microphone, and must neither open a turn nor become the
//   customer's level. This is the existing half-duplex rule, held for the whole reply. Only the greeting clip's frames
//   (`clip`, and the deaf frames straight after it) reach the gate, as the room: the customer is listening then, so
//   until a turn anchors the bar sits over any talk heard there (loudGate.ts hearClip).
// - A finger always wins: a press stops the gate, and the held speech becomes the customer's level, so a quiet
//   customer, or one whose first turn was a neighbour's, is heard from then on.
// - About 3 s of speech under the bar with no turn opened: one hint to hold the button (also after a louder passer-by
//   lifted the level over the customer, loudGate.ts).
// - Barge-in (I-474; owner 11-27: "it must listen while it speaks"): the phone holds exactly what KIBO plays
//   (playRef.ts), so while it plays, a frame is judged against it. `coupling` is how far the microphone sits from what
//   played (mic dB - reference dB), learnt as the median over KIBO's voiced frames (not the first of each stretch), the greeting clip's included,
//   across replies: low with good echo cancellation, high with poor. A frame is the customer over KIBO when it is
//   BARGE_OVER_REF_DB over the reference + coupling and within BARGE_UNDER_ANCHOR_DB of the customer's anchored level
//   (so a neighbour under the bar never cuts KIBO off); BARGE_NEED of the last BARGE_WINDOW frames (0.32 s of speech
//   within 0.6 s) cut
//   in where the hook allows it (`barge`: connected or ordering, not the greeting clip, not a hold, the switch on): the
//   hook stops KIBO as a press does, and the turn opens reaching back to the run's first frame. Until the coupling is
//   known it is taken as COUPLING_DEFAULT_DB (the echo as loud as what played), which keeps the bar over any customer;
//   a phone whose echo stays that loud never cuts in (today's half-duplex). Before a first turn has anchored there is
//   no customer level, so no cut-in. Nothing heard while KIBO plays moves the level, the floor or the epoch. In KIBO's
//   pauses (nothing playing, past the mute tail) the hook lets the gate hear as usual (useLiveVoice listen).
// - `epoch()`: how many times the level changed hands. useLiveVoice tells heard.ts the epoch each turn ended in, and a
//   turn that ended before the latest change does not count as the customer's.

/** How many frames the phone keeps for the look-back (1.2 s): the gate reaches back at most about 0.8 s. */
export const LOOK_BACK_FRAMES = 30;
/** Speech kept out for this long, counted while no turn opens: the screen suggests holding the button. */
export const QUIET_HINT_MS = 3000;
const FRAME_MS = 40;
/** Barge-in: how many of the last BARGE_WINDOW frames must be over the bar. Real speech dips between syllables: on the
 *  rehearsal clips at the customer's level, 8 of 15 fire 0.44-0.6 s into the line, 12 of 15 not before 4 s. */
export const BARGE_WINDOW = 15;
export const BARGE_NEED = 8;
/** How far over KIBO's own voice (the reference + the coupling) the customer must be. */
export const BARGE_OVER_REF_DB = 8;
/** And at least the customer's anchored level less this: the gate's own bar (DEPTH_DB), so a voice it keeps out (a
 *  neighbour 10 dB under) never cuts KIBO off. At 3 dB, 12 of 15 frames of the customer's own order line never got
 *  there (the anchor is the loud part of their speech). */
export const BARGE_UNDER_ANCHOR_DB = 6;

/** Whether the per-turn level rule below decides `own`. Off (kibo-59 11-27, after kibo-fd's verdict): it fails bar T,
 *  refusing the customer's own yes on Live even alone, and no member of its family passes; off, `own` is what it was
 *  at 540a1f1 (the turn opened at the customer's anchored level, not running on out of the cap). Kept, switched, for
 *  kibo-fd's bench and VOICE_GATE_LOG. */
export const OWN_RULE = false;

/** I-517 (P0: on Live a neighbour's "네, 결제해 주세요" 10 dB under the customer paid, since every gate turn after
 *  anchoring counted as the customer's). A turn is the customer's (`own`, heard.ts and the server's confirm guard) only
 *  if, of the speech frames that went up in it, at least OWN_SHARE and at least OWN_MIN_FRAMES sit within
 *  OWN_UNDER_ANCHOR_DB of the reference anchor (the barge cut's margin); judged when the turn closes. A neighbour's loud
 *  syllables open the gate but are few in their own line; the customer's yes is mostly at their level, a bare "네"
 *  too. It cannot refuse a turn the customer's own words dominate with a neighbour's yes inside it (the words check
 *  must), nor a neighbour as loud as the customer (hold to talk). */
export const OWN_UNDER_ANCHOR_DB = BARGE_UNDER_ANCHOR_DB;
export const OWN_SHARE = 0.4;
export const OWN_MIN_FRAMES = 4;
/** What a turn's level is judged against: "current", the anchor now; "highest", the highest it has been since it last
 *  changed hands (a lift or a hold), so the anchor's downward learning over an order does not loosen the test. The one
 *  switch (kibo-59 11-27: kibo-fd judges both offline). */
export const OWN_REFERENCE: "current" | "highest" = "current";
/** Frames the phone keeps for a turn's verdict: a held cut's look-back plus its check. */
const TURN_RING_FRAMES = 2 * LOOK_BACK_FRAMES;
/** After a real hold (the finger's own frames, at least SHORT_HOLD_MS, with at least HOLD_SPEECH_FRAMES of speech:
 *  REVIEW-1b, a tap or a silent hold is not one), the gate stays shut until the reply begins (kibo-59 11-27: nothing a
 *  neighbour says between the release and the reply joins the held yes), for at most this long, the hook's wait for an
 *  answer (useLiveVoice ANSWER_WAIT_MS), or until the phone shows ready (reopen). */
export const SHUT_AFTER_HOLD_MS = 5000;
export const HOLD_SPEECH_FRAMES = 4;
/** The coupling until it is learnt: the echo as loud as what played, which keeps barge-in off. */
export const COUPLING_DEFAULT_DB = 0;
/** KIBO's voiced frames needed before the coupling counts as learnt (about 0.5 s), and how many are kept (10 s). */
export const COUPLING_MIN_FRAMES = 12;
const COUPLING_FRAMES = 250;
/** A reference frame this loud is KIBO speaking (Live's voice sits around -20 to -30 dBFS), not a pause. */
const VOICED_REF_DB = -50;
/** The turn starts this many frames before the first frame over the bar (0.2 s, the gate's pre-roll). */
const BARGE_PRE_ROLL = 5;

/** The coupling's quantile. The median: a neighbour talking through KIBO's reply sits in it too, and a higher quantile
 *  learnt the neighbour, not the echo, and held the bar over the customer (offline replay of the Live condition: cut
 *  0.6-4.8 s late at the 75th percentile). */
const COUPLING_QUANTILE = 0.5;
/** The first frames of a playback stretch are not learnt: the echo has not arrived yet (up to ECHO_LAG_MAX_MS), and
 *  those low frames pulled the median under the echo (echo alone cut in at 0 dB coupling, 240 ms delay). */
const COUPLING_SKIP_FRAMES = 8;
/** The customer's run, for the look-back: frames within this of their anchored level, with gaps up to RUN_GAP_FRAMES. */
const RUN_UNDER_ANCHOR_DB = 12;
const RUN_GAP_FRAMES = 6;
/** A line lost under KIBO's voice (I-485): frames like the customer's (within BARGE_UNDER_ANCHOR_DB of the anchor and
 *  BARGE_OVER_REF_DB over KIBO's own voice, what a cut needs) heard while the phone could not take them, with gaps up to
 *  LOST_QUIET_FRAMES; once LOST_MIN_FRAMES (0.32 s, more than a cough) are followed by that much quiet, the screen
 *  asks for the line again. It decides no cut: barge-in is unchanged. */
const LOST_MIN_FRAMES = 8;
const LOST_QUIET_FRAMES = 12;
/** The check after a cut (kibo-fd's offline judge of cd8ca90: echo that rose after the coupling was learnt cut every
 *  later reply). KIBO's echo dies within the speaker path's delay once it stops; a person talks on. The first
 *  ECHO_TAIL_FRAMES after the cut (280 ms, over ECHO_LAG_MAX_MS) are the echo's tail and prove nothing; then
 *  PERSON_FRAMES of the next CHECK_FRAMES at the customer's bar keep the turn, else it is dropped. The check runs to
 *  the look-back's length (1.2 s): at 0.6 s it fell in the pause between two of the customer's sentences, dropped the
 *  first, and the gate sent the rest as a new turn (kibo-fd's judge of c679531: a wrong cart). */
const ECHO_TAIL_FRAMES = 7;
const CHECK_FRAMES = LOOK_BACK_FRAMES - ECHO_TAIL_FRAMES;
const PERSON_FRAMES = 2;
/** A cut looks like KIBO's own echo, risen since the coupling was learnt, when the median (mic dB - reference dB) of
 *  its playback stretch is this far over the coupling: after a rise every voiced frame of the stretch sits high, the
 *  ones before the customer's run as well, while a customer over a normal echo leaves the frames before them at the
 *  coupling (kibo-fd 11-27; it replaced a timing rule that missed echo rising after one of KIBO's pauses). Only such a
 *  cut is held for the check; any other goes up at once, with its start, as a press would. */
const ECHO_RISE_DB = 3;
/** The stretch frames needed to judge the rise. */
const ECHO_RISE_MIN_FRAMES = 4;
/** Barge-in turns itself off for the order after this many cuts found to be echo. */
export const ECHO_CUTS_OFF = 2;

function quantile(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}

/** What a turn was judged on (I-517), for the rehearsal's gate log: the reference anchor and bar (null before
 *  anchoring), each frame's dB from the turn's first frame that went up, and how many were speech and near. */
export type TurnLevels = { anchor: number | null; bar: number | null; frames: number[]; speech: number; near: number };
/** `own` on a close: the turn was the customer's (heard.ts; the server's confirm guard). On an opening (open, barge,
 *  bargeHeard): with OWN_RULE off, the verdict already, which the close repeats; with it on, null until the close. */
export type MicStep =
  | { kind: "none" }
  | { kind: "open"; back: number; own: boolean | null }
  | { kind: "close"; own: boolean; turn: TurnLevels }
  | { kind: "hint" }
  /** Barge-in: stop KIBO; `back` reaches into the frames heard while deaf. `hold`: the cut looks like KIBO's risen
   *  echo, so nothing goes up until the check after it; else the turn opens now as "open" does. */
  | { kind: "barge"; back: number; hold: boolean; own: boolean | null }
  /** The check after a held cut: the customer talked on, so the held turn goes up and stays open as "open" does. */
  | { kind: "bargeHeard"; own: boolean | null }
  /** The held cut is dropped. `echo`: its sound ended with KIBO, so it was KIBO's echo (relearnt); false: KIBO began
   *  to play again before the check ended. */
  | { kind: "bargeDropped"; echo: boolean }
  /** The customer said something while KIBO spoke that neither cut in nor went up (I-485). */
  | { kind: "lost" };
const NONE: MicStep = { kind: "none" };
/** Barge-in in this order: cuts that went up (the customer), cuts found to be echo, and whether it turned itself off. */
export type BargeLog = { heard: number; echo: number; off: boolean };

/** The own rule's switches, for kibo-fd's offline judging without a patch (spikes/neighbour-yes/rule.mts). */
export type OwnRules = { ownRule: boolean; ownReference: "current" | "highest"; ownShare: number };
export function openMic(rules: OwnRules = { ownRule: OWN_RULE, ownReference: OWN_REFERENCE, ownShare: OWN_SHARE }) {
  const g = loudGate();
  /** The last frames' levels and whether each was speech, for the turn a step opens. */
  const ring: { db: number; speech: boolean }[] = [];
  /** The open turn's frames, and what it was when it opened (no level yet, or running on out of the cap). */
  let turn: { frames: { db: number; speech: boolean }[]; anchored: boolean; fromCap: boolean } | null = null;
  /** The highest the anchor has been since it last changed hands, and the epoch that was in. */
  let highest: number | null = null;
  let highestEpoch = -1;
  /** Frames the gate has heard. */
  let heard = 0;
  let held = false;
  /** Frames left with the gate shut after a hold (SHUT_AFTER_HOLD_MS), counted while the phone is not deaf. */
  let shut = 0;
  let heldLevels: number[] = [];
  let underMs = 0;
  let hinted = false;
  /** The greeting clip plays, or the deaf frames run on straight after it (its mute tail). */
  let inClip = false;
  /** Barge-in: the last frame was deaf; frames heard since KIBO began playing; whether each of the last was over. */
  let wasDeaf = false;
  let playing = 0;
  let over: boolean[] = [];
  /** Where the customer's current run began (frames since playback began), and frames since it last spoke. */
  let runFirst = -1;
  let runGap = 0;
  /** A line being lost: its customer-like frames so far, and frames since the last. */
  let lost = 0;
  let lostQuiet = 0;
  /** KIBO's frames in `stretch` before the line being lost began, and whether this playback stretch reported one. */
  let lostFrom = 0;
  let lostTold = false;
  /** mic dB - reference dB on KIBO's voiced frames, across replies (the newest COUPLING_FRAMES). */
  const coupling: number[] = [];
  /** The same for this playback stretch, the customer's frames included: what an echo verdict relearns from. */
  let stretch: number[] = [];
  /** The check after a cut: the frames heard since, how many reached the customer's bar after the echo's tail. */
  let check: { levels: number[]; voiced: number; back: number } | null = null;
  const log: BargeLog = { heard: 0, echo: 0, off: false };

  const couplingDb = () => (coupling.length >= COUPLING_MIN_FRAMES ? quantile(coupling, COUPLING_QUANTILE) : COUPLING_DEFAULT_DB);

  /** A turn opens with the last `back` frames (the one just heard included), which go up with it; its `own` now
   *  (OWN_RULE off), or null (on: judged at the close). */
  function startTurn(back: number): boolean | null {
    turn = { frames: ring.slice(-back), anchored: g.anchored, fromCap: g.fromCap };
    return rules.ownRule ? null : g.anchored && !g.fromCap;
  }
  /** The open turn ends: whether it was the customer's, and what that was judged on. */
  function judge(): { own: boolean; turn: TurnLevels } {
    const t = turn;
    turn = null;
    const anchor = !g.anchored ? null : rules.ownReference === "highest" ? highest : g.level();
    const bar = anchor === null ? null : anchor - OWN_UNDER_ANCHOR_DB;
    const frames = t?.frames ?? [];
    const speech = frames.filter((f) => f.speech);
    const near = bar === null ? 0 : speech.filter((f) => f.db >= bar).length;
    const opened = t !== null && t.anchored && !t.fromCap;
    const own = rules.ownRule ? opened && near >= OWN_MIN_FRAMES && near >= rules.ownShare * speech.length : opened;
    return { own, turn: { anchor, bar, frames: frames.map((f) => f.db), speech: speech.length, near } };
  }

  /** Counts a frame toward a line being lost; "lost" once the line has ended (I-485). */
  function lostFrame(personLike: boolean, before: number): MicStep {
    if (personLike) {
      if (lost === 0) lostFrom = before;
      lost++;
      lostQuiet = 0;
      return NONE;
    }
    if (lost === 0 || ++lostQuiet < LOST_QUIET_FRAMES) return NONE;
    const was = lost;
    lost = 0;
    lostQuiet = 0;
    if (was < LOST_MIN_FRAMES || lostTold) return NONE;
    // KIBO's echo, risen since the coupling was learnt, passes the same level tests (kibo-fd's bench, 11-27: after a
    // +10 dB jump, 2-4 false reports per reply with barge-in off). As at a cut, KIBO's frames before the line tell:
    // risen echo leaves them high too, a person leaves them at the coupling. Fewer than ECHO_RISE_MIN_FRAMES: nothing
    // is reported, since risen echo is person-like from KIBO's first frames (a line said as KIBO begins gets no note,
    // a known cost). Not the frames after the line: KIBO's pause sits far under the coupling there (the reference's
    // look-back lingers) and hid the rise (kibo-fd's dump of bd430f5). One report per reply at most.
    const kibo = stretch.slice(0, lostFrom);
    if (kibo.length < ECHO_RISE_MIN_FRAMES || quantile(kibo, 0.5) - couplingDb() >= ECHO_RISE_DB) return NONE;
    lostTold = true;
    return { kind: "lost" };
  }

  /** One frame while KIBO plays: learns the coupling, and returns a barge step when the customer talks over KIBO. */
  function playFrame(db: number, ref: number | null, barge: boolean): MicStep {
    playing++;
    // KIBO's frames so far, before this one: a line that begins now is judged by these (lostFrame).
    const before = stretch.length;
    const anchor = g.anchored ? g.level() : null;
    if (anchor !== null && db >= anchor - RUN_UNDER_ANCHOR_DB) {
      if (runFirst < 0) runFirst = playing;
      runGap = 0;
    } else if (runFirst >= 0 && ++runGap > RUN_GAP_FRAMES) runFirst = -1;
    const personLike = anchor !== null && db >= anchor - BARGE_UNDER_ANCHOR_DB && db >= (ref ?? -Infinity) + couplingDb() + BARGE_OVER_REF_DB;
    const isOver = barge && !log.off && personLike;
    // The customer's frames are not KIBO's echo: they stay out of the coupling.
    if (ref !== null && ref >= VOICED_REF_DB && playing > COUPLING_SKIP_FRAMES) {
      stretch.push(db - ref);
      if (!isOver) {
        coupling.push(db - ref);
        if (coupling.length > COUPLING_FRAMES) coupling.shift();
      }
    }
    over.push(isOver);
    if (over.length > BARGE_WINDOW) over.shift();
    // Once echo has fooled barge-in into turning off, the same test would take echo for a lost line: none is reported.
    if (!barge || over.filter(Boolean).length < BARGE_NEED) return lostFrame(personLike && !log.off, before);
    lost = 0;
    lostQuiet = 0;
    // From the start of the customer's run (their first words, before the bar was reached), else the first frame over.
    const first = runFirst >= 0 ? playing - runFirst + 1 : over.length - over.indexOf(true);
    const back = Math.min(LOOK_BACK_FRAMES, playing, first + BARGE_PRE_ROLL);
    over = [];
    runFirst = -1;
    // Too few frames to tell (a cut in KIBO's first frames of a stretch): taken as echo-like, so it is checked (kibo-fd:
    // judged on 1-3 frames, such cuts went up and 1-4 echo cuts per 9 sessions reached Live).
    const rise = stretch.length >= ECHO_RISE_MIN_FRAMES ? quantile(stretch, 0.5) - couplingDb() : Infinity;
    if (rise < ECHO_RISE_DB) {
      g.openNow(back * FRAME_MS);
      underMs = 0;
      hinted = false;
      log.heard++;
      return { kind: "barge", back, hold: false, own: startTurn(back) };
    }
    check = { levels: [], voiced: 0, back };
    return { kind: "barge", back, hold: true, own: rules.ownRule ? null : false };
  }

  /** One frame after a cut, KIBO silent: nothing reaches the gate until the check ends. */
  function checkFrame(c: NonNullable<typeof check>, db: number): MicStep {
    c.levels.push(db);
    const anchor = g.level();
    if (c.levels.length > ECHO_TAIL_FRAMES && anchor !== null && db >= anchor - BARGE_UNDER_ANCHOR_DB) c.voiced++;
    if (c.voiced >= PERSON_FRAMES) {
      check = null;
      // The turn the gate did not hear begin opens where the customer began, and hears what came since.
      g.openNow((c.back + c.levels.length) * FRAME_MS);
      for (const x of c.levels) g.push(x);
      heard += c.levels.length;
      log.heard++;
      underMs = 0;
      hinted = false;
      return { kind: "bargeHeard", own: startTurn(c.back + c.levels.length) };
    }
    if (c.levels.length < ECHO_TAIL_FRAMES + CHECK_FRAMES) return NONE;
    check = null;
    // KIBO's echo, louder than the coupling learnt: learn it again from this stretch alone (the old frames would hold
    // the median where it was, and every later reply would be cut).
    coupling.length = 0;
    coupling.push(...stretch.slice(-COUPLING_FRAMES));
    log.echo++;
    log.off ||= log.echo >= ECHO_CUTS_OFF;
    return { kind: "bargeDropped", echo: true };
  }

  return {
    /** One microphone frame's level. `deaf`: the phone's voice plays or a reply is under way. `clip`: that voice is the
     *  greeting clip. `barge`: the hook allows a cut-in by voice now (see the barge-in rule above). `ref`: the loudest
     *  KIBO's own voice could be in this frame (playRef.ts), null when nothing plays. */
    frame(db: number, deaf: boolean, clip = false, barge = false, ref: number | null = null): MicStep {
      const floor = g.floor();
      const entry = { db, speech: floor !== null && db >= floor + SPEECH_OVER_FLOOR_DB };
      ring.push(entry);
      if (ring.length > TURN_RING_FRAMES) ring.shift();
      if (g.anchored) {
        const level = g.level()!;
        if (g.epoch !== highestEpoch || highest === null) highest = level;
        else highest = Math.max(highest, level);
        highestEpoch = g.epoch;
      }
      if (deaf && !wasDeaf) {
        playing = 0;
        over = [];
        runFirst = -1;
        runGap = 0;
        stretch = [];
        lost = 0;
        lostQuiet = 0;
        lostTold = false;
      }
      wasDeaf = deaf;
      if (check && !held) {
        if (!deaf) return checkFrame(check, db);
        // KIBO plays again before the check ended: the held turn is dropped, as a sound that proved nothing.
        check = null;
        return { kind: "bargeDropped", echo: false };
      }
      if (held) {
        if (!deaf) heldLevels.push(db);
        return NONE;
      }
      if (shut > 0 && !deaf) {
        shut--;
        return NONE;
      }
      if (deaf) {
        inClip ||= clip;
        if (inClip) g.hearClip(db);
        if (g.isOpen) {
          g.interrupt();
          return { kind: "close", ...judge() };
        }
        return playFrame(db, ref, barge && !inClip);
      }
      inClip = false;
      const was = g.isOpen;
      const open = g.push(db);
      heard++;
      if (open && !was) {
        underMs = 0;
        hinted = false;
        const segs = g.segments();
        const start = segs[segs.length - 1][0];
        const back = Math.min(LOOK_BACK_FRAMES, Math.round((heard * FRAME_MS - start) / FRAME_MS));
        return { kind: "open", back, own: startTurn(back) };
      }
      if (was && !open) return { kind: "close", ...judge() };
      if (open) turn?.frames.push(entry);
      if (g.under) underMs += FRAME_MS;
      if (!hinted && underMs >= QUIET_HINT_MS) {
        hinted = true;
        return { kind: "hint" };
      }
      return NONE;
    },
    /** The AI began a reply: the turn is over (the hold machinery has already ended it). */
    answered(): void {
      g.interrupt();
      turn = null;
      shut = 0;
    },
    /** The finger went down: the gate stops until it comes up. Returns the verdict on a gate turn it cut short (null:
     *  none was open). */
    press(): boolean | null {
      const cut = g.isOpen ? judge().own : null;
      turn = null;
      g.interrupt();
      check = null;
      held = true;
      heldLevels = [];
      underMs = 0;
      hinted = false;
      return cut;
    },
    /** The finger came up: what it held, if it carried speech, is the customer's level from now on. Returns whether it
     *  was a real hold (above), which shuts the gate until the reply begins; any other release leaves a running shut
     *  as it is. */
    release(): boolean {
      if (!held) return false;
      held = false;
      const floor = g.floor();
      // Once anchored, only frames at the customer's level (the gate's bar) count: a silent press while someone else
      // talks is not real (kibo-fd 11-27). Before an anchor, speech over the floor. A real yes that misses this gets
      // no shut, which is 540a1f1's behaviour.
      const level = g.level();
      const over = floor === null ? Infinity : Math.max(floor + SPEECH_OVER_FLOOR_DB, g.anchored && level !== null ? level - DEPTH_DB : -Infinity);
      const speech = heldLevels.filter((db) => db >= over).length;
      const real = heldLevels.length * FRAME_MS >= SHORT_HOLD_MS && speech >= HOLD_SPEECH_FRAMES;
      if (real) shut = Math.round(SHUT_AFTER_HOLD_MS / FRAME_MS);
      // The level moves only to a hold that carried speech (the pre-anchor rule, 10 dB over the floor): a silent press
      // in a quiet room anchored the gate to the room, -20 to -58 dB, and the next voice was taken as the customer's
      // (I-524, kibo-fd 11-27). Not only to a real hold: a quiet customer the gate keeps out is let in by their hold.
      // Stated limit, as 540a1f1: a press held over someone else's speech still anchors to that voice.
      const voiced = floor !== null && heldLevels.filter((db) => db >= floor + SPEECH_OVER_FLOOR_DB).length >= HOLD_SPEECH_FRAMES;
      // From the first spoken frame: press, a pause to think, then "네" read the pause as the level (kibo-fd seqb B2).
      if (voiced) g.anchorTo(heldLevels.slice(heldLevels.findIndex((db) => db >= floor + SPEECH_OVER_FLOOR_DB)));
      heldLevels = [];
      return real;
    },
    /** The phone shows ready: the shut, if any, is over. */
    reopen(): void {
      shut = 0;
    },
    /** The gate is shut after a real hold (the hook keeps no look-back meanwhile). */
    shut: () => shut > 0,
    level: () => g.level(),
    /** A first turn (or a hold) has set the customer's level. */
    anchored: () => g.anchored,
    /** Barge-in's checks after a cut in this voice session, and whether it has turned itself off. */
    bargeLog: () => ({ ...log }),
    epoch: () => g.epoch,
  };
}
