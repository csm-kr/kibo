// The owner's talk-over takes from /mic-test (feat/field-open 1406072, src/lib/voice/talkOver.ts): the microphone after
// the phone's echo canceller and KIBO's voice as sent to the speaker, both placed on the AudioContext clock. Per take:
//   1. the echo's lag (one gain on frame powers, 10 ms steps) and a check that the reference starts where the marks say;
//   2. U on the silent lead: per 15, 20 and 30-frame stretch (0.6, 0.8, 1.2 s), one gain >= 0 per lag 0..8 frames
//      (no intercept) on frame powers, the 3rd-highest leftover frame against the stretch's median voiced level (as
//      umodel.mts); E2b holds a steady echo only while echo + U stays under anchor - 6;
//   3. the echo's level against the owner's order level, and the canceller's first second against the rest of the lead;
//   4. each --gate build replayed on the take: useLiveVoice.ts listen() around the build's openMic() and playRef() (as
//      session.ts), anchored first by a turn at the order level and 3 dB either side; "cold" is the take as the first
//      reply, "warm" has the same take's lead played once before as an earlier reply (the lead seen twice).
// After a cut the phone stops KIBO, but the recording plays on: a replay ends at the first cut that goes up, and a held
// cut's check still hears KIBO's echo, so its verdict leans to "heard".
//   npx tsx take.mts <take.json> [<take.json> ...] [--gate <loudGate.ts>]... [--anchor <dBFS>]
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { arg, besideGate, load, sha } from "../firstline/paths";

interface Marks {
  kind: "kibo-talkover";
  take: "over" | "shortYes" | "move" | "neighbour";
  rate: number;
  mic: { firstSampleS: number; seconds: number };
  ref: { firstSampleS: number; seconds: number; clips: { url: string; startS: number; seconds: number }[] };
  cues: { cue: string; at: number }[];
  outputLatencyS: number | null;
  baseLatencyS: number | null;
  settings?: Record<string, unknown>;
  note?: string;
}

function readWav(file: string): { rate: number; x: Float32Array } {
  const b = readFileSync(file);
  if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") throw new Error(`${basename(file)}: not a WAV`);
  let p = 12;
  let rate = 0;
  let bits = 0;
  let fmt = 0;
  let ch = 1;
  while (p + 8 <= b.length) {
    const id = b.toString("ascii", p, p + 4);
    const n = b.readUInt32LE(p + 4);
    if (id === "fmt ") {
      fmt = b.readUInt16LE(p + 8);
      ch = b.readUInt16LE(p + 10);
      rate = b.readUInt32LE(p + 12);
      bits = b.readUInt16LE(p + 22);
    } else if (id === "data") {
      const end = Math.min(b.length, p + 8 + n);
      const step = (bits / 8) * ch;
      const x = new Float32Array(Math.floor((end - p - 8) / step));
      for (let i = 0; i < x.length; i++) {
        const o = p + 8 + i * step;
        x[i] = fmt === 3 && bits === 32 ? b.readFloatLE(o) : bits === 16 ? b.readInt16LE(o) / 32768 : NaN;
      }
      if (x.length && Number.isNaN(x[0])) throw new Error(`${basename(file)}: format ${fmt}/${bits} bit not read`);
      return { rate, x };
    }
    p += 8 + n + (n & 1);
  }
  throw new Error(`${basename(file)}: no data chunk`);
}

const db = (p: number) => 10 * Math.log10(Math.max(p, 1e-10));
const q = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))] : NaN);
const f1 = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : "-");
const VOICED_DB = -50;

