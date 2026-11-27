// Field level gap: reads one phone recording (the customer ordering at arm's length while the place goes on) and says
// how far the other talk sits under the customer and which gate depth to use. Runs the bench gate
// (spikes/speaker-gate/candidates/l1-loud/gate.ts: PICK + reachBack "near" + anchorRise) at depth 6, 5 and 4. No API.
// Scratch tool (kibo-fd, 11-27).
//
//   cd <repo root>; npx tsx <this file> <recording> [--customer 3-9.2,21.2-23.4] [--turns 2] [--clip 0.5-3.4]
//   (from the repo root: the bench imports use the repo's "@/" path alias and its tsx)
//
// <recording>: any file ffmpeg reads (m4a, wav, ...); it is converted to 16 kHz mono 16-bit, as the app hears it.
// A /mic-test recording (src/lib/voice/levelGap.ts on feat/field-open) comes with a JSON of marks of the same base name;
// when it sits beside the recording it gives the greeting clip's span and the times the page asked for the order.
// --customer: when the customer spoke, in seconds. Best: listen and write them down. Without it the marks' order times
//   are used, marked AS ASKED (the cues, not what was heard); without marks the script takes the --turns loudest
//   speech stretches of 1.5 s or more (frames within 6 dB of the recording's 95th percentile, gaps under 0.4 s
//   bridged) as the customer's, and marks the answer PROVISIONAL. On a bench mix at a 9 dB gap a looser version of
//   this guess took neighbour speech for the customer and changed the answer: decide only with --customer.
//   For the TESTING.md layout (20 s customer, 20 s second person, 20 s room) pass --customer 0-20.
// --clip: the greeting clip's span in seconds of recording, as the page started and ended it; else the marks' span,
//   else the file name's -clip-<start>-<end>. Only the marks carry the speaker's output latency.
//
// Measures (40 ms frames, levels in dB of the recording's full scale):
// - customer level: 0.6 s chunks (75th percentile of their frames) centred inside the customer's times; the median of
//   the louder half (pauses dropped).
// - other talk: chunks wholly outside the customer's times (0.3 s margin) and outside the greeting (below). "Loud
//   other talk" = their 90th percentile, "loudest moment" = their maximum, "room" = their median. Gap = customer level
//   minus loud other talk.
// - per depth: the customer's speech sent (customer frames within 15 dB of the customer level that fall inside the
//   gate's segments); other talk sent (frames outside the customer's turns, a turn being the customer's time plus the
//   gate's own 0.2 s lead and 1.0 s tail, and outside the greeting, that are 10 dB or more over the room floor, inside
//   segments); the level the gate learned first and last. The gate is deaf through the greeting, as on the phone.
//
// The greeting (with a clip span). Three windows: the gate's (the span plus the 300 ms mute tail: the frames the
// phone's gate hears as the room, openMic.ts at 676aafa), the playback's (the span shifted by the output latency:
// where the clip's own sound lands in the recording), and both together, kept out of every measure above.
// - The bar: the gate's own estimate from its window (loudGate.ts hearClip at 676aafa, copied below: frames 10 dB
//   over the window's own floor are talk; from 5 of them, the loudest 0.6 s of talk, each 0.6 s no louder than the one
//   before) plus AMBIENT_MARGIN_DB. Under 5 talk frames the phone sets no bar, and the comparison cannot be made.
// - The shift: the 90th percentile of the frames in the gate's window against the same measure from the greeting's
//   end to the customer's first word. Over 2 dB either way is flagged: higher during the greeting = the bar sits too
//   high (the customer can be held out; the app offers hold); lower = too low (the neighbour can go first).
// - The first-sentence answer (spikes/speaker-gate/field/firstline/margins.txt, the replay of 676aafa's gate): a gap
//   over 8.2 dB says the +4 bar (only the 10 dB mixes read that high; at 8 dB no margin kept the first line whole in
//   90% of replays at both timings); otherwise hold to talk. A positive shift over 2 dB is taken off the gap (the bar
//   is that much nearer the customer); a negative one over 2 dB says hold to talk (the bar no longer keeps the
//   neighbour out).
// - Barge-in (kibo-1b's rule): the playback's level, measured as the customer's is, against the customer's order
//   level (spikes/speaker-gate/field/bargein/ replays the rule). Under 8 dB it cut in late or not at all, and a rise
//   in KIBO's echo that left the gap under 8 dB made KIBO cut itself off: keep VOICE_BARGE_IN off. 8 to 18 dB: it
//   works only while the phone stays put (the 10 dB on top is assumed for the phone moving in the hand, not measured;
//   between 8 and 13 dB the replay also cut in late and lost the start of the line). 18 dB or more: go, on a build
//   that passed bargein/. Any talk during the greeting counts as KIBO's voice, so this needs its own recording: the
//   greeting played with nobody talking. The first-sentence answer needs the opposite, someone talking through the
//   greeting.
//
// The depth rule, written before any test run:
// 1. Gap under 6 dB: no depth helps (on the bench, at equal loudness nothing worked, a perfect press included):
//    recommend hold to talk at this spot.
// 2. Depth 6 sends less than 97% of the customer's speech: the customer is too quiet or uneven for the gate here:
//    hold to talk.
// 3. Otherwise a depth is usable when it sends at least 97% of the customer's speech and no less than depth 6 minus
//    1 point, and its last learned level is within 3 dB of the customer level. Take the shallowest usable depth
//    (4, then 5) only if it cuts other talk sent by at least 5 points against depth 6; else depth 6.
// Limits, printed with the answer: one recording, one phone; a voice recorder's automatic gain can narrow the gap the
// app would see; a real customer's level moves more than in one recording.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeWav } from "../bench/audio";
import { frameDb, loudGate, PICK } from "../candidates/l1-loud/gate";

