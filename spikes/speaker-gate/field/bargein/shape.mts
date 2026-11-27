// Bar "S" (kibo-59, 11-27 about 11:25 KST, written before any number) for barge-in rules that use the reference's
// shape (E1, E2). Sessions as in cascade.mts (greeting clip, enrol-en anchors the gate, KIBO at -24 dBFS, customer
// -26, lines placed relative to their reply's start), scored on the replies after the first, with three echo models:
// clean and speaker (echo.ts) and canceller (speaker plus session.ts `canceller`: wandering level, re-adapt bursts, a
// residue that follows loudness, not shape). Neighbours at -36: the rehearsal's chat and menu loops (1.5 s pauses) and
// "cont", the chat clips back to back with no pause. No API calls.
//   npx tsx spikes/speaker-gate/field/bargein/shape.mts --field <export> [--gate <loudGate.ts>] [--quick]
// S1 steady -40..-5 dB: 0 false cut-ins, nobody talking and only the neighbour.
// S2 armed (a build with armLog()) with the neighbour talking: >= 90% of replies at -40..-25 dB, <= 5% at 0 dB.
// S3 order lines over KIBO with the neighbour, -40..-25 dB: cut in >= 95% and start kept >= 95%, per cell.
// S4 +10 dB jump, every row: <= 2 self-cuts per session, none after off; no jump with two short early lines: off <= 2%.
// S5 real customer cut-ins dropped or held after cutting KIBO: <= 2% (full and cut-short lines together).
// S6 after a short early line, the next order line cuts in >= 95% with the start kept >= 95%.
// S7 KIBO's own voice sent to Live: 0 sessions on the +10 rows; +15 and +20 reported.
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildMix, readWav, SR, useFixtures } from "../firstline/mix";
import { arg, besideGate, field, load, sha } from "../firstline/paths";
import { decodeMp3, noise, rng, scaleTo, unitEcho, type Model } from "./echo";
import { runSession, type Barge, type Mic, type Ref, type Result, type Voice } from "./session";

const here = dirname(fileURLToPath(import.meta.url));
const f = field(here);
const greet = join(resolve(f.fixtures, "../../.."), "public/audio/greeting");
const work = join(here, "work");
// The rehearsal's clips, copied into work/fx-shape with, when the bench TTS is there, the one-word answers "Yes." and
// its Korean counterpart "ne" (Achird short1, as bargein.mts). Each file lands by rename.
const tts = resolve(arg("--tts") ?? join(here, "../../bench/audio/src/tts"));
const fx = join(work, "fx-shape");
mkdirSync(fx, { recursive: true });
const place = (src: string, name: string) => {
  const tmp = join(fx, `${name}.${process.pid}.tmp`);
  copyFileSync(src, tmp);
  renameSync(tmp, join(fx, name));
};
for (const n of readdirSync(f.fixtures)) if (n.endsWith(".wav")) place(join(f.fixtures, n), n);
const WORDS: string[] = [];
for (const [src, name] of [["Achird-short1-en", "word-yes-en"], ["Achird-short1-ko", "word-ne-ko"]])
  if (existsSync(join(tts, `${src}.wav`))) {
    place(join(tts, `${src}.wav`), `${name}.wav`);
    WORDS.push(name);
  }
useFixtures(fx);
const QUICK = process.argv.includes("--quick");
const ONLY = arg("--only");
const micPath = besideGate(f.gate, "openMic.ts");
const refPath = besideGate(f.gate, "playRef.ts");
const openMic: () => Mic = (await load(micPath)).openMic;
const playRef: () => Ref = (await load(refPath)).playRef;
console.log(`build: loudGate ${sha(f.gate)}, openMic ${sha(micPath)}, playRef ${sha(refPath)}${QUICK ? "  (--quick: fewer seeds)" : ""}`);

type Echo = Model | "canceller";
type Nb = "none" | "chat" | "menu" | "cont";
const P = -24;
const CUST = -26;
const NB_DB = -36;
const GAP = 1200;
const CLIP = "open/greetingDine-ko";
const REPLIES = ["greeting-en", "greeting-ko", "greeting-ja", "greeting-zh", "greetingDine-es", "greetingDine-fr"];
const ORDER = ["hero-en", "enrol-en", "hero-ko", "enrol-ko"];
const CUTS = [600, 800, 1000, 1200];
const ECHOES: Echo[] = ["clean", "speaker", "canceller"];
const NBS: Nb[] = ["chat", "menu", "cont"];
const DELAYS = [40, 120, 250];
const SEEDS = QUICK ? 1 : 3;

