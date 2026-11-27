// What a person's short line dropped as echo does to the rest of the session (kibo-59, 11-27, on 5035e5a). A drop
// relearns the coupling from that stretch and counts toward the off switch, so after one drop the next order line
// must clear a coupling learnt from a human voice, and after two, barge-in is off although no echo rose.
//   npx tsx spikes/speaker-gate/field/bargein/cascade.mts --field <export> [--gate <loudGate.ts>] [--quick]
//
// Sessions as in bargein.mts (greeting clip, enrol-en anchors the gate, KIBO's replies at -24 dBFS, customer -26,
// the neighbour at -36, steady coupling, no jump), paired so that the only difference is the short line(s):
// - one drop: a short line 0.4-1.0 s into reply 2, an order line in reply 3; against the same session without the
//   short line.
// - two drops: short lines 0.4-1.0 s into replies 2 and 3, the order line in reply 4; against the same session with
//   barge-in off from the start (today's half-duplex).
// - the half-duplex control (kibo-59, 11-27): section 1's order line in the same session with barge-in off from the
//   start, i.e. what today's product gives for the same line.
// Short lines: hero-en cut to its first 0.6-1.2 s (bargein.mts section 13). Order lines: hero-en, enrol-en, hero-ko,
// enrol-ko, from 0.4 s into the reply to 1.2 s before its end. Lines are placed relative to their reply's start
// (session.ts `lines`), since a cut moves every later reply. No API calls.
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildMix, readWav, SR, useFixtures } from "../firstline/mix";
import { besideGate, field, load, sha } from "../firstline/paths";
import { decodeMp3, noise, rng, scaleTo, unitEcho, type Model } from "./echo";
import { runSession, type Barge, type Mic, type Ref, type Result, type Voice } from "./session";

const here = dirname(fileURLToPath(import.meta.url));
const f = field(here);
useFixtures(f.fixtures);
const greet = join(resolve(f.fixtures, "../../.."), "public/audio/greeting");
const work = join(here, "work");
const QUICK = process.argv.includes("--quick");
const micPath = besideGate(f.gate, "openMic.ts");
const refPath = besideGate(f.gate, "playRef.ts");
const openMic: () => Mic = (await load(micPath)).openMic;
const playRef: () => Ref = (await load(refPath)).playRef;
console.log(`build: loudGate ${sha(f.gate)}, openMic ${sha(micPath)}, playRef ${sha(refPath)}${QUICK ? "  (--quick: fewer seeds)" : ""}`);
if (typeof openMic().bargeLog !== "function") {
  console.log("no echo check in this build: nothing to cascade");
  process.exit(0);
}

const P = -24;
const CUST = -26;
const NB_DB = -36;
const GAP = 1200;
const CLIP = "open/greetingDine-ko";
const REPLIES = ["greeting-en", "greeting-ko", "greeting-ja", "greeting-zh", "greetingDine-es", "greetingDine-fr"];
const ORDER = ["hero-en", "enrol-en", "hero-ko", "enrol-ko"];
const CUTS = [600, 800, 1000, 1200];
const COUPLINGS = [-40, -35, -30, -25, -20, -15];
const DELAYS = [40, 120, 250];
const MODELS: Model[] = ["clean", "speaker"];
const SEEDS = QUICK ? 4 : 12;

const voices = new Map<string, Voice>();
function voice(name: string, model: Model): Voice {
  const key = `${name}|${model}`;
  if (!voices.has(key)) {
    const played = scaleTo(decodeMp3(join(greet, `${name}.mp3`), work, name), P);
    voices.set(key, { played, echo: unitEcho(played, model) });
  }
  return voices.get(key)!;
}
/** A customer line at the customer's level, with where its speech begins and ends (ms from the clip's start). */
const clips = new Map<string, { x: Float32Array; on: number; end: number }>();
function line(name: string) {
  if (!clips.has(name)) {
    let x: Float32Array;
    const cut = /^hero-en-(\d+)$/.exec(name);
    if (cut) {
      // As bargein.mts writes them: from the onset (|x| >= 0.01), 20 ms fade.
      const hero = readWav("hero-en");
      let on = 0;
      while (on < hero.length && Math.abs(hero[on]) < 0.01) on++;
      const n = Math.min(hero.length, on + Math.round((Number(cut[1]) / 1000) * SR));
      x = hero.slice(0, n);
      const fade = Math.round(0.02 * SR);
      for (let i = 0; i < fade; i++) x[n - 1 - i] *= i / fade;
    } else x = readWav(name);
    x = scaleTo(x, CUST);
    let a = 0;
    while (a < x.length && Math.abs(x[a]) <= 1e-4) a++;
    let b = x.length - 1;
    while (b > a && Math.abs(x[b]) <= 1e-4) b--;
    clips.set(name, { x, on: (a / SR) * 1000, end: (b / SR) * 1000 });
  }
  return clips.get(name)!;
}
const ROOM = noise(SR * 240, -60, 7);
const lenMs = (name: string) => (readWav(name).length / SR) * 1000;
const seedOf = (...xs: (string | number)[]) => [...xs.join("|")].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261);