/** One take on the microphone's 40 ms frame grid: frame i ends at context time end(i). */
function loadTake(json: string) {
  const m = JSON.parse(readFileSync(json, "utf8")) as Marks;
  if (m.kind !== "kibo-talkover") throw new Error(`${basename(json)}: not a talk-over take`);
  const stem = json.replace(/\.json$/, "");
  const mic = readWav(`${stem}-mic.wav`);
  const ref = readWav(`${stem}-ref.wav`);
  if (mic.rate !== m.rate || ref.rate !== m.rate) throw new Error(`${basename(json)}: WAV rates ${mic.rate}/${ref.rate} against ${m.rate}`);
  const rate = m.rate;
  const F = Math.round(rate / 25);
  const n = Math.floor(mic.x.length / F);
  const end = (i: number) => m.mic.firstSampleS + ((i + 1) * F) / rate;
  const micP = Array.from({ length: n }, (_, i) => {
    let s = 0;
    for (let j = i * F; j < (i + 1) * F; j++) s += mic.x[j] * mic.x[j];
    return s / F;
  });
  const cs = new Float64Array(ref.x.length + 1);
  for (let j = 0; j < ref.x.length; j++) cs[j + 1] = cs[j] + ref.x[j] * ref.x[j];
  /** What was sent to the speaker over context times [t0, t1), mean power. */
  const refPow = (t0: number, t1: number) => {
    const j0 = Math.max(0, Math.min(ref.x.length, Math.round((t0 - m.ref.firstSampleS) * rate)));
    const j1 = Math.max(0, Math.min(ref.x.length, Math.round((t1 - m.ref.firstSampleS) * rate)));
    return j1 > j0 ? (cs[j1] - cs[j0]) / (j1 - j0) : 0;
  };
  const clips = m.ref.clips;
  const kStart = clips[0].startS;
  const kEnd = Math.max(...clips.map((c) => c.startS + c.seconds));
  const lead = kStart + 5;
  const cueAt = (t: number) => {
    let c = "silent";
    for (const x of m.cues) if (t >= x.at) c = x.cue;
    return c;
  };
  return { m, json, rate, F, n, end, micP, refPow, ref, kStart, kEnd, lead, cueAt };
}
type Take = ReturnType<typeof loadTake>;

/** The reference's power for mic frame i heard `lag` seconds late. */
const refAt = (k: Take, i: number, lag: number) => k.refPow(k.end(i) - 0.04 - lag, k.end(i) - lag);

/** One gain >= 0 over frames `idx` at `lag`: the fit's leftover per frame. */
function fit(k: Take, idx: number[], lag: number) {
  let sxy = 0;
  let sxx = 0;
  for (const i of idx) {
    const x = refAt(k, i, lag);
    sxy += k.micP[i] * x;
    sxx += x * x;
  }
  const g = sxx > 0 ? Math.max(0, sxy / sxx) : 0;
  const left = idx.map((i) => k.micP[i] - g * refAt(k, i, lag));
  return { g, left, ssr: left.reduce((s, r) => s + r * r, 0) };
}

/** Frame lags for U: 0..8 frames as E2b fits (0-320 ms), more when the echo's own lag is later. */
let FRAME_LAGS = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((l) => l * 0.04);
/** U per stretch of `len` frames over `idx`, at FRAME_LAGS (or `lags` in seconds). */
function uOf(k: Take, idx: number[], len: number, lags = FRAME_LAGS) {
  const out: { at: number; u: number; lag: number }[] = [];
  for (let s = 0; s + len <= idx.length; s += len) {
    const fr = idx.slice(s, s + len);
    let best: { lag: number; left: number[]; ssr: number } | null = null;
    for (const lag of lags) {
      const r = fit(k, fr, lag);
      if (!best || r.ssr < best.ssr) best = { lag, left: r.left, ssr: r.ssr };
    }
    const voiced = fr.filter((i) => db(refAt(k, i, best!.lag)) >= VOICED_DB).map((i) => db(k.micP[i]));
    if (voiced.length < 5) continue;
    const third = [...best!.left].sort((a, b) => b - a)[2];
    out.push({ at: k.end(fr[0]) - 0.04 - k.kStart, u: db(third) - q(voiced, 0.5), lag: best!.lag });
  }
  return out;
}

const frames = (k: Take, t0: number, t1: number) => [...Array(k.n).keys()].filter((i) => k.end(i) - 0.04 >= t0 && k.end(i) <= t1);
const show = (us: { u: number }[]) =>
  us.length ? `median ${f1(q(us.map((x) => x.u), 0.5))}, 90th ${f1(q(us.map((x) => x.u), 0.9))}, max ${f1(Math.max(...us.map((x) => x.u)))} (n ${us.length})` : "(no stretch)";

