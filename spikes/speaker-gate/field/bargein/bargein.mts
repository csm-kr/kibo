// Offline judge of voice barge-in (I-474) before any Live run: a build's own openMic.ts and playRef.ts (cd8ca90 on
// feat/field-open), driven as useLiveVoice.ts listen() drives them (session.ts), over rebuilt microphone signals with
// KIBO's echo (echo.ts). No API calls.
//   npx tsx spikes/speaker-gate/field/bargein/bargein.mts --field <export of cd8ca90> [--tts <dir>] [--quick]
//
// The session, on one clock (the AudioContext's, ms): the open-mode greeting clip (open/greetingDine-ko, 2.85 s) at
// 0; the customer's first order (enrol-en) 1 s after it ends, which anchors the gate; KIBO's first reply 1.3 s after
// that line (kibo-1b's replay); each further reply 1.2 s after the last one ended (+ its 300 ms mute tail) or was cut.
// KIBO's voice: six Live greeting clips of 4.8-6.9 s with their natural pauses (greeting-en, -ko, -ja, -zh,
// greetingDine-es, -fr), played at -24 dBFS speech RMS. Its echo at the microphone: what played, D ms late (D runs
// from a sample's scheduled context time to the time stamp of the microphone frame that hears it: output latency,
// the air, input latency), at coupling C (the echo's speech RMS = the played speech RMS + C dB), clean or through
// echo.ts's phone-speaker model. Room noise: white at -60 dBFS. Customer at -26 dBFS speech RMS (fail-safe rows also
// -30 and -34); neighbour: the rehearsal's chat or menu loop at -36, from a random point, throughout (firstline/mix.ts).
// The customer's line starts at a random point 0.4 s into the reply to 1.2 s before its end.
//
// Scores.
// - False cut-in: a barge with nobody talking or only the neighbour, per minute of KIBO's replies actually played;
//   in a customer session, a barge at or before the line's onset ("cut before").
// - Detection ("cut in"): a barge after the line's onset; delay = the barge frame's end minus the onset; start kept =
//   the audio sent for the turn (the barge's look-back) begins within 40 ms of the onset (firstline's rule).
//   "Reply ended first": no barge before KIBO finished; the normal gate hears the rest, the start spoken over KIBO is
//   lost. "No anchor": the gate had not anchored when the reply began, so the hook never allows a cut-in.
// - Anchor ok: the gate's level when the reply begins is within 3 dB of the same customer's with no echo and no
//   neighbour.
// - levelgap reading: levelgap.mts's own barge-in measure on these signals (the customer's order level, hero-en,
//   minus the greeting clip's echo level), so a /mic-test recording can be read against these tables.
//
// GO for a Live run, written before the first full run:
//   G1 no false cut-in (0 per minute, none before the line) at any coupling -40..0 dB, delay 40/120/250 ms and echo
//      model, with nobody talking or only the neighbour;
//   G2 for the customer at -26 with the neighbour there is a coupling band, at each delay and model, where lines of
//      1 s or more cut in >= 90% with a median delay <= 800 ms and the start kept >= 90%;
//   G3 fail-safe: going up in coupling, that working band and the silent band (no cut-in at all) are at most one 5 dB
//      step apart, for each customer level (no neighbour), delay and model.
//   The stress tests do not decide go; a false cut-in in them names a constant to change before Live.
//
// Sections 12-16 (added 11-27 for kibo-1b's echo check): the go bar "R" that kibo-59 restated at about 10:04 KST,
// after the cd8ca90 run and before any rerun (README); G1-G3 stay printed above. With the check, "barge" stops KIBO
// and holds the turn, and a cut-in counts only when the check sends it ("bargeHeard"); "bargeDropped" sends nothing.
// These sections use the speaker model's room tail after a cut (300 ms), so frames after the cut carry it.
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildMix, readWav, span, SR, useFixtures } from "../firstline/mix";
import { arg, besideGate, field, load, sha } from "../firstline/paths";
import { encodeWav } from "../../bench/audio";
import { decodeMp3, noise, readWav24, rng, scaleTo, unitEcho, type Model } from "./echo";
import { runSession, type Mic, type Ref, type Result, type Voice } from "./session";

const here = dirname(fileURLToPath(import.meta.url));
const f = field(here);
const greet = join(resolve(f.fixtures, "../../.."), "public/audio/greeting");
const work = join(here, "work");
const QUICK = process.argv.includes("--quick");
const tts = resolve(arg("--tts") ?? join(here, "../../bench/audio/src/tts"));
// The rehearsal's clips, copied unchanged into work/fx with cut-short order lines (the first 0.6-1.2 s of hero-en from
// its onset, 20 ms fade) and, when the bench TTS is there, the one-word answers "Yes." and its Korean counterpart "ne" (Achird short1).
const fx = join(work, "fx");
mkdirSync(fx, { recursive: true });
// Each file lands by rename, so runs side by side never read a half-written one.
const place = (name: string, write: (tmp: string) => void) => {
  const tmp = join(fx, `${name}.${process.pid}.tmp`);
  write(tmp);
  renameSync(tmp, join(fx, name));
};
for (const n of readdirSync(f.fixtures)) if (n.endsWith(".wav")) place(n, (tmp) => copyFileSync(join(f.fixtures, n), tmp));
useFixtures(fx);
const CUTS = [600, 800, 1000, 1200];
{
  const hero = readWav("hero-en");
  let on = 0;
  while (on < hero.length && Math.abs(hero[on]) < 0.01) on++;
  for (const c of CUTS) {
    const n = Math.min(hero.length, on + Math.round((c / 1000) * SR));
    const x = hero.slice(0, n);
    const fade = Math.round(0.02 * SR);
    for (let i = 0; i < fade; i++) x[n - 1 - i] *= i / fade;
    place(`hero-en-${c}.wav`, (tmp) => writeFileSync(tmp, encodeWav(Int16Array.from(x, (v) => Math.round(Math.max(-1, Math.min(1, v)) * 32767)), SR)));
  }
}
const WORDS: string[] = [];
for (const [src, name] of [["Achird-short1-en", "word-yes-en"], ["Achird-short1-ko", "word-ne-ko"]])
  if (existsSync(join(tts, `${src}.wav`))) {
    place(`${name}.wav`, (tmp) => copyFileSync(join(tts, `${src}.wav`), tmp));
    WORDS.push(name);
  }