interface Placed {
  k: number;
  name: string;
  at: number;
}
interface Spot {
  name: string;
  k: number;
  onset: number;
  end: number;
}
/** One session: the same seed gives the same replies, room, neighbour and phase whatever the lines. */
function session(model: Model, C: number, D: number, seed: number, nReplies: number, lines: Placed[], barge: boolean): { res: Result; spots: Spot[] } {
  const r = rng(seed);
  const order = [...REPLIES].sort(() => r() - 0.5).slice(0, nReplies);
  const nb = r() < 0.5 ? "chat" : "menu";
  const nbStart = -r() * 4000;
  const phase = r() * 40;
  const clip = voice(CLIP, model);
  const clipMs = (clip.played.length / SR) * 1000;
  const reps = order.map((n) => voice(n, model));
  const firstAt = clipMs + 1000;
  const firstReplyAt = firstAt + lenMs("enrol-en") + 1300;
  const lengthMs = reps.reduce((t, v) => t + (v.played.length / SR) * 1000 + 300 + GAP, firstReplyAt) + 2500;
  const cu = buildMix(null, 0, [["enrol-en", firstAt]], lengthMs, NB_DB, CUST);
  const room = new Float32Array(cu.x.length);
  const off = Math.floor(r() * (ROOM.length - room.length));
  room.set(ROOM.subarray(off, off + room.length));
  const nbx = buildMix(nb, nbStart, [], lengthMs, NB_DB).x;
  for (let i = 0; i < room.length; i++) room[i] += nbx[i];
  const res = runSession({
    mic: openMic(),
    ref: playRef(),
    clip,
    replies: reps,
    firstReplyAt,
    gapMs: GAP,
    echoDb: () => P + C,
    delayMs: D,
    phaseMs: phase,
    room,
    cust: cu.x,
    duckDb: 0,
    barge,
    lengthMs,
    cutTailMs: model === "speaker" ? 300 : 0,
    lines: lines.map((l) => ({ k: l.k, at: l.at, x: line(l.name).x })),
  });
  const spots = res.placed.map((p, i) => ({ name: lines[i].name, k: p.k, onset: p.t + line(lines[i].name).on, end: p.t + line(lines[i].name).end }));
  return { res, spots };
}
const replyMs = (model: Model, seed: number, k: number) => {
  const r = rng(seed);
  const order = [...REPLIES].sort(() => r() - 0.5);
  return (voice(order[k], model).played.length / SR) * 1000;
};

type Outcome = "never" | "before" | "sent" | "echo" | "unknown";
/** What became of a line: the first cut in its reply after its onset (a cut in that reply before it: "before"). */
function outcome(res: Result, s: Spot): { o: Outcome; b?: Barge } {
  const mine = res.barges.filter((b) => b.play === s.k);
  if (mine.some((b) => b.t <= s.onset)) return { o: "before" };
  const b = mine.find((x) => x.t > s.onset);
  if (!b) return { o: "never" };
  if (b.verdict === "heard" || b.verdict === "sent") return { o: "sent", b };
  return { o: b.echo ? "echo" : "unknown", b };
}
/** The first turn the normal gate opened after the line's onset: when, and where the audio it sent begins. */
function opened(res: Result, s: Spot): { t: number; from: number } | null {
  const e = res.log.find((x) => x.step.kind === "open" && x.t > s.onset);
  return e ? { t: e.t - s.onset, from: e.t - 40 * (e.step.back ?? 0) - s.onset } : null;
}

interface Tally {
  n: number;
  hit: number;
  kept: number;
  dropped: number;
  delays: number[];
}
const tally = (): Tally => ({ n: 0, hit: 0, kept: 0, dropped: 0, delays: [] });
function add(t: Tally, res: Result, s: Spot) {
  t.n++;
  const { o, b } = outcome(res, s);
  if (o === "sent") {
    t.hit++;
    t.delays.push(b!.t - s.onset);
    if (b!.sentFrom <= s.onset + 40) t.kept++;
  } else if (o === "echo" || o === "unknown") t.dropped++;
}
const pc = (k: number, n: number) => (n ? `${Math.round((100 * k) / n)}%` : "-").padStart(4);
const q = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))] : NaN);
const ms = (v: number) => (Number.isFinite(v) ? `${Math.round(v)}` : "-");
const show = (t: Tally) => `${pc(t.hit, t.n)} ${pc(t.kept, t.n)} ${ms(q(t.delays, 0.5)).padStart(5)}${t.dropped ? ` (-${t.dropped})` : ""}`;