/** Measures one take; returns its order level estimate (null when nobody orders in it). */
function measure(k: Take): { order: number | null; floor: number; onset: number | null } {
  const m = k.m;
  console.log(`\n=== ${basename(k.json)}: take "${m.take}", ${m.rate} Hz, mic ${m.mic.seconds.toFixed(2)} s, KIBO ${(k.kEnd - k.kStart).toFixed(2)} s from ${(k.kStart - m.mic.firstSampleS).toFixed(2)} s into the mic file`);
  console.log(`   outputLatency ${m.outputLatencyS ?? "none"}, baseLatency ${m.baseLatencyS ?? "none"}; note "${m.note ?? ""}"; settings ${JSON.stringify(m.settings ?? {})}`);
  // The reference should start where the first clip's mark says.
  let on = -1;
  for (let j = 0; j < k.ref.x.length; j++) if (Math.abs(k.ref.x[j]) > 1e-3) { on = j; break; }
  console.log(`   reference: first sound at ${on < 0 ? "never" : (m.ref.firstSampleS + on / k.rate - k.kStart).toFixed(3) + " s"} against the first clip's mark (0 = as marked)`);
  const leadIdx = frames(k, k.kStart, k.lead - 0.1);
  // The echo's lag, 0 to 600 ms in 10 ms steps, one gain over the whole lead.
  let best = { lag: 0, ssr: Infinity, g: 0 };
  for (let l = 0; l <= 60; l++) {
    const r = fit(k, leadIdx, l / 100);
    if (r.ssr < best.ssr) best = { lag: l / 100, ssr: r.ssr, g: r.g };
  }
  const voiced = leadIdx.filter((i) => db(refAt(k, i, best.lag)) >= VOICED_DB);
  const coupling = voiced.map((i) => db(k.micP[i]) - db(refAt(k, i, best.lag)));
  console.log(`   echo lag ${Math.round(best.lag * 1000)} ms (one gain on the lead, 10 ms steps), gain ${f1(db(best.g))} dB on power${best.lag > 0.29 ? "; LATER THAN playRef's window (250 ms + the 40 ms frame): the app's reference misses the echo's peaks" : ""}`);
  const need = Math.round(best.lag / 0.04) + 2;
  FRAME_LAGS = Array.from({ length: Math.max(9, need + 1) }, (_, l) => l * 0.04);
  if (need > 8) console.log(`   (U's frame lags widened to 0-${need * 40} ms for this take; E2b fits 0-320 ms only)`);
  const floor = q(k.micP.map(db), 0.1);
  const echoDb = voiced.map((i) => db(k.micP[i]));
  console.log(`   lead (${m.take === "neighbour" ? "the neighbour talks in it: not echo alone" : "echo alone"}): mic on KIBO's voiced frames median ${f1(q(echoDb, 0.5))} dBFS, 90th ${f1(q(echoDb, 0.9))}; coupling (mic - played) median ${f1(q(coupling, 0.5))} dB; floor (10th of the take) ${f1(floor)} dBFS`);
  for (const len of [15, 20, 30]) console.log(`   U, ${len}-frame stretches, lags on the 40 ms frame grid: ${show(uOf(k, leadIdx, len))}`);
  const fine = uOf(k, leadIdx, 20, Array.from({ length: 61 }, (_, l) => l / 100));
  console.log(`   U, 20-frame stretches, lags 0-600 ms in 10 ms steps (no frame-grid loss; E2b cannot fit this fine): ${show(fine)}`);
  const per = uOf(k, leadIdx, 15);
  console.log(`   U per 15-frame stretch (start s: U dB @ lag ms): ${per.map((x) => `${x.at.toFixed(1)}: ${f1(x.u)}@${Math.round(x.lag * 1000)}`).join(", ")}`);
  const c1 = voiced.filter((i) => k.end(i) - k.kStart <= 1).map((i) => db(k.micP[i]) - db(refAt(k, i, best.lag)));
  const c2 = voiced.filter((i) => k.end(i) - k.kStart > 1).map((i) => db(k.micP[i]) - db(refAt(k, i, best.lag)));
  console.log(`   the canceller's first second: coupling median ${f1(q(c1, 0.5))} dB (n ${c1.length}) against ${f1(q(c2, 0.5))} after it (n ${c2.length})`);
  if (m.take === "move") {
    const all = frames(k, k.kStart, k.kEnd);
    console.log(`   U over the whole take (the phone moves after the lead), 15-frame stretches: ${show(uOf(k, all, 15))}`);
    const per2 = uOf(k, all, 15);
    console.log(`     per stretch: ${per2.map((x) => `${x.at.toFixed(1)}: ${f1(x.u)}`).join(", ")}`);
    const cAll = frames(k, k.kStart, k.kEnd).filter((i) => db(refAt(k, i, best.lag)) >= VOICED_DB);
    for (const [a, b, name] of [[0, 5, "lead"], [5, 8.5, "closer"], [8.5, 99, "back"]] as const) {
      const c = cAll.filter((i) => k.end(i) - k.kStart > a && k.end(i) - k.kStart <= b).map((i) => db(k.micP[i]) - db(refAt(k, i, best.lag)));
      console.log(`     coupling while ${name}: median ${f1(q(c, 0.5))} dB, 90th ${f1(q(c, 0.9))} (n ${c.length})`);
    }
  }
  if (m.take !== "over" && m.take !== "neighbour" && m.take !== "shortYes") return { order: null, floor, onset: null };
  // The person's level: (a) frames 0.35 s or more from any of KIBO's voice; (b) frames over the lead's echo fit by 10 dB.
  const action = m.cues.find((c) => c.cue === "order" || c.cue === "yes")!.at;
  const after = frames(k, action, m.cues[m.cues.length - 1].at);
  const clear = after.filter((i) => {
    for (let d = -0.35; d <= 0.35; d += 0.05) if (db(refAt(k, i, best.lag + d)) >= VOICED_DB) return false;
    return db(k.micP[i]) >= floor + 10;
  });
  const over = after
    .map((i) => ({ i, pred: best.g * refAt(k, i, best.lag) }))
    .filter(({ i, pred }) => k.micP[i] >= 10 * pred && db(k.micP[i]) >= floor + 10)
    .map(({ i, pred }) => db(k.micP[i] - pred));
  const loud = (i: number) => k.micP[i] >= 10 * best.g * refAt(k, i, best.lag) && db(k.micP[i]) >= floor + 10;
  const o = after.findIndex((_, j) => after.slice(j, j + 5).filter(loud).length >= 3 && loud(after[j]));
  const onset = o >= 0 ? k.end(after[o]) - 0.04 : null;
  console.log(`   the person begins at ${onset === null ? "-" : (onset - k.kStart).toFixed(2) + " s"} (3 of 5 frames 10 dB over the lead's echo fit; the cue at ${(action - k.kStart).toFixed(2)} s)`);
  const a = q(clear.map((i) => db(k.micP[i])), 0.5);
  const b = q(over, 0.5);
  console.log(`   the person: (a) clear of KIBO's voice ${f1(a)} dBFS (n ${clear.length}), (b) over the echo by 10 dB+ ${f1(b)} dBFS, 90th ${f1(q(over, 0.9))} (n ${over.length})`);
  const person = clear.length >= 8 ? a : b;
  console.log(`   gap: the person's level ${f1(person)} - the echo's median ${f1(q(echoDb, 0.5))} = ${f1(person - q(echoDb, 0.5))} dB (90th echo: ${f1(person - q(echoDb, 0.9))}); E2b's bar anchor - 6 sits ${f1(person - 6 - q(echoDb, 0.5))} dB over the echo's median`);
  // After the person's last word while KIBO still plays: the echo after near-end speech.
  const talk = after.filter((i) => k.micP[i] >= 10 * best.g * refAt(k, i, best.lag) && db(k.micP[i]) >= floor + 10 && k.end(i) < k.kEnd);
  if (talk.length) {
    const last = k.end(talk[talk.length - 1]);
    const rest = frames(k, last + 0.1, k.kEnd);
    console.log(`   the person's last word over KIBO at ${(last - k.kStart).toFixed(2)} s; after it (${rest.length} frames): U 15-frame ${show(uOf(k, rest, 15))}`);
  }
  return { order: m.take === "shortYes" ? null : person, floor, onset };
}