const micPath = besideGate(f.gate, "openMic.ts");
const refPath = besideGate(f.gate, "playRef.ts");
const openMic: () => Mic = (await load(micPath)).openMic;
const playRef: () => Ref = (await load(refPath)).playRef;

const P = -24;
const NB_DB = -36;
const GAP = 1200;
const CLIP = "open/greetingDine-ko";
const REPLIES = ["greeting-en", "greeting-ko", "greeting-ja", "greeting-zh", "greetingDine-es", "greetingDine-fr"];
const LINES = ["hero-en", "enrol-en", "pay-en", "yes-en"];
/** The order lines; pay-en and yes-en are two short phrases each (section 4). */
const LONG = ["hero-en", "enrol-en"];
const COUPLINGS = [-40, -35, -30, -25, -20, -15, -10, -5, 0];
const DELAYS = [40, 120, 250];
const MODELS: Model[] = ["clean", "speaker"];
const FA_SEEDS = QUICK ? 1 : 3;
const OFFSETS = QUICK ? 1 : 2;

const raw = new Map<string, Float32Array>();
const mp3 = (name: string) => raw.get(name) ?? raw.set(name, decodeMp3(join(greet, `${name}.mp3`), work, name)).get(name)!;
const voices = new Map<string, Voice>();
function voice(name: string, model: Model, p: number, src: (n: string) => Float32Array = mp3): Voice {
  const key = `${name}|${model}|${p}`;
  if (!voices.has(key)) {
    const played = scaleTo(src(name), p);
    voices.set(key, { played, echo: unitEcho(played, model) });
  }
  return voices.get(key)!;
}
const ROOM = noise(SR * 240, -60, 7);
const lenMs = (name: string) => (readWav(name).length / SR) * 1000;
const seedOf = (...xs: (string | number)[]) => [...xs.join("|")].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261);

interface Cond {
  model: Model;
  C: number;
  D: number;
  seed: number;
  replies: string[];
  nb: "chat" | "menu" | null;
  custDb: number;
  first?: boolean;
  line?: { name: string; reply: number; offset: number };
  barge?: boolean;
  jump?: { from: number; dB: number };
  duckDb?: number;
  P?: number;
  clip?: string;
  firstAt?: number;
  voiceSrc?: (n: string) => Float32Array;
  /** Sections 12-16: the room tail after a cut (speaker model) and a per-frame trace. */
  check?: boolean;
}
interface Run {
  res: Result;
  onset: number | null;
  lineEnd: number | null;
  kiboMs: number;
}

function run(c: Cond): Run {
  const r = rng(c.seed);
  const p = c.P ?? P;
  const clip = voice(c.clip ?? CLIP, c.model, p);
  const clipMs = (clip.played.length / SR) * 1000;
  const reps = c.replies.map((n) => voice(n, c.model, p, c.voiceSrc));
  const firstAt = c.firstAt ?? clipMs + 1000;
  const firstReplyAt = c.first === false ? clipMs + 4000 : firstAt + lenMs("enrol-en") + 1300;
  const starts: number[] = [];
  let t = firstReplyAt;
  for (const v of reps) {
    starts.push(t);
    t += (v.played.length / SR) * 1000 + 300 + GAP;
  }
  const lengthMs = t + 2500;
  const lines: [string, number][] = c.first === false ? [] : [["enrol-en", firstAt]];
  const lineAt = c.line ? starts[c.line.reply] + c.line.offset : null;
  if (c.line) lines.push([c.line.name, lineAt!]);
  const cu = buildMix(null, 0, lines, lengthMs, NB_DB, c.custDb);
  const room = new Float32Array(cu.x.length);
  const off = Math.floor(r() * (ROOM.length - room.length));
  room.set(ROOM.subarray(off, off + room.length));
  if (c.nb) {
    const nb = buildMix(c.nb, -r() * 4000, [], lengthMs, NB_DB).x;
    for (let i = 0; i < room.length; i++) room[i] += nb[i];
  }
  const res = runSession({
    mic: openMic(),
    ref: playRef(),
    clip,
    replies: reps,
    firstReplyAt,
    gapMs: GAP,
    echoDb: (k) => p + c.C + (c.jump && k >= c.jump.from ? c.jump.dB : 0),
    delayMs: c.D,
    phaseMs: r() * 40,
    room,
    cust: cu.x,
    duckDb: c.duckDb ?? 0,
    barge: c.barge ?? true,
    lengthMs,
    cutTailMs: c.check && c.model === "speaker" ? 300 : 0,
    trace: c.check ?? false,
  });
  const sp = lineAt === null ? null : span(cu.cu, lineAt, lineAt + 8000);
  return { res, onset: sp ? sp[0] : null, lineEnd: sp ? sp[1] : null, kiboMs: res.plays.filter((q) => q.k >= 0).reduce((s, q) => s + q.e - q.s, 0) };
}

