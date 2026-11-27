// U, the number that decides E2b's echo side (kibo-59, 11-27): per 0.6-1.2 s stretch of KIBO playing with nobody talking,
// one gain >= 0 per lag 0..8 frames (no intercept) fits the microphone's 40 ms frame power to the frame-aligned power of
// what played, the lag with the least leftover is kept, and U is the 3rd-highest leftover frame against the stretch's
// median voiced level. Here on the session's echo models (no neighbour, nobody talking; delays 40/120/250, 4 seeds,
// replies 2-6); the owner's talk-over take gets the same fit on a real canceller's output. A stretch whose echo + U
// reaches anchor - 6 is a cut under E2b. No API calls.
//   npx tsx spikes/speaker-gate/field/bargein/umodel.mts --field <export> --gate <a build's loudGate.ts with Ref.raw>
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { besideGate, field, load } from "../firstline/paths";
import { decodeMp3, noise, scaleTo, unitEcho } from "./echo";
import { runSession } from "./session";

const here = dirname(fileURLToPath(import.meta.url));
const f = field(here);
const greet = join(resolve(f.fixtures, "../../.."), "public/audio/greeting");
const work = join(here, "work");
const { playRef } = await load(besideGate(f.gate, "playRef.ts"));
const SR = 24000;
const names = ["greeting-en", "greeting-ko", "greeting-ja", "greeting-zh", "greetingDine-es", "greetingDine-fr"];
const db = (p: number) => 10 * Math.log10(Math.max(p, 1e-10));
const q = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];
function uOf(mic: number[], refp: number[], spans: number[][], len: number) {
  const us: number[] = [];
  for (const span of spans)
    for (let s = 0; s + len <= span.length; s += len) {
      const fr = span.slice(s, s + len);
      let best: any = null;
      for (let l = 0; l <= 8; l++) {
        let sxy = 0, sxx = 0;
        for (const i of fr) { const x = refp[i - l] ?? 0; sxy += mic[i] * x; sxx += x * x; }
        const g = sxx > 0 ? Math.max(0, sxy / sxx) : 0;
        let ssr = 0; const left: number[] = [];
        for (const i of fr) { const r = mic[i] - g * (refp[i - l] ?? 0); ssr += r * r; left.push(r); }
        if (!best || ssr < best.ssr) best = { ssr, left, l };
      }
      const voiced = fr.filter((i) => db(refp[i - best.l] ?? 0) >= -50).map((i) => db(mic[i]));
      if (voiced.length < 5) continue;
      us.push(db(Math.max([...best.left].sort((a, b) => b - a)[2], 1e-10)) - q(voiced, 0.5));
    }
  return us;
}
for (const model of ["clean", "speaker", "canceller"])
  for (const C of [-30, -10]) {
    const all: Record<number, number[]> = { 15: [], 20: [], 30: [] };
    for (const D of [40, 120, 250])
      for (let seed = 1; seed <= 4; seed++) {
        const reps = names.map((n) => { const played = scaleTo(decodeMp3(join(greet, n + ".mp3"), work, n), -24); return { played, echo: unitEcho(played, model === "clean" ? "clean" : "speaker") }; });
        const lengthMs = reps.reduce((t, v) => t + (v.played.length / SR) * 1000 + 300 + 1200, 1000) + 2000;
        const n = Math.ceil((lengthMs / 1000) * SR) + SR;
        const raws = new Map<number, number | null>();
        const ref = playRef();
        const wrapped: any = { add: ref.add.bind(ref), clear: ref.clear.bind(ref), at: ref.at.bind(ref), raw: (t: number) => { const v = ref.raw(t); raws.set(Math.round(t * 1000), v); return v; } };
        const res = runSession({ mic: { frame: () => ({ kind: "none" }), level: () => -26 } as any, ref: wrapped, clip: null, replies: reps, firstReplyAt: 1000, gapMs: 1200, echoDb: () => -24 + C, delayMs: D, phaseMs: 0, room: noise(n, -60, seed), cust: new Float32Array(n), duckDb: 0, barge: false, lengthMs, cutTailMs: model === "clean" ? 0 : 300, trace: true, canceller: model === "canceller" ? { seed: seed * 7919 } : undefined });
        const fr = res.trace!;
        const mic = fr.map((f: any) => 10 ** (f.mic / 10));
        const refp = fr.map((f: any) => { const v = raws.get(Math.round(f.t)); return v == null ? 0 : 10 ** (v / 10); });
        const spans: number[][] = [];
        for (const p of res.plays.filter((p: any) => p.k >= 1)) spans.push(fr.map((f: any, i: number) => (f.t > p.s + 100 && f.t <= p.e ? i : -1)).filter((i: number) => i >= 0));
        for (const len of [15, 20, 30]) all[len].push(...uOf(mic, refp, spans, len));
      }
    console.log(model.padEnd(9), "C", C, [15, 20, 30].map((len) => len + "-frame U median " + q(all[len], 0.5).toFixed(1) + ", 90th " + q(all[len], 0.9).toFixed(1) + " (n " + all[len].length + ")").join(" | "));
  }