const classes = { echo: 0, unknown: 0 };
/** Section 4: per C, the half-duplex control for section 1's order line, over the sessions where the short line was
 *  dropped and over all of them. */
const half = new Map<number, Record<"drop" | "all", { n: number; reached: number; kept: number }>>();
// 1. One drop.
console.log("\n1. ONE DROP: a short line 0.4-1.0 s into reply 2, then an order line in reply 3 (models, delays and short lines pooled)");
console.log("   short line: sent / dropped as echo / dropped unknown / never cut (or cut before it), of n");
console.log("   then the order line, in the sessions where the short line was dropped, against the same session without it:");
console.log("   cut in / start kept / median delay ms (-dropped)");
const one = new Map<number, { s: Record<Outcome, number>; drop: Tally; ctrl: Tally }>();
for (const C of COUPLINGS) {
  const row = { s: { never: 0, before: 0, sent: 0, echo: 0, unknown: 0 } as Record<Outcome, number>, drop: tally(), ctrl: tally() };
  for (const model of MODELS)
    for (const D of DELAYS)
      for (let s = 0; s < SEEDS; s++) {
        const seed = seedOf("casc1", model, C, D, s);
        const r = rng(seed ^ 0x9e3779b9);
        const short = `hero-en-${CUTS[s % CUTS.length]}`;
        const ord = ORDER[Math.floor(s / CUTS.length) % ORDER.length];
        const sAt = 400 + r() * 600;
        const oAt = 400 + r() * (replyMs(model, seed, 2) - 1600);
        const test = session(model, C, D, seed, 3, [{ k: 1, name: short, at: sAt }, { k: 2, name: ord, at: oAt }], true);
        const so = outcome(test.res, test.spots[0]);
        row.s[so.o]++;
        {
          const hd = session(model, C, D, seed, 3, [{ k: 2, name: ord, at: oAt }], false);
          const sp = hd.spots[0];
          // Reached Live: the normal gate opened during the line; start kept: that turn's audio begins within 40 ms of
          // the onset.
          const e = hd.res.log.find((x) => x.step.kind === "open" && x.t > sp.onset && x.t <= sp.end + 400);
          const kept = !!e && e.t - 40 * (e.step.back ?? 0) <= sp.onset + 40;
          if (!half.has(C)) half.set(C, { drop: { n: 0, reached: 0, kept: 0 }, all: { n: 0, reached: 0, kept: 0 } });
          for (const key of so.o === "echo" || so.o === "unknown" ? (["drop", "all"] as const) : (["all"] as const)) {
            const h = half.get(C)![key];
            h.n++;
            if (e) h.reached++;
            if (kept) h.kept++;
          }
        }
        if (so.o === "echo" || so.o === "unknown") {
          classes[so.o]++;
          add(row.drop, test.res, test.spots[1]);
          const ctrl = session(model, C, D, seed, 3, [{ k: 2, name: ord, at: oAt }], true);
          add(row.ctrl, ctrl.res, ctrl.spots[0]);
        }
      }
  one.set(C, row);
  const n = Object.values(row.s).reduce((a, b) => a + b, 0);
  console.log(`   C ${String(C).padStart(3)} | short ${row.s.sent}/${row.s.echo}/${row.s.unknown}/${row.s.never + row.s.before} of ${n} | order after the drop ${show(row.drop)} | same session, no short line ${show(row.ctrl)}`);
}
{
  const all = (k: "drop" | "ctrl") => [...one.values()].reduce((a, r) => ({ n: a.n + r[k].n, hit: a.hit + r[k].hit, kept: a.kept + r[k].kept, dropped: a.dropped + r[k].dropped, delays: [...a.delays, ...r[k].delays] }), tally());
  console.log(`   pooled: order after the drop ${show(all("drop"))} | without it ${show(all("ctrl"))}`);
}