// Detection cells.
interface Cell {
  n: number;
  hit: number;
  before: number;
  ended: number;
  noanchor: number;
  anchorOk: number;
  kept: number;
  delays: number[];
  /** Echo check: cut in after the onset but the turn dropped (sent nothing), and of those classed as echo. */
  dropped: number;
  dropEcho: number;
}
const cell = (): Cell => ({ n: 0, hit: 0, before: 0, ended: 0, noanchor: 0, anchorOk: 0, kept: 0, delays: [], dropped: 0, dropEcho: 0 });
const cleanAnchor = new Map<number, number>();
function score(c: Cell, x: Run, custDb: number) {
  c.n++;
  const { res, onset } = x;
  if (onset === null) throw new Error("no line onset");
  if (res.anchorLevel !== null && Math.abs(res.anchorLevel - cleanAnchor.get(custDb)!) <= 3 && res.anchored !== false) c.anchorOk++;
  if (res.anchored === false) c.noanchor++;
  else if (res.barges.some((b) => b.t <= onset)) c.before++;
  else {
    const hit = res.barges.find((b) => b.t > onset);
    if (!hit) c.ended++;
    else if (hit.verdict === "dropped" || hit.verdict === "held") {
      c.dropped++;
      if (hit.echo) c.dropEcho++;
    } else {
      c.hit++;
      c.delays.push(hit.t - onset);
      if (hit.sentFrom <= onset + 40) c.kept++;
    }
  }
}
const pc = (k: number, n: number) => (n ? `${Math.round((100 * k) / n)}%` : "-").padStart(4);
const q = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))] : NaN);
const ms = (v: number) => (Number.isFinite(v) ? `${Math.round(v)}` : "-");
const merge = (cs: Cell[]): Cell => cs.reduce((a, b) => ({ n: a.n + b.n, hit: a.hit + b.hit, before: a.before + b.before, ended: a.ended + b.ended, noanchor: a.noanchor + b.noanchor, anchorOk: a.anchorOk + b.anchorOk, kept: a.kept + b.kept, delays: [...a.delays, ...b.delays], dropped: a.dropped + b.dropped, dropEcho: a.dropEcho + b.dropEcho }), cell());
const works = (c: Cell) => c.n > 0 && c.hit / c.n >= 0.9 && q(c.delays, 0.5) <= 800 && c.kept / c.n >= 0.9;

/** Customer sessions over every reply voice, line and offset. */
function detect(base: Omit<Cond, "seed" | "replies" | "line" | "nb">, lines: string[], nb: boolean, tag: string): Cell {
  const c = cell();
  for (const rep of REPLIES)
    for (const line of lines)
      for (let k = 0; k < OFFSETS; k++) {
        const seed = seedOf(tag, base.model, base.C, base.D, base.custDb, rep, line, k);
        const L = (voice(rep, base.model, base.P ?? P).played.length / SR) * 1000;
        const offset = 400 + rng(seed ^ 0x9e3779b9)() * (L - 1600);
        score(c, run({ ...base, seed, replies: [rep], nb: nb ? (k % 2 ? "menu" : "chat") : null, line: { name: line, reply: 0, offset } }), base.custDb);
      }
  return c;
}
/** Sessions of all six replies, nobody talking or only the neighbour: false cut-ins and minutes of KIBO played. */
function falseCuts(base: Omit<Cond, "seed" | "replies" | "nb" | "custDb">, nb: boolean, tag: string, byReply = false) {
  let cuts = 0;
  let min = 0;
  const per = new Map<number, number>();
  for (let s = 0; s < FA_SEEDS; s++)
    for (const who of nb ? (["chat", "menu"] as const) : [null]) {
      const seed = seedOf(tag, base.model, base.C, base.D, s, who ?? "-");
      const r = rng(seed);
      const order = [...REPLIES].sort(() => r() - 0.5);
      const x = run({ ...base, seed, replies: order, nb: who, custDb: -26 });
      cuts += x.res.barges.length;
      min += x.kiboMs / 60000;
      if (byReply) for (const b of x.res.barges) per.set(b.play, (per.get(b.play) ?? 0) + 1);
    }
  return { cuts, min, per };
}
const rate = (x: { cuts: number; min: number }) => `${x.cuts ? (x.cuts / x.min).toFixed(2) : "0"}/min`.padStart(9);

// levelgap.mts's measure (copied): 0.6 s chunks of 40 ms frames (75th percentile) centred inside the span; the median
// of the louder half.
function levelgapLevel(x: Float32Array, [a, b]: [number, number]): number {
  const N = SR / 25;
  const db: number[] = [];
  for (let i = 0; i + N <= x.length; i += N) {
    let s = 0;
    for (let j = i; j < i + N; j++) s += x[j] * x[j];
    db.push(10 * Math.log10(Math.max(s / N, 1e-10)));
  }
  const pct = (xs: number[], p: number) => [...xs].sort((u, v) => u - v)[Math.min(xs.length - 1, Math.max(0, Math.floor(p * (xs.length - 1))))];
  const ls: number[] = [];
  for (let i = 0; i + 15 <= db.length; i += 15) {
    const mid = (i * 40 + 300) / 1000;
    if (mid >= a && mid < b) ls.push(pct(db.slice(i, i + 15), 0.75));
  }
  const m = pct(ls, 0.5);
  return pct(
    ls.filter((l) => l >= m),
    0.5,
  );
}
function levelgapReading(model: Model, C: number, custDb: number): number {
  const clip = voice(CLIP, model, P);
  const D = 120;
  const n = clip.echo.length + Math.round((D / 1000) * SR) + SR;
  const echo = ROOM.slice(0, n);
  const at = Math.round((D / 1000) * SR);
  for (let i = 0; i < clip.echo.length; i++) echo[at + i] += 10 ** ((P + C) / 20) * clip.echo[i];
  const cust = buildMix(null, 0, [["hero-en", 1000]], 1000 + lenMs("hero-en") + 1000, NB_DB, custDb);
  for (let i = 0; i < cust.x.length; i++) cust.x[i] += ROOM[i + n];
  const sp = span(cust.cu, 1000, 1000 + lenMs("hero-en"))!;
  const clipS = clip.played.length / SR;
  return levelgapLevel(cust.x, [sp[0] / 1000, sp[1] / 1000]) - levelgapLevel(echo, [D / 1000, D / 1000 + clipS]);
}

