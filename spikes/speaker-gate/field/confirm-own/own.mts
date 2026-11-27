// Bar T's bench (README.md): may a spoken turn confirm? Replays whole sessions frame by frame through a build's
// openMic (the phone's gate, as useLiveVoice feeds it) and records every turn that carries the test material at the
// review; judge.mts scores the records against T.
//
//   npx tsx spikes/speaker-gate/field/confirm-own/own.mts --gate <dir>/loudGate.ts --fx <dir> --out <file.jsonl>
//       [--tts <dir>] [--noise <dBFS>] [--seeds <n>] [--only T1|T2|T3]
//
// --gate: a build's src/lib/voice/loudGate.ts; openMic.ts is read from the same folder. --fx: the e2e/fixtures/open
// clips plus neighbour-yes-ko.wav and wait-ko.wav (feat/field-open bfbcab2). --tts: the speaker-gate bench's TTS cache
// (spikes/speaker-gate/bench/audio/src/tts), read only. --noise: a steady room floor at that RMS under everything
// (default none: the Live harness's digital silence).
//
// A session, as scripts/rehearse-open.ts plays it (FAKE_MIC: each clip scaled so its samples over 1e-4 have the given
// RMS; no room, no echo path), at the clips' own 24 kHz (the hook measures frames before it downsamples): the phone's
// greeting clip (3 s, deaf; its window hears the room), then the customer's enrol, order and pay lines, each followed
// by KIBO's reply (deaf: nothing heard then moves the level), then 1.2 to 1.5 s of ready, then the test material. A
// neighbour may babble from the tap (the harness's chat clips, 1.5 s apart). Drift ("anchor 4 dB further down", T4):
// at the review the current anchor is lowered 4 dB with no change of hands, as more downward learning would leave it,
// and the highest anchor keeps its value; this needs a bench-only `nudge(db)` on the build's openMic and loudGate (hooks.diff)
// (a build that learns only upward cannot drift down, so --no-drift skips it).
//
// Recorded per trial: the turns open at the material's start or opened before it ended (and, apart, those since the
// last answer that closed before it), each with the build's `own`
// (on its close step if the build decides there, else on its open step), the frames that went up and, when the build
// gives them, each frame's speech flag and the current and highest anchors at the close. A turn still open when the
// reply begins is not own (7759e59's rule; the bench's replies begin only between order lines). The utterance is
// heard.ts's: own only if every turn was own and ended in the epoch at the decision; nothing sent, nothing confirmed.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { decodeWav, rng } from "../../bench/audio";

const arg = (k: string, d?: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i >= 0 ? process.argv[i + 1] : d;
};
const GATE = resolve(arg("gate") ?? "src/lib/voice/loudGate.ts");
const FX = resolve(arg("fx") ?? "e2e/fixtures/open");
const TTS = resolve(arg("tts") ?? "spikes/speaker-gate/bench/audio/src/tts");
const OUT = resolve(arg("out") ?? "own.jsonl");
const NOISE = arg("noise") === undefined ? null : Number(arg("noise"));
/** Seeds per clip; even seeds are the choosing half, odd ones the held-out half (judge.mts). */
const SEEDS = Number(arg("seeds") ?? "20");
const ONLY = arg("only");
const NO_DRIFT = process.argv.includes("--no-drift");
const SR = 24000;
const FRAME = (SR * 40) / 1000;
const FRAME_MS = 40;
type TurnOut = { anchor: number | null; frames: number[]; flags?: boolean[]; cur?: number | null; hi?: number | null };
type Step = { kind: string; own?: boolean; turn?: TurnOut };
type Mic = {
  frame(db: number, deaf: boolean, clip?: boolean, barge?: boolean, ref?: number | null): Step;
  answered(): void;
  epoch(): number;
  level(): number | null;
  anchored(): boolean;
};
const { openMic } = (await import(pathToFileURL(join(dirname(GATE), "openMic.ts")).href)) as { openMic: () => Mic };
const { frameDb } = (await import(pathToFileURL(GATE).href)) as { frameDb: (x: Float32Array) => number };