interface Built {
  name: string;
  openMic: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
  playRef: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** One replay: an enrolment turn (frame levels), optionally a warm lead, then the take; the first barge and after. */
function replay(k: Take, b: Built, enrol: number[], floor: number, warm: boolean, cutFrom: number | null, onset: number | null): string {
  const mic = b.openMic();
  const at = (v: number) => mic.frame(v, false, false, false, null, null);
  for (let i = 0; i < 10; i++) at(floor);
  for (const v of enrol) at(v);
  for (let i = 0; i < 30; i++) at(floor);
  if (!mic.anchored?.()) return `not anchored by the enrolment (level ${mic.level()})`;
  const enrolled = mic.level();
  const leadEnd = frames(k, k.kStart, k.lead).pop()!;
  const pass = (ref: any, upTo: number, cut: (t: number) => boolean) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const s = Math.round((k.kStart - k.m.ref.firstSampleS) * k.rate);
    const e = Math.round((k.kEnd - k.m.ref.firstSampleS) * k.rate);
    ref.add(k.kStart, k.ref.x.subarray(Math.max(0, s), e), k.rate);
    const events: string[] = [];
    let held = false;
    for (let i = 0; i <= upTo; i++) {
      const t = k.end(i);
      const playing = t >= k.kStart && t < k.kEnd + 0.3;
      const canCut = cut(t);
      const step = mic.frame(db(k.micP[i]), playing, false, canCut, playing ? ref.at(t) : null, playing ? (ref.raw?.(t) ?? null) : null);
      const rel = (t - k.kStart).toFixed(2);
      if (step.kind === "barge") {
        const after = onset !== null && t >= onset ? `, ${Math.round((t - onset) * 1000)} ms after the person began` : "";
        events.push(`cut at ${rel} s (${k.cueAt(t)}${after}${step.hold ? ", held" : ""}, back ${step.back})`);
        if (!step.hold) return events;
        held = true;
      } else if (step.kind === "bargeHeard" || step.kind === "bargeDropped") {
        events.push(`${step.kind === "bargeHeard" ? "heard" : "dropped"} at ${rel} s${held ? " (echo still in the recording)" : ""}`);
        return events;
      } else if (step.kind === "open" && playing) events.push(`open at ${rel} s`);
    }
    return events;
  };
  if (warm) {
    pass(b.playRef(), leadEnd, () => false);
    for (let i = 0; i < 33; i++) mic.frame(floor, i < 8, false, false, null, null);
  }
  const ev = pass(b.playRef(), k.n - 1, (t) => cutFrom === null || t >= cutFrom);
  return `level ${f1(enrolled)}: ${ev.length ? ev.join("; ") : "no cut"}`;
}