const voices = new Map<string, Voice>();
function voice(name: string, e: Echo): Voice {
  const model: Model = e === "clean" ? "clean" : "speaker";
  const key = `${name}|${model}`;
  if (!voices.has(key)) {
    const played = scaleTo(decodeMp3(join(greet, `${name}.mp3`), work, name), P);
    voices.set(key, { played, echo: unitEcho(played, model) });
  }
  return voices.get(key)!;
}
const clips = new Map<string, { x: Float32Array; on: number; end: number }>();
function line(name: string, db = CUST) {
  const key = `${name}@${db}`;
  if (!clips.has(key)) {
    let x: Float32Array;
    const cut = /^hero-en-(\d+)$/.exec(name);
    if (cut) {
      const hero = readWav("hero-en");
      let on = 0;
      while (on < hero.length && Math.abs(hero[on]) < 0.01) on++;
      const n = Math.min(hero.length, on + Math.round((Number(cut[1]) / 1000) * SR));
      x = hero.slice(0, n);
      const fade = Math.round(0.02 * SR);
      for (let i = 0; i < fade; i++) x[n - 1 - i] *= i / fade;
    } else x = readWav(name);
    x = scaleTo(x, db);
    let a = 0;
    while (a < x.length && Math.abs(x[a]) <= 1e-4) a++;
    let b = x.length - 1;
    while (b > a && Math.abs(x[b]) <= 1e-4) b--;
    clips.set(key, { x, on: (a / SR) * 1000, end: (b / SR) * 1000 });
  }
  return clips.get(key)!;
}
const ROOM = noise(SR * 240, -60, 7);
const lenMs = (name: string) => (readWav(name).length / SR) * 1000;
const seedOf = (...xs: (string | number)[]) => [...xs.join("|")].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261);
/** The neighbour at the microphone: a rehearsal loop (1.5 s pauses), or the chat clips back to back ("cont"). */
function neighbour(nb: Nb, startMs: number, lengthMs: number): Float32Array | null {
  if (nb === "none") return null;
  if (nb !== "cont") return buildMix(nb, startMs, [], lengthMs, NB_DB).x;
  const lines: [string, number][] = [];
  for (let t = startMs, i = 0; t < lengthMs; i++) {
    const name = `chat-${["Charon", "Puck", "Fenrir"][i % 3]}`;
    lines.push([name, t]);
    t += lenMs(name);
  }
  return buildMix(null, 0, lines, lengthMs, NB_DB, NB_DB).x;
}