type Span = [number, number];
const RATE = 16000;
const F = 40;
const N = (RATE * F) / 1000;
const CHUNK = 15; // frames: 0.6 s, the gate's own chunk
const DEPTHS = [6, 5, 4];
const AMBIENT_MARGIN_DB = 4; // loudGate.ts at 676aafa
const MUTE_TAIL_S = 0.3; // useLiveVoice.ts MUTE_TAIL_MS
const FIRST_SENTENCE_GAP_DB = 8.2; // firstline/margins.txt: the 8 dB mixes read at most 8.2
const SHIFT_DB = 2;
const BARGE_IN_OFF_DB = 8; // bargein/bargein.txt section 8: a rise in the echo that left the gap under this made KIBO cut itself off
const BARGE_IN_GO_DB = 18; // 8 plus 10 dB assumed for the phone moving in the hand

const args = process.argv.slice(2);
const VALUED = ["--customer", "--turns", "--clip"];
const input = args.find((a, i) => !a.startsWith("--") && !VALUED.includes(args[i - 1]));
const opt = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
if (!input || !existsSync(input)) {
  console.error("usage: npx tsx levelgap.mts <recording> [--customer 3-9.2,21.2-23.4] [--turns 2] [--clip 0.5-3.4]");
  process.exit(2);
}

// Convert to what the app hears: 16 kHz, mono, 16-bit.
function load(path: string): Float32Array {
  const work = join(dirname(fileURLToPath(import.meta.url)), "work");
  mkdirSync(work, { recursive: true });
  const out = join(work, `${basename(path).replace(/\W+/g, "_")}.16k.wav`);
  try {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-i", path, "-ac", "1", "-ar", String(RATE), "-c:a", "pcm_s16le", out]);
  } catch {
    const w = decodeWav(readFileSync(path));
    if (w.rate !== RATE) throw new Error(`ffmpeg failed and the file is ${w.rate} Hz, not ${RATE}`);
    return w.x;
  }
  return decodeWav(readFileSync(out)).x;
}

const x = load(input);
const db: number[] = [];
for (let i = 0; i + N <= x.length; i += N) db.push(frameDb(x.subarray(i, i + N)));
const lengthS = (db.length * F) / 1000;
const pct = (xs: number[], q: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
};
const median = (xs: number[]) => pct(xs, 0.5);
const at = (i: number) => (i * F) / 1000; // frame index -> seconds (frame start)
const inside = (t: number, spans: Span[]) => spans.some(([a, b]) => t >= a && t < b);
const mid = (i: number) => at(i) + F / 2000; // frame index -> seconds (frame centre)

