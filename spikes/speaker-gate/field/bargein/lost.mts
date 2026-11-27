// How often the "lost" step (1420239, I-485) fires: the screen's "I missed that. Say it again when I finish." Everything
// down to the L1 section is bargein.mts's setup copied unchanged (its fixtures, session loop, seeds and sections' cells),
// so the sessions here are the ones bargein.mts scores. No API calls.
// - L1: section 3's sessions with nobody talking, or only the neighbour (steady coupling).
// - L2: section 14's sessions: coupling jumps +10 dB after two replies; nobody, or only the neighbour.
// - L3: section 4's cells: a customer line over KIBO (customer -26 with the neighbour): cut in, else lost reported,
//   else neither; and a lost step reported before the line began.
// --barge-off: the same sessions with barge-in off (the hook's canCut false: VOICE_BARGE_IN=off, or a reply it cannot
// cut). openMic still counts a lost line then, and the hook shows it whatever canCut is.
//   npx tsx spikes/speaker-gate/field/bargein/lost.mts --field <export> [--gate <loudGate.ts>] [--quick] [--barge-off]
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

// The lost step's counts (kibo-fd). A session's log holds every step that is not "none".
const lostOf = (x: Run) => x.res.log.filter((l) => l.step.kind === "lost");
const BARGE = !process.argv.includes("--barge-off");
console.log(`\nbarge-in ${BARGE ? "on" : "OFF (--barge-off): no cut can happen"}`);
const per = (a: { n: number; min: number }) => `${a.n} (${a.min ? (a.n / a.min).toFixed(2) : "-"}/min)`.padStart(15);
console.log("\nL1. LOST WITH NOBODY TALKING, OR ONLY THE NEIGHBOUR (section 3's sessions and seeds: six replies, customer anchored at -26, steady coupling; delays pooled): lost steps (per minute of KIBO played)");
for (const model of MODELS) {
  console.log(`   ${model.padEnd(7)} C dB |     nobody      | neighbour chat  | neighbour menu  | KIBO min (nobody)`);
  for (const C of COUPLINGS) {
    const acc: Record<string, { n: number; min: number }> = { none: { n: 0, min: 0 }, chat: { n: 0, min: 0 }, menu: { n: 0, min: 0 } };
    for (const D of DELAYS)
      for (let s = 0; s < FA_SEEDS; s++)
        for (const who of [null, "chat", "menu"] as const) {
          const seed = seedOf("fa", model, C, D, s, who ?? "-");
          const r = rng(seed);
          const order = [...REPLIES].sort(() => r() - 0.5);
          const x = run({ model, C, D, seed, replies: order, nb: who, custDb: -26, barge: BARGE });
          const a = acc[who ?? "none"];
          a.n += lostOf(x).length;
          a.min += x.kiboMs / 60000;
        }
    console.log(`           ${String(C).padStart(4)} | ${per(acc.none)} | ${per(acc.chat)} | ${per(acc.menu)} | ${acc.none.min.toFixed(1)}`);
  }
}
console.log("\nL2. LOST AFTER A COUPLING JUMP OF +10 dB AFTER TWO REPLIES (section 14's sessions and seeds; nobody, or only the neighbour; delays pooled): lost steps (per minute), and sessions where barge-in turned itself off");
for (const model of MODELS)
  for (const C of [-20, -18, -16, -14, -12, -10]) {
    const acc: Record<string, { n: number; min: number }> = { none: { n: 0, min: 0 }, nb: { n: 0, min: 0 } };
    let off = 0;
    let sessions = 0;
    // By reply (1-6; the jump comes at reply 3): does it stop once the coupling has relearnt the louder echo?
    const byReply = { none: [0, 0, 0, 0, 0, 0], nb: [0, 0, 0, 0, 0, 0] };
    for (const D of DELAYS)
      for (let s = 0; s < FA_SEEDS; s++)
        for (const who of [null, "chat", "menu"] as const) {
          const seed = seedOf("r3", model, C, D, s, who ?? "-");
          const r = rng(seed);
          const order = [...REPLIES].sort(() => r() - 0.5);
          const x = run({ model, C, D, seed, replies: order, nb: who, custDb: -26, jump: { from: 2, dB: 10 }, check: true, barge: BARGE });
          const a = acc[who ? "nb" : "none"];
          a.n += lostOf(x).length;
          a.min += x.kiboMs / 60000;
          for (const l of lostOf(x)) {
            const k = x.res.plays.filter((q) => q.k >= 0 && q.s <= l.t).pop()?.k;
            if (k !== undefined) byReply[who ? "nb" : "none"][k]++;
          }
          sessions++;
          if (x.res.bargeLog?.off) off++;
        }
    console.log(`   ${model.padEnd(7)} C ${String(C).padStart(3)} | nobody ${per(acc.none)} | neighbour ${per(acc.nb)} | off in ${off} of ${sessions} sessions | by reply: nobody ${byReply.none.join(" ")}, neighbour ${byReply.nb.join(" ")}`);
  }
const LLINES = ["hero-en", "enrol-en", "pay-en", "yes-en", ...CUTS.map((c) => `hero-en-${c}`), ...WORDS];
console.log("\nL3. A CUSTOMER LINE OVER KIBO (section 4's cells: customer -26 with the neighbour, both models, delays pooled, C -40..-15): cut in / no cut but lost reported / neither; and lost reported before the line began");
for (const line of LLINES) {
  let n = 0, cut = 0, lost = 0, before = 0;
  for (const model of MODELS)
    for (const C of COUPLINGS.filter((c) => c <= -15))
      for (const D of DELAYS)
        for (const rep of REPLIES)
          for (let k = 0; k < OFFSETS; k++) {
            const seed = seedOf("det", model, C, D, -26, rep, line, k);
            const L = (voice(rep, model, P).played.length / SR) * 1000;
            const offset = 400 + rng(seed ^ 0x9e3779b9)() * (L - 1600);
            const x = run({ model, C, D, custDb: -26, seed, replies: [rep], nb: k % 2 ? "menu" : "chat", line: { name: line, reply: 0, offset }, barge: BARGE });
            n++;
            const on = x.onset ?? Infinity;
            const ls = lostOf(x);
            if (ls.some((l) => l.t < on)) before++;
            if (x.res.barges.some((b) => b.t >= on)) cut++;
            else if (ls.some((l) => l.t >= on)) lost++;
          }
  console.log(`   ${line.padEnd(13)} | cut ${pc(cut, n)} | lost ${pc(lost, n)} | neither ${pc(n - cut - lost, n)} | lost before the line ${pc(before, n)} (n ${n})`);
}