// 2. Two drops.
console.log("\n2. TWO DROPS: short lines 0.4-1.0 s into replies 2 and 3, then the order line in reply 4 (models, delays and short lines pooled)");
console.log("   off = barge-in turned itself off before the order line; then the order line against the same session with barge-in");
console.log("   off from the start (today's half-duplex): the first turn the normal gate opens after the line's onset, the same");
console.log("   (within 40 ms in time and in where its audio begins), or how it differs");
let sessions = 0;
let offTotal = 0;
const mism: string[] = [];
for (const C of COUPLINGS) {
  let n = 0;
  let drops2 = 0;
  let off = 0;
  let cutAfterOff = 0;
  let same = 0;
  let noOpenBoth = 0;
  const after = tally();
  for (const model of MODELS)
    for (const D of DELAYS)
      for (let s = 0; s < SEEDS; s++) {
        const seed = seedOf("casc2", model, C, D, s);
        const r = rng(seed ^ 0x9e3779b9);
        const s1 = `hero-en-${CUTS[s % CUTS.length]}`;
        const s2 = `hero-en-${CUTS[(s + 1) % CUTS.length]}`;
        const ord = ORDER[Math.floor(s / CUTS.length) % ORDER.length];
        const a1 = 400 + r() * 600;
        const a2 = 400 + r() * 600;
        const oAt = 400 + r() * (replyMs(model, seed, 3) - 1600);
        const lines = [{ k: 1, name: s1, at: a1 }, { k: 2, name: s2, at: a2 }, { k: 3, name: ord, at: oAt }];
        const test = session(model, C, D, seed, 4, lines, true);
        n++;
        sessions++;
        const o1 = outcome(test.res, test.spots[0]).o;
        const o2 = outcome(test.res, test.spots[1]).o;
        for (const o of [o1, o2]) if (o === "echo" || o === "unknown") classes[o]++;
        if ((o1 === "echo" || o1 === "unknown") && (o2 === "echo" || o2 === "unknown")) drops2++;
        const spot = test.spots[2];
        const echoBefore = test.res.barges.filter((b) => b.verdict === "dropped" && b.echo && b.verdictAt! < spot.onset).length;
        if (echoBefore < 2) {
          add(after, test.res, spot);
          continue;
        }
        off++;
        offTotal++;
        cutAfterOff += test.res.barges.filter((b) => b.play === 3).length;
        const half = session(model, C, D, seed, 4, lines, false);
        const x = opened(test.res, spot);
        const y = opened(half.res, half.spots[2]);
        if (!x && !y) noOpenBoth++;
        if ((!x && !y) || (x && y && Math.abs(x.t - y.t) <= 40 && Math.abs(x.from - y.from) <= 40)) same++;
        else mism.push(`${model} C ${C} D ${D} s ${s} ${ord}: off ${x ? `${Math.round(x.t)}/${Math.round(x.from)}` : "none"}, half-duplex ${y ? `${Math.round(y.t)}/${Math.round(y.from)}` : "none"} (ms after the onset: opened/audio from)`);
      }
  console.log(`   C ${String(C).padStart(3)} | ${n} sessions, both short lines dropped ${drops2}, off ${off}: cut in reply 4 ${cutAfterOff}, the same as half-duplex ${same}/${off}${noOpenBoth ? ` (${noOpenBoth} with no turn in either)` : ""} | not off: the order line ${show(after)}`);
}
for (const m of mism.slice(0, 12)) console.log(`   differs: ${m}`);
if (mism.length > 12) console.log(`   ... ${mism.length - 12} more`);
console.log(`   R3's second clause on these sessions (no jump, no echo rise): turned itself off in ${offTotal} of ${sessions} (${pc(offTotal, sessions).trim()})`);

// 3. Classes.
console.log("\n3. THE SHORT LINES DROPPED, BY CLASS (sections 1 and 2)");
console.log(`   echo ${classes.echo}, unknown ${classes.unknown}`);

// 4. The half-duplex control.
console.log("\n4. THE HALF-DUPLEX CONTROL: section 1's order line in the same session with barge-in off from the start (today's product)");
console.log("   reached Live = the normal gate opened during the line; start kept = its audio begins within 40 ms of the onset");
{
  const tot = { drop: { n: 0, reached: 0, kept: 0 }, all: { n: 0, reached: 0, kept: 0 } };
  const txt = (h: { n: number; reached: number; kept: number }) => `reached ${pc(h.reached, h.n)}, start kept ${pc(h.kept, h.n)} (n ${h.n})`;
  for (const C of COUPLINGS) {
    const h = half.get(C)!;
    for (const key of ["drop", "all"] as const) {
      tot[key].n += h[key].n;
      tot[key].reached += h[key].reached;
      tot[key].kept += h[key].kept;
    }
    console.log(`   C ${String(C).padStart(3)} | sessions where the short line was dropped: ${txt(h.drop)} | all sessions: ${txt(h.all)}`);
  }
  console.log(`   pooled | sessions where the short line was dropped: ${txt(tot.drop)} | all sessions: ${txt(tot.all)}`);
}