// The marks beside the recording (levelGap.ts RecordingMarks; only the fields read here, checked).
interface Marks {
  seconds: number;
  clip: { startS: number; endS: number; outputLatencyS: number | null } | null;
  orderAskedAtS: Span[];
}
const marksPath = join(dirname(input), `${basename(input, extname(input))}.json`);
let marks: Marks | null = null;
if (existsSync(marksPath)) {
  const m = JSON.parse(readFileSync(marksPath, "utf8")) as Partial<Marks>;
  const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  const span = (v: unknown): v is Span => Array.isArray(v) && v.length === 2 && num(v[0]) && num(v[1]) && v[1] > v[0];
  const c = m.clip;
  if (!num(m.seconds) || !Array.isArray(m.orderAskedAtS) || !m.orderAskedAtS.every(span)) throw new Error(`${basename(marksPath)}: not a /mic-test marks file`);
  if (c !== null && (typeof c !== "object" || !c || !num(c.startS) || !num(c.endS) || !(c.endS > c.startS) || !(c.outputLatencyS === null || num(c.outputLatencyS))))
    throw new Error(`${basename(marksPath)}: bad clip`);
  marks = { seconds: m.seconds, clip: c ?? null, orderAskedAtS: m.orderAskedAtS };
}

// The greeting clip: --clip, else the marks, else the file name.
const clipText = opt("--clip");
const nameClip = /-clip-(\d+(?:\.\d+)?-\d+(?:\.\d+)?)/.exec(basename(input))?.[1];
let clip: Span | null = null;
let latency = 0;
let clipFrom = "";
if (clipText) {
  clip = clipText.split("-").map(Number) as Span;
  clipFrom = "--clip";
} else if (marks) {
  if (marks.clip) {
    clip = [marks.clip.startS, marks.clip.endS];
    latency = marks.clip.outputLatencyS ?? 0;
    clipFrom = marks.clip.outputLatencyS === null ? "marks (no output latency given)" : "marks";
  }
} else if (nameClip) {
  clip = nameClip.split("-").map(Number) as Span;
  clipFrom = "file name (no output latency known)";
}
if (clip && !(clip[1] > clip[0])) throw new Error(`bad clip span: ${clip.join("-")}`);
/** The frames the phone's gate hears as the room; where the clip's own sound lands; both, kept out of the rest. */
const gateWin: Span | null = clip ? [clip[0], clip[1] + MUTE_TAIL_S] : null;
const playWin: Span | null = clip ? [clip[0] + latency, clip[1] + latency] : null;
const keepOut: Span[] = clip ? [[clip[0], clip[1] + latency + MUTE_TAIL_S]] : [];

// The customer's times: given, else the marks' order times, else the loudest speech stretches.
let customer: Span[];
let source: "given" | "asked" | "found";
const given = opt("--customer");
if (given) {
  source = "given";
  customer = given.split(",").map((s) => s.split("-").map(Number) as Span);
  if (customer.some(([a, b]) => !(b > a))) throw new Error(`bad --customer: ${given}`);
} else if (marks) {
  source = "asked";
  customer = marks.orderAskedAtS.map(([a, b]) => [a, b] as Span);
} else {
  source = "found";
  const turns = Number(opt("--turns") ?? 2);
  // The greeting's own playback is no customer: its frames do not count.
  const loud = pct(db.filter((_, i) => !inside(mid(i), keepOut)), 0.95) - 6;
  const runs: { s: number; e: number; level: number }[] = [];
  let s = -1;
  let last = -100;
  for (let i = 0; i <= db.length; i++) {
    const on = i < db.length && db[i] >= loud && !inside(mid(i), keepOut);
    if (on && s < 0) s = i;
    if (on) last = i;
    if (s >= 0 && (i === db.length || (!on && i - last > 10))) {
      if (last - s + 1 >= 38) runs.push({ s, e: last + 1, level: pct(db.slice(s, last + 1), 0.75) });
      s = -1;
    }
  }
  customer = runs
    .sort((a, b) => b.level - a.level)
    .slice(0, turns)
    .sort((a, b) => a.s - b.s)
    .map((r) => [at(r.s), at(r.e)] as Span);
  if (!customer.length) {
    console.error("No speech stretch of 1.5 s or more stands out. Give the customer's times with --customer.");
    process.exit(1);
  }
}