// Header.
console.log(`build: loudGate ${sha(f.gate)}, openMic ${sha(micPath)}, playRef ${sha(refPath)}${QUICK ? "  (--quick: fewer seeds)" : ""}`);
console.log(`KIBO played at ${P} dBFS speech RMS: clip ${CLIP} ${((mp3(CLIP).length / SR) * 1000).toFixed(0)} ms; replies ${REPLIES.map((n) => `${n} ${((mp3(n).length / SR) * 1000).toFixed(0)}`).join(", ")} ms`);
console.log(`customer lines (active span): ${LINES.map((n) => { const m = buildMix(null, 0, [[n, 0]], lenMs(n), NB_DB); const s = span(m.cu, 0, lenMs(n))!; return `${n} ${s[1] - s[0]} ms`; }).join(", ")}`);
for (const custDb of [-26, -30, -34]) {
  const x = run({ model: "clean", C: -Infinity, D: 120, seed: 1, replies: [REPLIES[0]], nb: null, custDb });
  cleanAnchor.set(custDb, x.res.anchorLevel!);
}
console.log(`the gate's level from the first order alone (no echo, no neighbour): ${[-26, -30, -34].map((d) => `customer ${d} -> ${cleanAnchor.get(d)!.toFixed(1)}`).join(", ")}`);

// 1. Wiring.
console.log("\n1. WIRING (customer -26, hero-en 1.5 s into greeting-en, coupling -30 dB, 120 ms, clean, no neighbour)");
const wire = (over: Partial<Cond>) => {
  const x = run({ model: "clean", C: -30, D: 120, seed: 11, replies: ["greeting-en"], nb: null, custDb: -26, line: { name: "hero-en", reply: 0, offset: 1500 }, ...over });
  const b = x.res.barges[0];
  return b ? `barge ${Math.round(b.t - x.onset!)} ms after the onset, sent from ${Math.round(b.sentFrom - x.onset!)} ms` : "no barge";
};
console.log(`  as is: ${wire({})} | switch off: ${wire({ barge: false })} | no first order (no anchor): ${wire({ first: false })}`);

// 2. kibo-1b's sketch, as read: clip open/greeting-en, enrol-en at 3.15 s, the reply greeting-en 1.3 s after it, hero-en
// 2 s into the reply, 120 ms, clean; the neighbour chat and menu, 6 grid phases each.
console.log("\n2. KIBO-1B'S REPLAY, AS READ (clip open/greeting-en, enrol-en at 3.15 s, reply greeting-en, hero-en 2 s in, 120 ms, clean, neighbour)");
for (const C of [-Infinity, -15, -8, -3, 0, 3]) {
  const c = cell();
  for (const who of ["chat", "menu"] as const)
    for (let k = 0; k < 6; k++) score(c, run({ model: "clean", C, D: 120, seed: seedOf("sketch", who, k), replies: ["greeting-en"], nb: who, custDb: -26, clip: "open/greeting-en", firstAt: 3150, line: { name: "hero-en", reply: 0, offset: 2000 } }), -26);
  console.log(`  coupling ${C === -Infinity ? "none" : `${C} dB`.padStart(6)}: cut in ${c.hit}/${c.n}, delay ${ms(Math.min(...c.delays))}..${ms(Math.max(...c.delays))} ms, start kept ${c.kept}/${c.n}, cut before ${c.before}, no anchor ${c.noanchor}, anchor ok ${c.anchorOk}/${c.n}`);
}

// 3. The main table.
const lineCells = new Map<string, Cell>();
const main = new Map<string, Cell>();
const fa = new Map<string, { cuts: number; min: number }>();
for (const model of MODELS) {
  console.log(`\n3. ${model.toUpperCase()} ECHO. False cut-ins: all six replies, delays pooled. Detection: customer -26 with the neighbour, ${REPLIES.length} replies x ${LINES.length} lines x ${OFFSETS}`);
  console.log("   C dB | false: quiet  neighbour | cut in 40/120/250 ms | cut before | ended | no anchor | delay med p90 | kept | anchor ok | levelgap reading");
  for (const C of COUPLINGS) {
    const quiet = { cuts: 0, min: 0 };
    const near = { cuts: 0, min: 0 };
    const byD: Cell[] = [];
    for (const D of DELAYS) {
      const a = falseCuts({ model, C, D }, false, "fa");
      const b = falseCuts({ model, C, D }, true, "fa");
      quiet.cuts += a.cuts;
      quiet.min += a.min;
      near.cuts += b.cuts;
      near.min += b.min;
      const parts = LINES.map((line) => {
        const c = detect({ model, C, D, custDb: -26 }, [line], true, "det");
        const key = `${C}|${line}`;
        lineCells.set(key, merge([lineCells.get(key) ?? cell(), c]));
        return c;
      });
      const all = merge(parts);
      main.set(`${model}|${C}|${D}|-26|nb`, all);
      main.set(`${model}|${C}|${D}|-26|nb|long`, merge(parts.filter((_, i) => LONG.includes(LINES[i]))));
      byD.push(all);
    }
    fa.set(`${model}|${C}`, { cuts: quiet.cuts + near.cuts, min: quiet.min + near.min });
    const all = merge(byD);
    console.log(
      `   ${String(C).padStart(4)} | ${rate(quiet)} ${rate(near)} | ${byD.map((c) => pc(c.hit, c.n)).join(" ")}       | ${pc(all.before, all.n)}       | ${pc(all.ended, all.n)} | ${pc(all.noanchor, all.n)}      | ${ms(q(all.delays, 0.5)).padStart(5)} ${ms(q(all.delays, 0.9)).padStart(5)} | ${pc(all.kept, all.n)} | ${pc(all.anchorOk, all.n)}      | ${levelgapReading(model, C, -26).toFixed(1)} dB`,
    );
  }
  console.log(`   (minutes of KIBO played per row: quiet ${(fa.get(`${model}|0`)!.min / 3).toFixed(1)}, neighbour about twice that)`);
}