interface Placed {
  k: number;
  name: string;
  at: number;
  /** The line's speech RMS, dBFS (CUST if not given). */
  db?: number;
}
interface Spot {
  name: string;
  k: number;
  onset: number;
  end: number;
}
interface Run {
  res: Result;
  spots: Spot[];
  mic: Mic & { armLog?(): { gap: number | null; armed: boolean; able?: boolean; c?: number | null; point?: number | null; lag?: number | null }[] };
  offAt: number | null;
}
function session(e: Echo, nb: Nb, C: number, D: number, seed: number, nReplies: number, lines: Placed[], o: { jump?: number; trace?: boolean } = {}): Run {
  const r = rng(seed);
  const order = [...REPLIES].sort(() => r() - 0.5).slice(0, nReplies);
  const nbStart = -r() * 4000;
  const phase = r() * 40;
  const clip = voice(CLIP, e);
  const clipMs = (clip.played.length / SR) * 1000;
  const reps = order.map((n) => voice(n, e));
  const firstAt = clipMs + 1000;
  const firstReplyAt = firstAt + lenMs("enrol-en") + 1300;
  const lengthMs = reps.reduce((t, v) => t + (v.played.length / SR) * 1000 + 300 + GAP, firstReplyAt) + 2500;
  const cu = buildMix(null, 0, [["enrol-en", firstAt]], lengthMs, NB_DB, CUST);
  const room = new Float32Array(cu.x.length);
  const off = Math.floor(r() * (ROOM.length - room.length));
  room.set(ROOM.subarray(off, off + room.length));
  const nbx = neighbour(nb, nbStart, lengthMs);
  if (nbx) for (let i = 0; i < room.length; i++) room[i] += nbx[i];
  const mic = openMic() as Run["mic"];
  // When the build turned barge-in off (bargeLog().off), on the session clock.
  let fi = 0;
  let offAt: number | null = null;
  const frame = mic.frame.bind(mic);
  mic.frame = (...a: Parameters<Mic["frame"]>) => {
    fi++;
    const st = frame(...a);
    if (offAt === null && mic.bargeLog?.().off) offAt = phase + 40 * fi;
    return st;
  };
  const res = runSession({
    mic,
    ref: playRef(),
    clip,
    replies: reps,
    firstReplyAt,
    gapMs: GAP,
    echoDb: (k) => P + C + (k >= 2 ? (o.jump ?? 0) : 0),
    delayMs: D,
    phaseMs: phase,
    room,
    cust: cu.x,
    duckDb: 0,
    barge: true,
    lengthMs,
    cutTailMs: e === "clean" ? 0 : 300,
    trace: o.trace ?? false,
    lines: lines.map((l) => ({ k: l.k, at: l.at, x: line(l.name, l.db).x })),
    canceller: e === "canceller" ? { seed: seed ^ 0x2545f491 } : undefined,
  });
  const spots = res.placed.map((p, i) => ({ name: lines[i].name, k: p.k, onset: p.t + line(lines[i].name, lines[i].db).on, end: p.t + line(lines[i].name, lines[i].db).end }));
  return { res, spots, mic, offAt };
}
const replyMs = (e: Echo, seed: number, k: number) => {
  const r = rng(seed);
  const order = [...REPLIES].sort(() => r() - 0.5);
  return (voice(order[k], e).played.length / SR) * 1000;
};
type Outcome = "never" | "before" | "sent" | "held";
function outcome(res: Result, s: Spot): { o: Outcome; b?: Barge } {
  const mine = res.barges.filter((b) => b.play === s.k);
  if (mine.some((b) => b.t <= s.onset)) return { o: "before" };
  const b = mine.find((x) => x.t > s.onset);
  if (!b) return { o: "never" };
  if (b.verdict === "heard" || b.verdict === "sent") return { o: "sent", b };
  return { o: "held", b };
}
const pc = (k: number, n: number) => (n ? `${Math.round((100 * k) / n)}%` : "-").padStart(4);
const q = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))] : NaN);
const verdict: Record<string, boolean> = {};
const run = (s: string) => !ONLY || ONLY.split(",").includes(s);