// Levels.
const chunks: { t: number; level: number }[] = [];
for (let i = 0; i + CHUNK <= db.length; i += CHUNK) chunks.push({ t: at(i), level: pct(db.slice(i, i + CHUNK), 0.75) });
const chunkLen = (CHUNK * F) / 1000;
/** The customer's own measure, for any spans: the louder half's median of the 0.6 s chunks centred inside them. */
const levelOf = (spans: Span[]) => {
  const ls = chunks.filter((c) => inside(c.t + chunkLen / 2, spans)).map((c) => c.level);
  return median(ls.filter((l) => l >= median(ls)));
};
const custLevel = levelOf(customer);
const margin: Span[] = [...customer.map(([a, b]) => [a - 0.3, b + 0.3] as Span), ...keepOut];
const otherChunks = chunks.filter((c) => !margin.some(([a, b]) => c.t < b && c.t + chunkLen > a)).map((c) => c.level);
const loudOther = pct(otherChunks, 0.9);
const loudest = Math.max(...otherChunks);
const room = median(otherChunks);
const floor = pct(db, 0.1);
const gap = custLevel - loudOther;

// The greeting (see the header). The bar as loudGate.ts (676aafa) hearClip estimates it from the gate's window.
const firstWord = Math.min(...customer.map(([a]) => a));
const framesIn = ([a, b]: Span) => db.filter((_, i) => at(i) >= a && at(i) + F / 1000 <= b);
const p75 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length * 0.75)];
function ambientOf(frames: number[]): { talk: number; ambient: number | null } {
  let fl: number | null = null;
  const talk: number[] = [];
  for (const e of frames) {
    fl = fl === null || e < fl ? e : fl + Math.min(e - fl, F / 1000);
    if (e >= fl + 10) talk.push(e);
  }
  if (talk.length < 5) return { talk: talk.length, ambient: null };
  let best: number | null = null;
  let prev: number | null = null;
  for (let i = CHUNK; i <= talk.length; i += CHUNK) {
    const c = p75(talk.slice(i - CHUNK, i));
    const v = prev === null ? c : Math.min(c, prev);
    prev = c;
    best = best === null ? v : Math.max(best, v);
  }
  return { talk: talk.length, ambient: best ?? p75(talk) };
}
const heardInClip = gateWin ? ambientOf(framesIn(gateWin)) : null;
const duringClip = gateWin ? pct(framesIn(gateWin), 0.9) : NaN;
const afterWin: Span | null = clip ? [keepOut[0][1], firstWord - 0.3] : null;
const afterClip = afterWin ? pct(framesIn(afterWin), 0.9) : NaN;
const shift = duringClip - afterClip;
const echoLevel = playWin ? levelOf([playWin]) : NaN;

// The gate at each depth, deaf through the greeting as on the phone: frames there are not pushed, and its segments
// (in ms of pushed frames) are put back on the recording's clock.
const turnsMask: Span[] = customer.map(([a, b]) => [a - 0.2, b + 1.0]);
const custFrames = db.map((_, i) => i).filter((i) => inside(mid(i), customer) && db[i] >= custLevel - 15);
const otherTalk = db.map((_, i) => i).filter((i) => !inside(mid(i), turnsMask) && !inside(mid(i), keepOut) && db[i] >= floor + 10);
const rows = DEPTHS.map((depthDb) => {
  const g = loudGate({ ...PICK, depthDb, reachBack: "near", anchorRise: true });
  const pushed: number[] = [];
  let firstAt: number | null = null;
  let firstLevel: number | null = null;
  for (let i = 0; i < db.length; i++) {
    if (inside(mid(i), keepOut)) continue;
    g.push(db[i]);
    pushed.push(i);
    if (firstAt === null && g.anchored()) {
      firstAt = at(i + 1);
      firstLevel = g.level();
    }
  }
  const wall = (ms: number) => {
    const k = Math.round(ms / F);
    return at(k < pushed.length ? pushed[k] : pushed[pushed.length - 1] + 1 + (k - pushed.length));
  };
  const segs = g.segments().map(([a, b]) => [wall(a), wall(b)] as Span);
  const sent = (idx: number[]) => (idx.length ? (100 * idx.filter((i) => inside(mid(i), segs)).length) / idx.length : NaN);
  return { depthDb, custSent: sent(custFrames), otherSent: sent(otherTalk), firstAt, firstLevel, lastLevel: g.level(), rises: g.rises() };
});