// 4. Per line.
console.log("\n4. PER LINE (customer -26 with the neighbour; both models and delays pooled): cut in / start kept / median delay ms");
console.log(`   C dB | ${LINES.map((l) => l.padEnd(18)).join(" | ")}`);
for (const C of COUPLINGS) console.log(`   ${String(C).padStart(4)} | ${LINES.map((l) => { const c = lineCells.get(`${C}|${l}`)!; return `${pc(c.hit, c.n)} ${pc(c.kept, c.n)} ${ms(q(c.delays, 0.5)).padStart(5)}`.padEnd(18); }).join(" | ")}`);

// 5. Fail-safe: customer -26, -30, -34, no neighbour, hero-en and pay-en.
console.log("\n5. FAIL-SAFE (no neighbour; all four lines run, the order lines hero-en and enrol-en shown; delays pooled): cut in / start kept, per customer level");
const safe = new Map<string, Cell>();
for (const model of MODELS) {
  console.log(`   ${model}: C dB | ${[-26, -30, -34].map((d) => `customer ${d}`.padEnd(13)).join(" | ")}`);
  for (const C of COUPLINGS) {
    const cols = [-26, -30, -34].map((custDb) => {
      const byD = DELAYS.map((D) => {
        const parts = LINES.map((line) => detect({ model, C, D, custDb }, [line], false, "safe"));
        safe.set(`${model}|${C}|${D}|${custDb}`, merge(parts));
        const long = merge(parts.filter((_, i) => LONG.includes(LINES[i])));
        safe.set(`${model}|${C}|${D}|${custDb}|long`, long);
        return long;
      });
      const all = merge(byD);
      return `${pc(all.hit, all.n)} ${pc(all.kept, all.n)}${all.before ? ` !${all.before}` : ""}`.padEnd(13);
    });
    console.log(`   ${"".padEnd(model.length)}  ${String(C).padStart(4)} | ${cols.join(" | ")}`);
  }
}
for (const custDb of [-26, -30, -34]) console.log(`   levelgap reading at -15 dB coupling, customer ${custDb}: ${levelgapReading("clean", -15, custDb).toFixed(1)} dB (clean), ${levelgapReading("speaker", -15, custDb).toFixed(1)} dB (speaker)`);

// 6. The played level.
console.log("\n6. PLAYED LEVEL (customer -26 with the neighbour, clean, 120 ms, the order lines): the echo at the same dBFS from three played levels");
for (const [p, C] of [[-20, -19], [-24, -15], [-28, -11], [-20, -15], [-28, -15]] as const) {
  const c = merge(LONG.map((line) => detect({ model: "clean", C, D: 120, custDb: -26, P: p }, [line], true, "lvl")));
  console.log(`   played ${p}, coupling ${C} (echo ${p + C} dBFS): cut in ${pc(c.hit, c.n)}, kept ${pc(c.kept, c.n)}, median ${ms(q(c.delays, 0.5))} ms, before ${c.before}`);
}

// 7. Stress: the echo later than the window.
console.log("\n7. STRESS: ECHO LATER THAN THE WINDOW (playRef reaches 250 ms back). False cut-ins per minute, and the order lines cut in (customer -26, neighbour)");
for (const model of MODELS)
  for (const D of [300, 400]) {
    const row = COUPLINGS.map((C) => {
      const a = falseCuts({ model, C, D }, false, "lag");
      const b = falseCuts({ model, C, D }, true, "lag");
      const c = merge(LONG.map((line) => detect({ model, C, D, custDb: -26 }, [line], true, "lag")));
      return `${C}: ${a.cuts + b.cuts ? `${((a.cuts + b.cuts) / (a.min + b.min)).toFixed(1)}/min` : "0"} ${pc(c.hit, c.n).trim()}${c.before ? ` !${c.before}` : ""}`;
    });
    console.log(`   ${model} ${D} ms | ${row.join(" | ")}`);
  }

// 8. Stress: the coupling jumps 10 dB after two replies (the phone moves).
console.log("\n8. STRESS: COUPLING JUMPS AFTER TWO REPLIES (the clip and replies 1-2 at C, then C + jump); delays pooled");
for (const model of MODELS) {
  const up = [-30, -25, -20, -18, -16, -14, -12, -10].map((C) => {
    let cuts = 0;
    let min = 0;
    const per = new Map<number, number>();
    for (const D of DELAYS)
      for (const nb of [false, true]) {
        const x = falseCuts({ model, C, D, jump: { from: 2, dB: 10 } }, nb, "jump", true);
        cuts += x.cuts;
        min += x.min;
        for (const [k, v] of x.per) per.set(k, (per.get(k) ?? 0) + v);
      }
    return `${C}->${C + 10} (reading ${levelgapReading(model, C + 10, -26).toFixed(0)} dB): ${cuts ? `${cuts} in ${min.toFixed(1)} min, replies ${[...per].sort((a, b) => a[0] - b[0]).map(([k, v]) => `${k + 1}:${v}`).join(" ")}` : "0"}`;
  });
  console.log(`   ${model} +10 dB, nobody or the neighbour (${3 * FA_SEEDS * 3} sessions of six replies per step):`);
  for (const u of up) console.log(`     ${u}`);
  const down = COUPLINGS.filter((C) => C + 10 <= 0).map((C) => {
    const c = cell();
    const base = cell();
    for (const D of DELAYS)
      for (const line of LONG)
        for (let k = 0; k < 2; k++) {
          const seed = seedOf("drop", model, C, D, line, k);
          const r = rng(seed);
          const order = [...REPLIES].sort(() => r() - 0.5).slice(0, 3);
          const L = (voice(order[2], model, P).played.length / SR) * 1000;
          const ln = { name: line, reply: 2, offset: 400 + r() * (L - 1600) };
          score(c, run({ model, C: C + 10, D, seed, replies: order, nb: k % 2 ? "menu" : "chat", custDb: -26, line: ln, jump: { from: 2, dB: -10 } }), -26);
          score(base, run({ model, C, D, seed, replies: order, nb: k % 2 ? "menu" : "chat", custDb: -26, line: ln }), -26);
        }
    return `${C + 10}->${C}: ${pc(c.hit, c.n).trim()} (steady ${pc(base.hit, base.n).trim()})`;
  });
  console.log(`   ${model} -10 dB, customer in reply 3   | ${down.join(" | ")}`);
}