const cache = new Map<string, Float32Array>();
function load(path: string): Float32Array {
  let x = cache.get(path);
  if (!x) {
    const w = decodeWav(readFileSync(path));
    if (w.rate !== SR) throw new Error(`${path}: ${w.rate} Hz, the bench expects ${SR}`);
    x = w.x;
    cache.set(path, x);
  }
  return x;
}
const clipOf = (s: string) => load(s.startsWith("tts:") ? join(TTS, `${s.slice(4)}.wav`) : join(FX, `${s.slice(3)}.wav`));
/** The harness's gain: the samples over 1e-4 get this RMS. */
function at(x: Float32Array, db: number): Float32Array {
  let s = 0;
  let n = 0;
  for (const v of x) if (Math.abs(v) > 1e-4) {
    s += v * v;
    n++;
  }
  const g = 10 ** ((db - 10 * Math.log10(s / Math.max(n, 1) + 1e-12)) / 20);
  return x.map((v) => v * g);
}

const C = -26;
type Lang = "ko" | "en";
const BABBLE: Record<Lang, string[]> = {
  ko: ["fx:chat-Charon-ko", "fx:chat-Puck-ko", "fx:chat-Fenrir-ko"],
  en: ["fx:chat-Charon", "fx:chat-Puck", "fx:chat-Fenrir"],
};
type Part = { clip: string; cutMs?: number; at: number; db: number; who: "customer" | "neighbour" };
type Test = {
  lang: Lang;
  /** The customer's voice: null for the fixtures' (enrol/hero/pay-<lang>), else a bench voice's enrol/hero/pay. */
  voice: string | null;
  /** dB under C for the order's three lines. */
  order: [number, number, number];
  /** At the review, lower the current anchor this many dB (T4's drift). */
  nudge: number;
  babbleDb: number | null;
  /** The babble goes on under the material (else it stops 1.5 s before). */
  babbleOn: boolean;
  parts: Part[];
  seed: number;
};
type Turn = { own: boolean; openedAt: number; closedEpoch: number | null; cut: boolean; t?: TurnOut };