// The depth rule.
const d6 = rows[0];
let pick: number | null = null;
let why: string;
if (!(gap >= 6)) {
  why =
    gap < 3
      ? `The other talk here is only ${gap.toFixed(1)} dB under the customer, about as loud. On our bench nothing worked at equal loudness, a perfect press included.`
      : `The other talk here is ${gap.toFixed(1)} dB under the customer. Our bench tested only 10 dB and 0 dB gaps, so this band is unmeasured; hold to talk is the safe choice until a field trial says otherwise.`;
} else if (!(d6.custSent >= 97)) {
  why = `Even at depth 6 the gate would send only ${d6.custSent.toFixed(0)}% of the customer's speech: the customer is too quiet or uneven for it here.`;
} else {
  const usable = rows.filter((r) => r.custSent >= 97 && r.custSent >= d6.custSent - 1 && r.lastLevel !== null && Math.abs(r.lastLevel - custLevel) <= 3);
  const shallow = usable.filter((r) => r.depthDb < 6 && d6.otherSent - r.otherSent >= 5).sort((a, b) => a.depthDb - b.depthDb)[0];
  pick = shallow ? shallow.depthDb : 6;
  why = shallow
    ? `Depth ${pick} still sends ${shallow.custSent.toFixed(0)}% of the customer's speech and cuts the other talk sent from ${d6.otherSent.toFixed(0)}% to ${shallow.otherSent.toFixed(0)}%.`
    : `A shallower depth would not cut the other talk sent by 5 points or more without costing the customer, so keep depth 6 (it sends ${d6.custSent.toFixed(0)}% of the customer and ${d6.otherSent.toFixed(0)}% of the other talk).`;
}

// The first sentence (see the header).
const f1 = (v: number | null) => (v === null || !Number.isFinite(v) ? "-" : v.toFixed(1));
const signed = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}`;
let firstSentence: "+4 bar" | "hold to talk" | "cannot tell";
const sentence: string[] = [];
const byGap = (g: number, what: string) =>
  g > FIRST_SENTENCE_GAP_DB
    ? `The +${AMBIENT_MARGIN_DB} bar: ${what} (${g.toFixed(1)} dB) is over ${FIRST_SENTENCE_GAP_DB} dB. In the replay at a 10 dB gap the first line came whole in 96-100% and the neighbour went first in at most 4.4%.`
    : `Hold to talk: ${what} (${g.toFixed(1)} dB) is not over ${FIRST_SENTENCE_GAP_DB} dB. In the replay at 8 dB no margin kept the first line whole in 90% at both timings.`;
if (!clip) {
  firstSentence = gap > FIRST_SENTENCE_GAP_DB ? "+4 bar" : "hold to talk";
  sentence.push(
    byGap(gap, "the gap"),
    `No greeting in this recording (${marks ? "the marks say none played" : "no marks, no -clip- in the name, no --clip"}): whether the phone leaves the room's level alone while KIBO speaks is unchecked.`,
  );
} else if (heardInClip!.ambient === null) {
  firstSentence = "cannot tell";
  sentence.push(
    `Nobody was heard talking during the greeting (${heardInClip!.talk} talk frames; the gate needs 5): the phone would set no bar here, and the comparison cannot be made.`,
    "Record again with someone talking nearby through the greeting.",
  );
} else if (!Number.isFinite(shift)) {
  firstSentence = "cannot tell";
  sentence.push("Too little time between the greeting and the first order to compare the room during and after it.");
} else if (shift < -SHIFT_DB) {
  firstSentence = "hold to talk";
  sentence.push(`Hold to talk: the room was ${(-shift).toFixed(1)} dB QUIETER during the greeting, so the bar sits that much too low and the neighbour can go first.`);
} else if (shift > SHIFT_DB) {
  firstSentence = gap - shift > FIRST_SENTENCE_GAP_DB ? "+4 bar" : "hold to talk";
  sentence.push(
    `The room was ${shift.toFixed(1)} dB LOUDER during the greeting (KIBO's own voice left over, or gain raised): the bar sits that much too high, so the customer can be held out and the app then offers hold.`,
    byGap(gap - shift, "the gap less that shift"),
  );
} else {
  firstSentence = gap > FIRST_SENTENCE_GAP_DB ? "+4 bar" : "hold to talk";
  sentence.push(byGap(gap, "the gap"), `The room's level moved ${signed(shift)} dB between the greeting and after it: within ${SHIFT_DB} dB, the bar's premise holds on this phone.`);
}
const bargeIn = !clip ? null : custLevel - echoLevel;
const overall =
  pick !== null && firstSentence === "+4 bar"
    ? `open microphone (depth ${pick}, the +${AMBIENT_MARGIN_DB} bar)`
    : pick !== null && firstSentence === "cannot tell"
      ? "not decided: the depth allows the open microphone, the first sentence cannot be told from this recording"
      : "hold to talk";