const takes = process.argv.slice(2).filter((a, i, all) => a.endsWith(".json") && all[i - 1] !== "--gate").map(loadTake);
const gates: string[] = process.argv.flatMap((a, i, all) => (a === "--gate" && all[i + 1] ? [all[i + 1]] : []));
const builds: Built[] = [];
for (const g of gates) {
  const om = await load(besideGate(g, "openMic.ts"));
  const pr = await load(besideGate(g, "playRef.ts"));
  builds.push({ name: `openMic ${sha(besideGate(g, "openMic.ts"))} playRef ${sha(besideGate(g, "playRef.ts"))}`, openMic: om.openMic, playRef: pr.playRef });
}
const measured = takes.map((k) => ({ k, ...measure(k) }));
// The owner's own turn for the anchor: the over take's frames from the person's first word to KIBO's end (echo under them).
const own = measured.find((x) => x.k.m.take === "over" && x.onset !== null);
const ownTurn = own ? frames(own.k, own.onset!, Math.min(own.onset! + 6, own.k.kEnd)).map((i) => db(own.k.micP[i])) : null;
const orders = measured.flatMap((x) => (x.order !== null && Number.isFinite(x.order) ? [x.order] : []));
const anchorArg = arg("--anchor");
const anchor = anchorArg !== undefined ? Number(anchorArg) : orders.length ? q(orders, 0.5) : null;
if (builds.length) {
  console.log(`\nReplays: anchored by a 1.6 s turn at ${anchor === null ? "-" : f1(anchor)} dBFS (${anchorArg !== undefined ? "--anchor" : "the takes' order level"}) and 3 dB either side${ownTurn ? `, and by the owner's own order frames from the over take (${ownTurn.length} frames, echo under them)` : ""}`);
  if (anchor === null) console.log("   no order level in these takes: pass --anchor");
  else
    for (const b of builds) {
      console.log(`   build ${b.name}`);
      for (const { k, floor, onset } of measured) {
        const label = basename(k.json, ".json").replace(/^kibo-talkover-/, "");
        const action = k.m.cues.find((c) => c.cue !== "silent" && c.cue !== "end")?.at ?? null;
        const enrols: [string, number[]][] = [anchor - 3, anchor, anchor + 3].map((a) => [`anchor ${f1(a)}`, Array(40).fill(a)]);
        if (ownTurn) enrols.unshift(["own turn", ownTurn]);
        for (const [name, enrol] of enrols)
          for (const warm of [false, true]) {
            const r = replay(k, b, enrol, floor, warm, null, onset);
            console.log(`     ${label} ${name} ${warm ? "warm" : "cold"}: ${r}`);
            // A cut before the action: when would the action's line have cut in, cuts allowed only from its cue?
            if (action !== null && /cut at/.test(r) && /\(silent/.test(r.split(";")[0])) console.log(`       cuts only from the ${k.cueAt(action)} cue: ${replay(k, b, enrol, floor, warm, action, onset)}`);
          }
      }
    }
}