// 9. Extra (not asked): the canceller's double-talk suppression, as the customer 6 dB lower while KIBO's echo arrives.
console.log("\n9. EXTRA: THE CUSTOMER 6 dB LOWER WHILE KIBO'S ECHO ARRIVES (the anchor learnt at full level; -26 with the neighbour, 120 ms)");
for (const model of MODELS) {
  const row = COUPLINGS.map((C) => {
    const c = merge(LONG.map((line) => detect({ model, C, D: 120, custDb: -26, duckDb: 6 }, [line], true, "duck")));
    return `${C}: ${pc(c.hit, c.n).trim()}`;
  });
  console.log(`   ${model} | ${row.join(" | ")}`);
}

// 10. Other voices as KIBO (the bench's TTS, git-ignored: skipped when the folder is missing).
console.log("\n10. OTHER VOICES AS KIBO (bench TTS: Kore and Zephyr, extra + fries with 0.4 s between; clean, 120 ms, customer -26, the order lines)");
if (!existsSync(join(tts, "Kore-extra-en.wav"))) console.log("   skipped: no TTS folder");
else {
  const join2 = (v: string) => {
    const a = readWav24(join(tts, `${v}-extra-en.wav`));
    const b = readWav24(join(tts, `${v}-fries-en.wav`));
    const x = new Float32Array(a.length + Math.round(0.4 * SR) + b.length);
    x.set(a);
    x.set(b, a.length + Math.round(0.4 * SR));
    return x;
  };
  for (const C of [-30, -20, -15, -10, 0]) {
    let cuts = 0;
    let min = 0;
    const c = cell();
    for (const v of ["Kore", "Zephyr"]) {
      for (const who of [null, "chat", "menu"] as const) {
        const x = run({ model: "clean", C, D: 120, seed: seedOf("tts", v, C, who ?? "-"), replies: [v, v, v], nb: who, custDb: -26, voiceSrc: join2 });
        cuts += x.res.barges.length;
        min += x.kiboMs / 60000;
      }
      for (const line of LONG)
        for (let k = 0; k < 2; k++) {
          const L = (voice(v, "clean", P, join2).played.length / SR) * 1000;
          score(c, run({ model: "clean", C, D: 120, seed: seedOf("ttsd", v, C, line, k), replies: [v], nb: k ? "menu" : "chat", custDb: -26, line: { name: line, reply: 0, offset: 400 + k * 0.5 * (L - 1600) }, voiceSrc: join2 }), -26);
        }
    }
    console.log(`   ${C} dB: false ${cuts} in ${min.toFixed(1)} min; cut in ${pc(c.hit, c.n).trim()}, kept ${pc(c.kept, c.n).trim()}, median ${ms(q(c.delays, 0.5))} ms`);
  }
}

// 11. The go criteria (header).
console.log("\n11. GO CRITERIA (written before the first full run)");
const falseTotal = [...fa.values()].reduce((s, x) => s + x.cuts, 0);
const beforeTotal = [...main.values()].reduce((s, c) => s + c.before, 0) + [...safe.values()].reduce((s, c) => s + c.before, 0);
console.log(`   G1 false cut-ins over sections 3 and 5: ${falseTotal} in ${[...fa.values()].reduce((s, x) => s + x.min, 0).toFixed(0)} min of KIBO, ${beforeTotal} before the line -> ${falseTotal + beforeTotal === 0 ? "PASS" : "FAIL"}`);
const g2 = (suffix: string, label: string) => {
  for (const model of MODELS) {
    const bands = DELAYS.map((D) => {
      const ok = COUPLINGS.filter((C) => works(main.get(`${model}|${C}|${D}|-26|nb${suffix}`)!));
      return `${D} ms ${ok.length ? `${Math.min(...ok)}..${Math.max(...ok)} dB` : "none"}`;
    });
    console.log(`   ${label} ${model}: the working band ${bands.join(", ")} -> ${bands.every((b) => !b.endsWith("none")) ? "PASS" : "FAIL"}`);
  }
};
const g3 = (suffix: string, label: string) => {
  for (const model of MODELS)
    for (const custDb of [-26, -30, -34]) {
      const parts = DELAYS.map((D) => {
        const cs = COUPLINGS.map((C) => safe.get(`${model}|${C}|${D}|${custDb}${suffix}`)!);
        const workTop = COUPLINGS.filter((_, i) => works(cs[i]));
        const silentFrom = COUPLINGS.find((_, i) => cs.slice(i).every((c) => c.hit === 0 && c.before === 0));
        const top = workTop.length ? Math.max(...workTop) : null;
        return { D, top, silentFrom, ok: top !== null && silentFrom !== undefined && silentFrom - top <= 5 };
      });
      console.log(`   ${label} ${model} customer ${custDb}: ${parts.map((p) => `${p.D} ms works to ${p.top ?? "-"}, silent from ${p.silentFrom ?? "-"}`).join("; ")} -> ${parts.every((p) => p.ok) ? "PASS" : "FAIL"}`);
    }
};
g2("", "G2 (all four lines, each 1.26 s or more)");
g3("", "G3 (all four lines)");
console.log("   Added after the first run, because pay-en and yes-en never reach 8 of 15 frames within 6 dB of the anchor (section 4):");
g2("|long", "G2b (the order lines)");
g3("|long", "G3b (the order lines)");