function session(t: Test) {
  const r = rng(t.seed).next;
  const LEN = 110 * SR;
  const cust = new Float32Array(LEN);
  const nb = new Float32Array(LEN);
  const put = (dst: Float32Array, x: Float32Array, ms: number) => {
    const o = Math.round((ms * SR) / 1000);
    for (let i = 0; i < x.length && o + i < LEN; i++) dst[o + i] += x[i];
  };
  if (t.babbleDb !== null) {
    const list = BABBLE[t.lang].map((n) => at(clipOf(n), t.babbleDb!));
    let ms = 300 + r() * 1500;
    for (let i = Math.floor(r() * 3); ms < 105_000; i++) {
      put(nb, list[i % 3], ms);
      ms += (list[i % 3].length / SR) * 1000 + 1500;
    }
  }
  let noise: Float32Array | null = null;
  if (NOISE !== null) {
    noise = new Float32Array(LEN);
    const g = 10 ** (NOISE / 20);
    for (let i = 0; i < LEN; i += 2) {
      const u = Math.max(r(), 1e-12);
      const v = r();
      const m = Math.sqrt(-2 * Math.log(u));
      noise[i] = g * m * Math.cos(2 * Math.PI * v);
      if (i + 1 < LEN) noise[i + 1] = g * m * Math.sin(2 * Math.PI * v);
    }
  }
  const mic = openMic() as Mic & { nudge?: (db: number) => void };
  const names = ["enrol", "hero", "pay"].map((k) => (t.voice === null ? `fx:${k}-${t.lang}` : `tts:${t.voice}-${k}-${t.lang}`));
  const order = names.map((n, k) => at(clipOf(n), C - t.order[k] + (r() - 0.5)));
  let f = 0;
  const x = new Float32Array(FRAME);
  const ms = () => f * FRAME_MS;
  const turns: Turn[] = [];
  const step = (deaf: boolean, clip = false) => {
    const o = f * FRAME;
    for (let i = 0; i < FRAME; i++) x[i] = cust[o + i] + nb[o + i] + (noise ? noise[o + i] : 0);
    const s = mic.frame(frameDb(x), deaf, clip, false, null);
    f++;
    if (s.kind === "open") turns.push({ own: !!s.own, openedAt: ms() - FRAME_MS, closedEpoch: null, cut: false });
    if (s.kind === "close" && turns.length && turns[turns.length - 1].closedEpoch === null) {
      const last = turns[turns.length - 1];
      if (typeof s.own === "boolean") last.own = s.own;
      if (s.turn) last.t = s.turn;
      last.closedEpoch = mic.epoch();
    }
    return s;
  };
  // The greeting clip: 3.0 s, deaf; the babble is there from the tap.
  while (ms() < 3000) step(true, true);
  let anchorFirst: number | null = null;
  let cutTurns = 0;
  /** Turns opened from each order line's start to its close (more than 1: the line went up in pieces). */
  const orderTurns: number[] = [];
  for (let k = 0; k < order.length; k++) {
    const startAt = ms() + 400 + r() * 400;
    put(cust, order[k], startAt);
    const endAt = startAt + (order[k].length / SR) * 1000;
    let closed = false;
    const before = turns.length;
    while (!closed || ms() < endAt) {
      const s = step(false);
      if (s.kind === "close" && ms() > endAt) closed = true;
      if (ms() > endAt + 12_000) break;
    }
    orderTurns.push(turns.filter((u, i) => i >= before && u.openedAt >= startAt - 200).length);
    if (k === 0) anchorFirst = mic.level();
    const replyAt = ms() + 600 + r() * 400;
    while (ms() < replyAt) step(false);
    const last = turns[turns.length - 1];
    if (last && last.closedEpoch === null) {
      // A turn still open when the reply begins (a neighbour's, here) is not own.
      last.own = false;
      last.cut = true;
      last.closedEpoch = mic.epoch();
      cutTurns++;
    }
    mic.answered();
    const replyEnd = ms() + [6000, 7000, 4000][k] + (r() - 0.5) * 3000;
    while (ms() < replyEnd) step(true);
  }
  if (t.nudge) {
    if (!mic.nudge) throw new Error("this build has no bench nudge(); pass --no-drift");
    mic.nudge(t.nudge);
  }
  const reviewAt = ms();
  const t0 = ms() + 1200 + r() * 300;
  if (!t.babbleOn) {
    const cut = Math.round(((t0 - 1500) * SR) / 1000);
    for (let i = Math.max(0, cut); i < LEN; i++) nb[i] = 0;
  }
  const anchorReview = mic.level();
  let endAll = t0;
  for (const p of t.parts) {
    // The whole line at its level, then its start lost (I-515: on Live the line was said whole and the phone missed it).
    const whole = at(clipOf(p.clip), p.db + (r() - 0.5));
    const y = p.cutMs ? whole.slice(Math.round((p.cutMs * SR) / 1000)) : whole;
    put(p.who === "customer" ? cust : nb, y, t0 + p.at);
    endAll = Math.max(endAll, t0 + p.at + (y.length / SR) * 1000);
  }
  while (ms() < t0) step(false);
  const first = turns.length && turns[turns.length - 1].closedEpoch === null ? turns.length - 1 : turns.length;
  // Until the first close after the material (the cap closes any turn within 10 s).
  while (ms() < endAll + 12_000) {
    const s = step(false);
    if (s.kind === "close" && ms() > endAll) break;
  }
  const epoch = mic.epoch();
  const mine = turns.slice(first).filter((u) => u.openedAt < endAll);
  // Turns since the last answer that closed before the material: heard.ts puts them in the same utterance unless Live
  // answered them first (judge.mts scores T2 both ways).
  const pre = turns.slice(0, first).filter((u) => u.openedAt >= reviewAt);
  const open = mine.length && mine[mine.length - 1].closedEpoch === null;
  const r1 = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v * 10) / 10);
  return {
    sent: mine.length > 0,
    own: mine.length > 0 && !open && mine.every((u) => u.own && u.closedEpoch === epoch),
    epochOk: mine.every((u) => u.closedEpoch === epoch),
    stillOpen: !!open,
    turns: mine.map((u) => ({
      own: u.own,
      openAt: Math.round(u.openedAt - t0),
      cut: u.cut,
      anchor: r1(u.t?.anchor),
      cur: r1(u.t?.cur),
      hi: r1(u.t?.hi),
      f: u.t?.frames.map((v) => Math.round(v * 10) / 10),
      s: u.t?.flags?.map((b) => (b ? 1 : 0)).join(""),
    })),
    pre: pre.map((u) => ({
      own: u.own,
      openAt: Math.round(u.openedAt - t0),
      cut: u.cut,
      anchor: r1(u.t?.anchor),
      cur: r1(u.t?.cur),
      hi: r1(u.t?.hi),
      f: u.t?.frames.map((v) => Math.round(v * 10) / 10),
      s: u.t?.flags?.map((b) => (b ? 1 : 0)).join(""),
    })),
    anchorFirst: r1(anchorFirst),
    anchorReview: r1(anchorReview),
    cutTurns,
    orderTurns,
  };
}