const pc = (v: number) => (Number.isFinite(v) ? `${v.toFixed(0)}%` : "none").padStart(4);
const spanText = customer.map(([a, b]) => `${a.toFixed(1)}-${b.toFixed(1)} s`).join(", ");
console.log(`Recording: ${basename(input)}, ${lengthS.toFixed(1)} s, converted to 16 kHz mono`);
if (!marks && basename(input).startsWith("kibo-levelgap-"))
  console.log(`No marks beside it (looked for ${basename(marksPath)}): keep the /mic-test WAV and JSON under the same base name, or the order times are guessed.`);
if (marks) {
  const c = marks.clip;
  console.log(
    `Marks: ${basename(marksPath)}${c ? `, clip ${c.startS.toFixed(2)}-${c.endS.toFixed(2)} s, output latency ${c.outputLatencyS === null ? "not given" : `${c.outputLatencyS.toFixed(3)} s`}` : ", no clip"}, order asked at ${marks.orderAskedAtS.map(([a, b]) => `${a}-${b}`).join(", ")} s` +
      (Math.abs(marks.seconds - lengthS) > 0.5 ? `  <- the marks say ${marks.seconds.toFixed(1)} s: another recording's marks?` : ""),
  );
}
const asWhat = { given: " (given)", asked: "  <- AS ASKED (the page's cues), check by listening; if wrong, rerun with --customer", found: "  <- FOUND BY LOUDNESS, check by listening; if wrong, rerun with --customer" };
console.log(`Customer speaking: ${spanText}${asWhat[source]}`);
if (clip) console.log(`Greeting: ${clip[0].toFixed(2)}-${clip[1].toFixed(2)} s from the ${clipFrom}; kept out of the other talk and the gate below: ${keepOut[0][0].toFixed(2)}-${keepOut[0][1].toFixed(2)} s`);
console.log("");
console.log("LEVELS (dB of the recording's full scale; only the differences matter)");
console.log(`  Customer speaking                ${f1(custLevel)}`);
console.log(`  Loud other talk (top 10%)        ${f1(loudOther)}   ${f1(gap)} dB under the customer`);
console.log(`  Loudest other moment             ${f1(loudest)}   ${f1(custLevel - loudest)} dB under the customer`);
console.log(`  The place in between (median)    ${f1(room)}`);
if (clip && gateWin && afterWin && heardInClip) {
  console.log("");
  console.log(`WHILE THE GREETING PLAYED (the gate's window ${gateWin[0].toFixed(2)}-${gateWin[1].toFixed(2)} s)`);
  if (heardInClip.ambient === null) console.log(`  Talk heard: ${heardInClip.talk} frames, under the 5 the gate needs: no bar, nothing to compare.`);
  else {
    console.log(`  Talk heard: ${heardInClip.talk} frames (KIBO's own leftover voice counts too)`);
    console.log(`  Loud level during the greeting   ${f1(duringClip)}`);
    console.log(`  Loud level after it, before you  ${f1(afterClip)}   (${afterWin[0].toFixed(1)}-${afterWin[1].toFixed(1)} s)   shift ${Number.isFinite(shift) ? signed(shift) : "-"} dB`);
    const bar = heardInClip.ambient + AMBIENT_MARGIN_DB;
    console.log(`  The gate's bar (talk ${f1(heardInClip.ambient)} + ${AMBIENT_MARGIN_DB} dB)  ${f1(bar)}   customer ${signed(custLevel - bar)} dB over it`);
  }
}
console.log("");
console.log("WHAT THE GATE WOULD SEND TO KIBO WITHOUT A PRESS");
console.log("  depth | customer's speech sent | other talk sent | level it learned first (when) | level at the end");
for (const r of rows) {
  const first = r.firstAt === null ? "never" : `${f1(r.firstLevel)} (${r.firstAt.toFixed(1)} s)`;
  const off = r.firstLevel !== null && Math.abs(r.firstLevel - custLevel) > 3 ? "  <- not the customer's level" : "";
  console.log(`  ${r.depthDb} dB  | ${pc(r.custSent)}                   | ${pc(r.otherSent)}            | ${first.padEnd(28)} | ${f1(r.lastLevel)}${off}`);
}
const provisional = source === "found" ? "PROVISIONAL (the customer's times were guessed): " : source === "asked" ? "AS ASKED (the customer's times are the page's cues; check by listening): " : "";
console.log("");
console.log("ANSWER");
console.log(`  Depth: ${provisional}${pick === null ? "Use hold to talk at this spot." : `Use depth ${pick}.`}`);
console.log(`  ${why}`);
console.log(`  First sentence: ${provisional}${firstSentence === "+4 bar" ? `the +${AMBIENT_MARGIN_DB} bar.` : firstSentence === "hold to talk" ? "hold to talk." : "cannot tell from this recording."}`);
for (const s of sentence) console.log(`  ${s}`);
console.log(`  At this spot: ${provisional}${overall}. The open microphone needs both answers; either one saying hold to talk wins.`);
if (bargeIn === null) console.log("  Barge-in: no greeting played, so this recording cannot say.");
else {
  const reach = `KIBO's voice reaches the microphone ${bargeIn.toFixed(1)} dB under the customer's order`;
  if (bargeIn < BARGE_IN_OFF_DB)
    console.log(`  Barge-in: OFF. ${reach}, under ${BARGE_IN_OFF_DB} dB: barge-in cuts in late or not at all here, and a rise in its echo makes KIBO cut itself off. Keep VOICE_BARGE_IN off on this phone.`);
  else if (bargeIn < BARGE_IN_GO_DB)
    console.log(
      `  Barge-in: only while the phone stays put. ${reach}: ${BARGE_IN_OFF_DB} dB or more, under ${BARGE_IN_GO_DB} (${BARGE_IN_OFF_DB} plus 10 for the phone moving in the hand). Between ${BARGE_IN_OFF_DB} and 13 dB the replay also cut in late and lost the start of the line.`,
    );
  else console.log(`  Barge-in: GO on this phone. ${reach}, ${BARGE_IN_GO_DB} dB or more (one clip, one phone).`);
  console.log("  The barge-in reading counts any talk during the greeting as KIBO's voice: take it from a second recording, the");
  console.log("  greeting played with nobody talking. The first-sentence answer needs the opposite take, someone talking through");
  console.log("  the greeting. A go also needs the build to pass spikes/speaker-gate/field/bargein/.");
}
console.log("  Limits: one recording on one phone. The app asks the browser for echo cancellation, noise suppression and");
console.log("  automatic gain (src/hooks/useLiveVoice.ts on feat/field-open); a voice recorder applies its own, so the gap the");
console.log("  app hears can differ. A real customer's level moves more than in one recording. The first-sentence figures are");
console.log("  replays of synthetic voices (firstline/README.md), not this place.");
const r1 = (v: number | null) => (v === null || !Number.isFinite(v) ? null : +v.toFixed(1));
console.log(
  "summary " +
    JSON.stringify({ file: basename(input), marks: !!marks, customer, source, clip, latency, keepOut: keepOut.map(([a, b]) => [+a.toFixed(2), +b.toFixed(2)]), talkInClip: heardInClip?.talk ?? null, ambient: r1(heardInClip?.ambient ?? null), duringClip: r1(duringClip), afterClip: r1(afterClip), shift: r1(shift), custLevel: r1(custLevel), loudOther: r1(loudOther), gap: r1(gap), echoLevel: r1(echoLevel), bargeIn: r1(bargeIn), firstSentence, overall, rows, pick }),
);