// ---- Sections 12-16: the echo check and the restated go bar "R" (README; kibo-59, about 10:04 KST, 11-27). ----
const checked = typeof openMic().bargeLog === "function";
console.log(`\n=== THE GO BAR "R" (restated by kibo-59 after the cd8ca90 run, before any rerun). This build ${checked ? "has the echo check" : "has NO echo check"} (openMic().bargeLog).`);
const R2_LINES = ["hero-en", "enrol-en", "hero-ko", "enrol-ko"];
const R_COUPLINGS = COUPLINGS.filter((C) => C <= -15);
const STEADY = COUPLINGS.filter((C) => C <= -5);

// 12. R2: the order lines, English and Korean.
console.log("\n12. R2: THE ORDER LINES (customer -26 with the neighbour; per model and delay, the four lines pooled): cut in / start kept / dropped by the check");
const r2: { model: Model; C: number; D: number; c: Cell }[] = [];
const r2Line = new Map<string, Cell>();
for (const model of MODELS) {
  console.log(`   ${model}: C dB | ${DELAYS.map((D) => `${D} ms`.padEnd(15)).join(" | ")}`);
  for (const C of R_COUPLINGS) {
    const cols = DELAYS.map((D) => {
      const parts = R2_LINES.map((line) => detect({ model, C, D, custDb: -26, check: true }, [line], true, "r2"));
      parts.forEach((c, i) => r2Line.set(R2_LINES[i], merge([r2Line.get(R2_LINES[i]) ?? cell(), c])));
      const c = merge(parts);
      r2.push({ model, C, D, c });
      return `${pc(c.hit, c.n)} ${pc(c.kept, c.n)} ${c.dropped ? `-${c.dropped}` : ""}`.padEnd(15);
    });
    console.log(`   ${"".padEnd(model.length)}  ${String(C).padStart(4)} | ${cols.join(" | ")}`);
  }
}
console.log(`   per line, all pooled: ${R2_LINES.map((l) => { const c = r2Line.get(l)!; return `${l} ${pc(c.hit, c.n).trim()} kept ${pc(c.kept, c.n).trim()}`; }).join(", ")}`);
const r2Pass = r2.every(({ c }) => c.hit / c.n >= 0.95 && c.kept / c.n >= 0.95);

// 13. R4: a person taken for echo. Every cut-in after the line's onset, by what the check did with it.
console.log("\n13. R4: IS A PERSON TAKEN FOR ECHO? (customer -26 with the neighbour; models and delays pooled; couplings -40..-5)");
console.log("   n = sessions; never cut = KIBO's reply ended first, no anchor, or cut before the line; of the cut-ins: sent / dropped as echo / dropped unknown; then the cut-ins whose line ended within 0.3 s after the cut");
const r4Lines = [...R2_LINES, ...CUTS.map((c) => `hero-en-${c}`)];
const r4Short = ["pay-en", "yes-en", ...WORDS];
let r4Cut = 0;
let r4Drop = 0;
const dropped: { held: number; kibo: number; echo: boolean }[] = [];
const kiboIn = (x: Run, a: number, b: number) => (x.res.trace ?? []).filter((fr) => fr.t > a && fr.t <= b && fr.echo > -60).length * 40;
for (const line of [...r4Lines, ...r4Short]) {
  const byC = STEADY.map((C) => {
    let n = 0;
    let never = 0;
    let sent = 0;
    let dEcho = 0;
    let dUnk = 0;
    let late = 0;
    let lateDrop = 0;
    for (const model of MODELS)
      for (const D of DELAYS)
        for (const rep of QUICK ? REPLIES.slice(0, 3) : REPLIES) {
          const seed = seedOf("r4", model, C, D, rep, line);
          const L = (voice(rep, model, P).played.length / SR) * 1000;
          const offset = 400 + rng(seed ^ 0x9e3779b9)() * (L - 1600);
          const x = run({ model, C, D, seed, replies: [rep], nb: seed % 2 ? "menu" : "chat", custDb: -26, line: { name: line, reply: 0, offset }, check: true });
          n++;
          const hit = x.res.anchored === false || x.res.barges.some((b) => b.t <= x.onset!) ? undefined : x.res.barges.find((b) => b.t > x.onset!);
          if (!hit) {
            never++;
            continue;
          }
          const isLate = x.lineEnd! - hit.t <= 300;
          if (isLate) late++;
          if (hit.verdict === "dropped" || hit.verdict === "held") {
            if (hit.echo) dEcho++;
            else dUnk++;
            if (isLate) lateDrop++;
          } else sent++;
        }
    if (r4Lines.includes(line)) {
      r4Cut += sent + dEcho + dUnk;
      r4Drop += dEcho + dUnk;
    }
    return `${C}: ${n - never}/${n} cut, ${sent}/${dEcho}/${dUnk}${late ? `, late ${lateDrop}/${late}` : ""}`;
  });
  console.log(`   ${line.padEnd(13)} ${r4Short.includes(line) ? "(short)" : "       "} | ${byC.join(" | ")}`);
}
const r4Pass = r4Cut > 0 && r4Drop / r4Cut <= 0.02;
console.log(`   order lines: ${r4Drop} of ${r4Cut} cut-ins dropped (${pc(r4Drop, r4Cut).trim()}); bar: at most 2%`);

