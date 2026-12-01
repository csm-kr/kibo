// The four asserts (kibo-fd, 11-27; REPORT.md), measured on the fixture lines for one gate. Per seed: the 3 s clip, then enrol, hero, pay
// (each until its turn closes, 0.6-1.0 s more, interrupt, then a deaf reply of 4-7 s the gate does not hear), then 20 s
// with the customer silent. "alone": no neighbour. "babble": the neighbour's chat 10 dB under from the tap. "nbonly":
// no customer at all, the neighbour from the tap for 23 s (a fresh gate).
// Run from the repo root: npx tsx spikes/speaker-gate/field/split/asserts.mts <loudGate.ts> <ko|en> <none|dBFS> <seeds>
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { decodeWav, rng } from "../../bench/audio";
const [gatePath, lang, noiseArg, seedsArg] = process.argv.slice(2);
const { loudGate, frameDb } = await import(pathToFileURL(resolve(gatePath)).href);
const SR = 24000, FRAME = 960, FX = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../e2e/fixtures/open");
const noiseDb = noiseArg === "none" ? null : Number(noiseArg), SEEDS = Number(seedsArg);
const wav = (n: string) => decodeWav(readFileSync(`${FX}/${n}.wav`)).x;
const at = (x: Float32Array, db: number) => { let s = 0, n = 0; for (const v of x) if (Math.abs(v) > 1e-4) { s += v * v; n++; } const g = 10 ** ((db - 10 * Math.log10(s / Math.max(n, 1) + 1e-12)) / 20); return x.map((v) => v * g); };
const LINES = ["enrol", "hero", "pay"].map((k) => wav(`${k}-${lang}`));
const CHAT = (lang === "ko" ? ["chat-Charon-ko", "chat-Puck-ko", "chat-Fenrir-ko"] : ["chat-Charon", "chat-Puck", "chat-Fenrir"]).map((n) => at(wav(n), -36));
function one(mode: "alone" | "babble" | "nbonly", seed: number) {
  const r = rng(seed).next;
  const LEN = 70 * SR;
  const sig = new Float32Array(LEN);
  const put = (x: Float32Array, ms: number) => { const o = Math.round((ms * SR) / 1000); for (let i = 0; i < x.length && o + i < LEN; i++) sig[o + i] += x[i]; };
  if (mode !== "alone") { let ms = 300 + r() * 1500; for (let i = Math.floor(r() * 3); ms < 68_000; i++) { put(CHAT[i % 3], ms); ms += (CHAT[i % 3].length / SR) * 1000 + 1500; } }
  if (noiseDb !== null) { const g = 10 ** (noiseDb / 20); for (let i = 0; i < LEN; i++) { const u = Math.max(r(), 1e-12), v = r(); sig[i] += g * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); } }
  const gate = loudGate();
  let f = 0;
  const ms = () => f * 40;
  const turns: [number, number][] = [];
  let openAt = -1;
  const step = () => { const e = frameDb(sig.subarray(f * FRAME, (f + 1) * FRAME)); const was = gate.isOpen, now = gate.push(e); if (now && !was) openAt = ms(); if (!now && was) turns.push([openAt, ms()]); f++; return { was, now }; };
  while (ms() < 3000) { gate.hearClip(frameDb(sig.subarray(f * FRAME, (f + 1) * FRAME))); f++; }
  const out: { pieces: number[]; latency: (number | null)[]; anchor: number | null; nbTurns: number; nbSec: number } = { pieces: [], latency: [], anchor: null, nbTurns: 0, nbSec: 0 };
  if (mode !== "nbonly") {
    for (let k = 0; k < 3; k++) {
      const line = at(LINES[k], -26 + (r() - 0.5));
      const startAt = ms() + 400 + r() * 400;
      put(line, startAt);
      const endAt = startAt + (line.length / SR) * 1000;
      const before = turns.length;
      let lat: number | null = null;
      while (ms() < endAt + 12_000) { const s = step(); if (s.was && !s.now && ms() > endAt) { lat = ms() - endAt; break; } }
      out.pieces.push(turns.slice(before).filter(([a]) => a >= startAt - 200).length);
      out.latency.push(lat);
      if (k === 0) out.anchor = gate.level();
      const replyAt = ms() + 600 + r() * 400;
      while (ms() < replyAt) step();
      if (gate.isOpen) { gate.interrupt(); turns.push([openAt, ms()]); } else gate.interrupt();
      f += Math.round((4000 + r() * 3000) / 40); // the reply: deaf, the gate hears nothing
    }
  }
  const from = turns.length, t0 = ms(), stop = t0 + 20_000;
  while (ms() < stop) step();
  if (gate.isOpen) turns.push([openAt, ms()]);
  const nb = turns.slice(from).map(([a, b]) => [Math.max(a, t0), b]);
  out.nbTurns = nb.length;
  out.nbSec = nb.reduce((s, [a, b]) => s + (b - a), 0) / 1000;
  if (mode === "nbonly") out.anchor = gate.anchored ? gate.level() : null;
  return out;
}
const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const res: Record<string, unknown> = {};
for (const mode of ["alone", "babble", "nbonly"] as const) {
  const R = Array.from({ length: SEEDS }, (_, i) => one(mode, i + 1));
  if (mode === "alone") {
    res.split = [0, 1, 2].map((k) => R.filter((o) => o.pieces[k] > 1).length);
    res.anchorMed = Math.round(med(R.map((o) => o.anchor ?? NaN)) * 10) / 10;
    res.anchors = R.map((o) => o.anchor);
    res.latAlone = [0, 1, 2].map((k) => med(R.map((o) => o.latency[k] ?? 99999)));
  } else if (mode === "babble") {
    res.splitBabble = [0, 1, 2].map((k) => R.filter((o) => o.pieces[k] > 1).length);
    res.latBabble = [0, 1, 2].map((k) => med(R.map((o) => o.latency[k] ?? 99999)));
    res.nbAfterOrder = { turns: R.reduce((s, o) => s + o.nbTurns, 0), sec: Math.round(R.reduce((s, o) => s + o.nbSec, 0)) };
  } else {
    res.nbFresh = { turns: R.reduce((s, o) => s + o.nbTurns, 0), sec: Math.round(R.reduce((s, o) => s + o.nbSec, 0)), anchoredBy: R.filter((o) => o.anchor !== null).length, anchorMed: Math.round(med(R.filter((o) => o.anchor !== null).map((o) => o.anchor!)) * 10) / 10 };
  }
}
console.log(JSON.stringify(res));