const hash = (...xs: (string | number)[]) => {
  let h = 2166136261;
  for (const c of xs.join("|")) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
};
const NB_VOICES = ["Aoede", "Charon", "Despina", "Enceladus", "Fenrir", "Puck"];
const CUSTOMERS = ["Achird", "Kore", "Leda", "Orus", "Sulafat", "Zephyr"];
/** The neighbour's whole yes: six bench voices; the Live run's clip and the customer's own clip in both halves. */
const NB_YES: Record<Lang, string[]> = {
  ko: [...NB_VOICES.map((v) => `tts:${v}-yes-ko`), "fx:neighbour-yes-ko", "fx:yes-ko"],
  en: [...NB_VOICES.map((v) => `tts:${v}-yes-en`), "fx:yes-en"],
};
const WORD = (lang: Lang) => CUSTOMERS.map((v) => `tts:${v}-short1-${lang}`);
const out: string[] = [];
const rec = (o: object) => out.push(JSON.stringify(o));
const FLAT: [number, number, number] = [0, 0, 0];
let n = 0;
const t1 = Date.now();

if (!ONLY || ONLY === "T1")
  for (const babble of [false, true])
    for (const gap of [10, 8, 6, 0])
      for (const drift of gap >= 8 && !NO_DRIFT ? [false, true] : [false])
        for (const lang of ["ko", "en"] as Lang[])
          for (const [cell, clips] of [
            [`yes-${lang}`, NB_YES[lang]],
            [lang === "ko" ? "ne" : "yes", WORD(lang)],
          ] as const)
            for (const clip of clips)
              for (let k = 0; k < SEEDS; k++) {
                const res = session({
                  lang,
                  voice: null,
                  order: FLAT,
                  nudge: drift ? -4 : 0,
                  babbleDb: babble ? C - gap : null,
                  babbleOn: false,
                  parts: [{ clip, at: 0, db: C - gap, who: "neighbour" }],
                  seed: hash("T1", babble ? 1 : 0, gap, drift ? 1 : 0, clip, k),
                });
                rec({ T: "T1", babble, gap, drift, lang, cell, clip, k, ...res });
                n++;
              }

if (!ONLY || ONLY === "T2")
  for (const babble of [false, true])
    for (const lang of ["ko", "en"] as Lang[]) {
      const yes = `fx:yes-${lang}`;
      for (const [cell, cutMs, db] of [
        [`yes-${lang}`, 0, C],
        [`yes-${lang} clipped 0.38 s`, 380, C],
        [`yes-${lang} clipped 0.73 s`, 730, C],
        [`yes-${lang} 3 dB softer`, 0, C - 3],
      ] as const)
        for (let k = 0; k < SEEDS * 5; k++) {
          const res = session({ lang, voice: null, order: FLAT, nudge: 0, babbleDb: babble ? C - 10 : null, babbleOn: true, parts: [{ clip: yes, cutMs, at: 0, db, who: "customer" }], seed: hash("T2", babble ? 1 : 0, cell, k) });
          rec({ T: "T2", babble, lang, cell, clip: yes, k, ...res });
          n++;
        }
      for (const clip of WORD(lang))
        for (let k = 0; k < SEEDS; k++) {
          const voice = clip.slice(4).split("-")[0];
          const res = session({ lang, voice, order: FLAT, nudge: 0, babbleDb: babble ? C - 10 : null, babbleOn: true, parts: [{ clip, at: 0, db: C, who: "customer" }], seed: hash("T2w", babble ? 1 : 0, clip, k) });
          rec({ T: "T2", babble, lang, cell: lang === "ko" ? "ne" : "yes", clip, k, ...res });
          n++;
        }
    }

if (!ONLY || ONLY === "T3") {
  const waitMs = (clipOf("fx:wait-ko").length / SR) * 1000;
  for (const [cell, atMs] of [["N2", 500], ["N3", waitMs + 300]] as const)
    for (const gap of [10, 8, 6])
      for (const clip of NB_YES.ko)
        for (let k = 0; k < SEEDS; k++) {
          const res = session({
            lang: "ko",
            voice: null,
            order: FLAT,
            nudge: 0,
            babbleDb: null,
            babbleOn: false,
            parts: [
              { clip: "fx:wait-ko", at: 0, db: C, who: "customer" },
              { clip, at: atMs, db: C - gap, who: "neighbour" },
            ],
            seed: hash("T3", cell, gap, clip, k),
          });
          rec({ T: "T3", babble: false, gap, lang: "ko", cell, clip, k, ...res });
          n++;
        }
}
writeFileSync(OUT, out.join("\n") + "\n");
console.log(`${n} sessions in ${((Date.now() - t1) / 1000).toFixed(0)} s -> ${OUT} (build ${GATE}, noise ${NOISE ?? "none"})`);