// 14. R3: the coupling jumps 10 dB after two replies, per session; and sessions with no jump.
console.log("\n14. R3: COUPLING JUMP +10 dB AFTER TWO REPLIES, PER SESSION (six replies; nobody, or only the neighbour; delays pooled)");
console.log("   reading = levelgap's barge-in reading after the jump; cuts = KIBO cut off with no customer; sent = of those, turns the check let through to Live");
let r3Pass = true;
for (const model of MODELS)
  for (const C of [-20, -18, -16, -14, -12, -10]) {
    const per: number[] = [];
    let off = 0;
    let afterOff = 0;
    let sent = 0;
    let sentNb = 0;
    let sessions = 0;
    for (const D of DELAYS)
      for (let s = 0; s < FA_SEEDS; s++)
        for (const who of [null, "chat", "menu"] as const) {
          const seed = seedOf("r3", model, C, D, s, who ?? "-");
          const r = rng(seed);
          const order = [...REPLIES].sort(() => r() - 0.5);
          const x = run({ model, C, D, seed, replies: order, nb: who, custDb: -26, jump: { from: 2, dB: 10 }, check: true });
          sessions++;
          per.push(x.res.barges.length);
          const through = x.res.barges.filter((b) => b.verdict === "heard" || b.verdict === "sent").length;
          sent += through;
          if (who) sentNb += through;
          for (const b of x.res.barges) if (b.verdict === "dropped") dropped.push({ held: b.verdictAt! - b.sentFrom, kibo: kiboIn(x, b.sentFrom, b.verdictAt!), echo: !!b.echo });
          // When the build's rule (kibo-1b: 2 echo or 3 unknown) turns barge-in off.
          let offAt: number | undefined;
          let ne = 0;
          let nu = 0;
          for (const b of x.res.barges)
            if (b.verdict === "dropped" && offAt === undefined) {
              if (b.echo) ne++;
              else nu++;
              if (ne >= 2 || nu >= 3) offAt = b.verdictAt!;
            }
          if (x.res.bargeLog?.off) off++;
          if (offAt !== undefined) afterOff += x.res.barges.filter((b) => b.t > offAt).length;
        }
    const worst = Math.max(...per);
    if (worst > 2 || afterOff > 0 || (!checked && per.some((v) => v > 0))) r3Pass = false;
    console.log(`   ${model.padEnd(7)} ${C}->${C + 10} (reading ${levelgapReading(model, C + 10, -26).toFixed(0)} dB): ${sessions} sessions, cuts ${per.reduce((a, b) => a + b, 0)} (worst session ${worst}), sent ${sent} (${sentNb} with the neighbour), turned off ${off}, cuts after off ${afterOff}`);
  }
{
  let sessions = 0;
  let off = 0;
  let cuts = 0;
  const lineSet = ["hero-en", "pay-en", "yes-en", "enrol-en", "hero-ko", ...WORDS];
  for (const model of MODELS)
    for (const C of [-30, -15, -10])
      for (const D of DELAYS)
        for (let s = 0; s < FA_SEEDS; s++) {
          const seed = seedOf("r3n", model, C, D, s);
          const r = rng(seed);
          const order = [...REPLIES].sort(() => r() - 0.5);
          const line = lineSet[s % lineSet.length];
          const k = 1 + (s % 5);
          const L = (voice(order[k], model, P).played.length / SR) * 1000;
          const x = run({ model, C, D, seed, replies: order, nb: s % 2 ? "menu" : "chat", custDb: -26, line: { name: line, reply: k, offset: 400 + r() * (L - 1600) }, check: true });
          sessions++;
          cuts += x.res.barges.filter((b) => x.onset === null || b.t <= x.onset || b.t > x.lineEnd! + 1000).length;
          if (x.res.bargeLog?.off) off++;
        }
  if (off > 0) r3Pass = false;
  console.log(`   no jump (C -30, -15, -10; one customer line in a random reply 2-6): ${sessions} sessions, cuts with no customer ${cuts}, turned off ${off}`);
}

// 15. R5: what a dropped turn would carry, and self-cuts the check sends.
console.log("\n15. R5: DROPPED TURNS (sections 13-14): the audio held for the turn (the look-back + the check), and KIBO's voice in it");
const de = dropped.filter((d) => d.echo);
const qs = (xs: number[]) => (xs.length ? `median ${(q(xs, 0.5) / 1000).toFixed(2)} s, max ${(Math.max(...xs) / 1000).toFixed(2)} s` : "-");
console.log(`   dropped as echo: ${de.length}; held ${qs(de.map((d) => d.held))}; KIBO's voice in it ${qs(de.map((d) => d.kibo))}`);
console.log(`   dropped unknown: ${dropped.length - de.length}; held ${qs(dropped.filter((d) => !d.echo).map((d) => d.held))}`);
console.log("   A dropped turn sends Live nothing only if the hook holds the look-back until the verdict (kibo-1b: heldBack); this harness drives openMic, not the hook.");
// kibo-59's bar: at most the look-back (30 frames, 1.2 s) plus the trigger window (15 frames, 0.6 s) of KIBO's voice.
const r5Pass = checked && de.every((d) => d.kibo <= 1200 + 600);

// 16. The bar.
console.log("\n16. GO BAR R (G1-G3 as written: section 11)");
const r1Cuts = [...fa.entries()].filter(([k]) => STEADY.includes(Number(k.split("|")[1]))).reduce((s, [, x]) => s + x.cuts, 0);
console.log(`   R1 steady -40..-5 dB, all delays, both models, quiet and neighbour: ${r1Cuts} false cut-ins -> ${r1Cuts === 0 ? "PASS" : "FAIL"}`);
console.log(`   R2 order lines >= 95% cut in and kept at every coupling -40..-15, delay and model -> ${r2Pass ? "PASS" : "FAIL"}${r2Pass ? "" : `: ${r2.filter(({ c }) => !(c.hit / c.n >= 0.95 && c.kept / c.n >= 0.95)).map(({ model, C, D, c }) => `${model} ${C}/${D} ${pc(c.hit, c.n).trim()}/${pc(c.kept, c.n).trim()}`).join(", ")}`}`);
console.log(`   R3 jump: at most 2 self-cuts per session, none after it turns off; no jump: never off -> ${r3Pass ? "PASS" : "FAIL"}`);
console.log(`   R4 order-line cut-ins dropped: ${r4Drop}/${r4Cut} -> ${r4Pass ? "PASS" : "FAIL"}`);
console.log(`   R5 KIBO's voice in a dropped echo turn at most the look-back + the trigger window (1.8 s) -> ${r5Pass ? "PASS" : checked ? "FAIL" : "FAIL (no echo check)"}`);
console.log(`   -> ${r1Cuts === 0 && r2Pass && r3Pass && r4Pass && r5Pass ? "GO" : "NO-GO"} for Live run 1 by bar R`);