// S1 and S2: steady sessions of six replies, no customer line after the first order.
if (run("1") || run("2")) {
  console.log("\nS1 FALSE CUT-INS and S2 ARMED (six replies; replies 2-6 scored; delays pooled)");
  console.log("   per echo model and neighbour: C: false cut-ins, armed replies / replies (median gap dB; where the build reports a fit:");
  console.log("   the coupling used - C at the 10th and 50th percentile, the point slope - C at the 50th, the commonest lag in frames)");
  let s1 = 0;
  let s2ok = true;
  for (const e of ECHOES)
    for (const nb of ["none", ...NBS] as Nb[]) {
      const row: string[] = [];
      for (const C of [-40, -35, -30, -25, -20, -15, -10, -5, 0]) {
        let cuts = 0;
        let armed = 0;
        let armedOnly = 0;
        let n = 0;
        const gaps: number[] = [];
        const bias: number[] = [];
        const pt: number[] = [];
        const lags: number[] = [];
        for (const D of DELAYS)
          for (let s = 0; s < SEEDS; s++) {
            const x = session(e, nb, C, D, seedOf("s1", e, nb, C, D, s), 6, []);
            cuts += x.res.barges.filter((b) => b.play >= 1).length;
            const log = x.mic.armLog?.() ?? [];
            for (const a of log.slice(2)) {
              n++;
              // A build with a test at the trigger (E2) can cut in whenever barge-in is not off: S2 counts that.
              if (a.able ?? a.armed) armed++;
              if (a.armed) armedOnly++;
              if (a.gap !== null) gaps.push(a.gap);
              if (a.c != null) bias.push(a.c - C);
              if (a.point != null) pt.push(a.point - C);
              if (a.lag != null) lags.push(a.lag);
            }
          }
        if (C <= -5) s1 += cuts;
        // S2's 0 dB clause is for A18's arming: E1's arming in an E2 build.
        if (nb !== "none" && n && ((C <= -25 && armed / n < 0.9) || (C === 0 && armedOnly / n > 0.05))) s2ok = false;
        const sg = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(0)}`;
        const mode = lags.length ? [...new Set(lags)].sort((a, b) => lags.filter((x) => x === b).length - lags.filter((x) => x === a).length)[0] : null;
        const fitTxt = bias.length ? `; ${sg(q(bias, 0.1))}/${sg(q(bias, 0.5))} pt ${sg(q(pt, 0.5))} lag ${mode}` : "";
        row.push(`${C}: ${cuts}, ${n ? `${armed}/${n} (${q(gaps, 0.5).toFixed(0)}${fitTxt})` : "-"}`);
      }
      console.log(`   ${e.padEnd(9)} ${nb.padEnd(4)} | ${row.join(" | ")}`);
    }
  verdict.S1 = s1 === 0;
  verdict.S2 = s2ok;
}

// S3 order lines and S5 drops: one line in reply 3, with each neighbour.
if (run("3") || run("5")) {
  console.log("\nS3 ORDER LINES OVER KIBO and S5 (the line in reply 3; the four order lines and the cut-short lines; per echo model, neighbour and C)");
  console.log("   order lines: cut in / start kept pooled over delays (n), then the worst delay cell's cut in / start kept; cut-short lines: cut in");
  let s3ok = true;
  let s5cut = 0;
  let s5drop = 0;
  for (const e of ECHOES)
    for (const nb of NBS) {
      const row: string[] = [];
      for (const C of [-40, -35, -30, -25, -20, -15]) {
        let n = 0;
        let hit = 0;
        let kept = 0;
        let sn = 0;
        let scut = 0;
        let worstHit = 1;
        let worstKept = 1;
        for (const D of DELAYS) {
          const [n0, h0, k0] = [n, hit, kept];
          for (let s = 0; s < SEEDS * 4; s++) {
            const seed = seedOf("s3", e, nb, C, D, s);
            const r = rng(seed ^ 0x9e3779b9);
            const at = 400 + r() * (replyMs(e, seed, 2) - 1600);
            for (const name of [ORDER[s % 4], `hero-en-${CUTS[s % 4]}`]) {
              const x = session(e, nb, C, D, seed, 3, [{ k: 2, name, at }]);
              const { o, b } = outcome(x.res, x.spots[0]);
              const full = ORDER.includes(name);
              if (o === "sent" || o === "held") s5cut++;
              if (o === "held") s5drop++;
              if (full) {
                n++;
                if (o === "sent") {
                  hit++;
                  if (b!.sentFrom <= x.spots[0].onset + 40) kept++;
                }
              } else {
                sn++;
                if (o === "sent") scut++;
              }
            }
          }
          worstHit = Math.min(worstHit, (hit - h0) / (n - n0));
          worstKept = Math.min(worstKept, (kept - k0) / (n - n0));
        }
        if (C <= -25 && (worstHit < 0.95 || worstKept < 0.95)) s3ok = false;
        row.push(`${C}: ${pc(hit, n)} ${pc(kept, n)} (${n}) worst ${pc(Math.round(worstHit * 100), 100)} ${pc(Math.round(worstKept * 100), 100)}; short ${pc(scut, sn)}`);
      }
      console.log(`   ${e.padEnd(9)} ${nb.padEnd(4)} | ${row.join(" | ")}`);
    }
  verdict.S3 = s3ok;
  verdict.S5 = s5cut > 0 ? s5drop / s5cut <= 0.02 : true;
  console.log(`   S5: ${s5drop} of ${s5cut} cut-ins held or dropped`);
}

// S4 and S7: jumps at reply 3, six replies, nobody or each neighbour.
if (run("4") || run("7")) {
  console.log("\nS4 and S7 JUMPS at reply 3 (six replies; delays and neighbours pooled: none, chat, menu, cont)");
  console.log("   C before the jump: self-cuts, worst session, turned off, cuts after off, sessions that sent KIBO's voice (seconds)");
  let s4ok = true;
  let s7ok = true;
  for (const jump of [10, 15, 20])
    for (const e of ECHOES) {
      const row: string[] = [];
      for (const C of [-40, -30, -25, -20, -18, -16, -14, -12, -10]) {
        let cuts = 0;
        let worst = 0;
        let offs = 0;
        let after = 0;
        let sent = 0;
        let kibo = 0;
        for (const D of DELAYS)
          for (const nb of ["none", ...NBS] as Nb[])
            for (let s = 0; s < SEEDS; s++) {
              const x = session(e, nb, C, D, seedOf("s4", e, nb, C, D, jump, s), 6, [], { jump, trace: true });
              const b = x.res.barges.filter((q) => q.play >= 1);
              cuts += b.length;
              worst = Math.max(worst, b.length);
              if (x.offAt !== null) {
                offs++;
                after += b.filter((q) => q.t > x.offAt!).length;
              }
              const through = b.filter((q) => q.verdict === "heard" || q.verdict === "sent");
              if (through.length) sent++;
              for (const q of through) kibo += x.res.trace!.filter((fr) => fr.t > q.sentFrom && fr.t <= q.t + 1000 && fr.echo > -60).length * 40;
            }
        if (jump === 10 && (worst > 2 || after > 0)) s4ok = false;
        if (jump === 10 && sent > 0) s7ok = false;
        row.push(`${C}: ${cuts} w${worst} off ${offs} after ${after} sent ${sent} (${(kibo / 1000).toFixed(1)} s)`);
      }
      console.log(`   +${jump} ${e.padEnd(9)} | ${row.join(" | ")}`);
    }
  verdict.S4jump = s4ok;
  verdict.S7 = s7ok;
}

// S4's second clause and S6: two short early lines (replies 2 and 3), then an order line (reply 4); and one short
// early line (reply 2) then an order line (reply 3), against the same session without it.
if (run("4") || run("6")) {
  console.log("\nS4 (no jump, two short early lines) and S6 (cascade) (each neighbour; models, delays, C -40..-25 pooled)");
  let n2 = 0;
  let off2 = 0;
  let n6 = 0;
  let hit6 = 0;
  let kept6 = 0;
  let c6 = 0;
  let ck6 = 0;
  let arm1 = 0;
  let armC = 0;
  for (const e of ECHOES)
    for (const nb of NBS)
      for (const C of [-40, -35, -30, -25])
        for (const D of DELAYS)
          for (let s = 0; s < SEEDS * 2; s++) {
            const seed = seedOf("s6", e, nb, C, D, s);
            const r = rng(seed ^ 0x9e3779b9);
            const ord = ORDER[s % 4];
            const a1 = 400 + r() * 600;
            const a2 = 400 + r() * 600;
            const oAt = 400 + r() * (replyMs(e, seed, 2) - 1600);
            const oAt3 = 400 + r() * (replyMs(e, seed, 3) - 1600);
            const short1 = `hero-en-${CUTS[s % 4]}`;
            const short2 = `hero-en-${CUTS[(s + 1) % 4]}`;
            const two = session(e, nb, C, D, seed, 4, [{ k: 1, name: short1, at: a1 }, { k: 2, name: short2, at: a2 }, { k: 3, name: ord, at: oAt3 }]);
            n2++;
            if (two.offAt !== null && two.offAt < two.spots[2].onset) off2++;
            const one = session(e, nb, C, D, seed, 3, [{ k: 1, name: short1, at: a1 }, { k: 2, name: ord, at: oAt }]);
            const ctl = session(e, nb, C, D, seed, 3, [{ k: 2, name: ord, at: oAt }]);
            const a = outcome(one.res, one.spots[1]);
            const c = outcome(ctl.res, ctl.spots[0]);
            // The order line is in reply 3: armLog entry 3 (entry 0 is the greeting clip).
            if (one.mic.armLog?.()[3]?.armed) arm1++;
            if (ctl.mic.armLog?.()[3]?.armed) armC++;
            n6++;
            if (a.o === "sent") {
              hit6++;
              if (a.b!.sentFrom <= one.spots[1].onset + 40) kept6++;
            }
            if (c.o === "sent") {
              c6++;
              if (c.b!.sentFrom <= ctl.spots[0].onset + 40) ck6++;
            }
          }
  console.log(`   two short early lines, no jump: turned off before the order line in ${off2} of ${n2} (${pc(off2, n2).trim()})`);
  console.log(`   after one short early line, the next order line: cut in ${pc(hit6, n6).trim()}, start kept ${pc(kept6, n6).trim()} (n ${n6}); same sessions without it: ${pc(c6, n6).trim()}, ${pc(ck6, n6).trim()}`);
  console.log(`   the order line's reply armed (E1's arming, where the build has it): ${arm1} of ${n6} after the short line, ${armC} of ${n6} without it`);
  verdict.S4noJump = off2 / n2 <= 0.02;
  verdict.S6 = hit6 / n6 >= 0.95 && kept6 / n6 >= 0.95;
}

// F1 (kibo-59): does the neighbour's power count as unexplained and help a quiet customer over? hero-en at lower levels
// in reply 3, nobody else against each neighbour; C -30 and -40, models and delays pooled. (A neighbour alone cutting
// in is S1.)
if (run("f1")) {
  console.log("\nF1 A QUIET CUSTOMER WITH AND WITHOUT THE NEIGHBOUR (hero-en in reply 3; C -40 and -30, models and delays pooled; the gate anchored on enrol-en at -26)");
  console.log("   customer dBFS: cut in / start kept (n), per neighbour");
  for (const nb of ["none", ...NBS] as Nb[]) {
    const row: string[] = [];
    for (const db of [-26, -30, -32, -34, -36]) {
      let n = 0;
      let hit = 0;
      let kept = 0;
      for (const e of ECHOES)
        for (const C of [-40, -30])
          for (const D of DELAYS)
            for (let s = 0; s < SEEDS * 2; s++) {
              const seed = seedOf("f1", e, nb, C, D, s);
              const r = rng(seed ^ 0x9e3779b9);
              const at = 400 + r() * (replyMs(e, seed, 2) - 1600);
              const x = session(e, nb, C, D, seed, 3, [{ k: 2, name: "hero-en", at, db }]);
              const { o, b } = outcome(x.res, x.spots[0]);
              n++;
              if (o === "sent") {
                hit++;
                if (b!.sentFrom <= x.spots[0].onset + 40) kept++;
              }
            }
      row.push(`${db}: ${pc(hit, n)} ${pc(kept, n)} (${n})`);
    }
    console.log(`   ${nb.padEnd(4)} | ${row.join(" | ")}`);
  }
}

// F2 (kibo-59): short lines, now that nothing is held: how many cut in and are sent whole (start kept).
if (run("f2")) {
  console.log("\nF2 SHORT LINES (reply 3; C -40..-25, models and delays pooled): cut in / sent whole (start kept) (n), per neighbour");
  // --short a,b,c: these lines instead (the default list's output is unchanged).
  const shorts = arg("--short")?.split(",") ?? [...CUTS.map((c) => `hero-en-${c}`), "pay-en", "yes-en", ...WORDS];
  for (const name of shorts) {
    const row: string[] = [];
    for (const nb of ["none", ...NBS] as Nb[]) {
      let n = 0;
      let hit = 0;
      let kept = 0;
      for (const e of ECHOES)
        for (const C of [-40, -35, -30, -25])
          for (const D of DELAYS)
            for (let s = 0; s < SEEDS; s++) {
              const seed = seedOf("f2", e, nb, C, D, name, s);
              const r = rng(seed ^ 0x9e3779b9);
              const at = 400 + r() * (replyMs(e, seed, 2) - 1600);
              const x = session(e, nb, C, D, seed, 3, [{ k: 2, name, at }]);
              const { o, b } = outcome(x.res, x.spots[0]);
              n++;
              if (o === "sent") {
                hit++;
                if (b!.sentFrom <= x.spots[0].onset + 40) kept++;
              }
            }
      row.push(`${nb}: ${pc(hit, n)} ${pc(kept, n)} (${n})`);
    }
    console.log(`   ${name.padEnd(13)} | ${row.join(" | ")}`);
  }
  if (!WORDS.length) console.log("   (word-yes-en and word-ne-ko skipped: no bench TTS folder)");
}

console.log("\nBAR S");
for (const [k, v] of Object.entries(verdict)) console.log(`   ${k}: ${v ? "PASS" : "FAIL"}`);
console.log("   A pass with the clean and speaker models alone is not a go; the claim stays offline, modelled echo.");
