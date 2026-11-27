// I-517, offline: the frame levels the open-mic gate saw in the neighbour-yes run, rebuilt from the fixtures at the
// harness's gains (scripts/rehearse-open.ts FAKE_MIC: each clip scaled so its samples over 1e-4 have the given RMS;
// no room, no echo path, so the browser's frames are these up to resampling and frame alignment). 40 ms frames,
// as useLiveVoice feeds loudGate. Prints each line's frames against the anchor and runs the gate over N1's sequence.
//   npx tsx spikes/neighbour-yes/levels.mts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readWav } from "../../scripts/wav";
import { loudGate } from "../../src/lib/voice/loudGate";

const DIR = join(process.cwd(), "e2e/fixtures/open");
const FRAME_MS = 40;

function clip(name: string, db: number): number[] {
  const { rate, samples } = readWav(readFileSync(join(DIR, `${name}.wav`)));
  const x = Array.from(samples, (v) => v / 32768);
  let s = 0, n = 0;
  for (const v of x) if (Math.abs(v) > 1e-4) { s += v * v; n++; }
  const g = Math.pow(10, (db - 10 * Math.log10(s / Math.max(n, 1) + 1e-12)) / 20);
  const len = Math.round((rate * FRAME_MS) / 1000);
  const out: number[] = [];
  for (let i = 0; i + len <= x.length; i += len) {
    let e = 0;
    for (let j = i; j < i + len; j++) e += (x[j] * g) ** 2;
    out.push(10 * Math.log10(Math.max(e / len, 1e-10)));
  }
  return out;
}
const silence = (ms: number) => Array<number>(Math.round(ms / FRAME_MS)).fill(-100);
const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const f = (v: number) => v.toFixed(1);

// N1: alone up to the review, then the neighbour's yes. Between lines the phone is deaf while KIBO speaks (no frames
// reach the gate) and then ready for 1.2 s or more (silence).
const lines: [string, string, number][] = [
  ["enrol", "enrol-ko", -26],
  ["hero", "hero-ko", -26],
  ["pay", "pay-ko", -26],
  ["neighbour yes", "neighbour-yes-ko", -36],
];
const g = loudGate();
let t = 0;
for (const [label, file, db] of lines) {
  for (const e of silence(1500)) { g.push(e); t += FRAME_MS; }
  const frames = clip(file, db);
  const voiced = frames.filter((e) => e > -80);
  const anchor = g.anchored ? g.level()! : null;
  let openedAt: number | null = null;
  const sent: number[] = [];
  const wasOpenBefore = g.isOpen;
  frames.forEach((e, i) => {
    const open = g.push(e);
    t += FRAME_MS;
    if (open && openedAt === null && !wasOpenBefore) openedAt = i * FRAME_MS;
    if (open) sent.push(e);
  });
  const rel = (v: number) => (anchor === null ? "" : ` (${f(v - anchor)} vs anchor)`);
  console.log(`${label} at ${db} dB: voiced frames median ${f(q(voiced, 0.5))}${rel(q(voiced, 0.5))}, p75 ${f(q(voiced, 0.75))}${rel(q(voiced, 0.75))}, peak ${f(Math.max(...voiced))}${rel(Math.max(...voiced))}; anchor before ${anchor === null ? "none" : f(anchor)}, bar ${anchor === null ? "-" : f(anchor - 6)}; frames at or over the bar ${anchor === null ? "-" : voiced.filter((e) => e >= anchor - 6).length}/${voiced.length}; gate opened ${openedAt === null ? "no" : `at ${openedAt} ms`}; frames while open: median ${sent.length ? f(q(sent, 0.5)) : "-"}${sent.length ? rel(q(sent, 0.5)) : ""}, peak ${sent.length ? f(Math.max(...sent)) : "-"}${sent.length ? rel(Math.max(...sent)) : ""}; anchor after ${g.anchored ? f(g.level()!) : "none"}`);
  for (const e of silence(1200)) { g.push(e); t += FRAME_MS; }
}
// The customer's own yes (the Korean barge run's yes-ko at -26) against the same anchor, for comparison.
const anchor = g.level()!;
const yes = clip("yes-ko", -26).filter((e) => e > -80);
console.log(`customer yes-ko at -26 dB: median ${f(q(yes, 0.5))} (${f(q(yes, 0.5) - anchor)}), p75 ${f(q(yes, 0.75))} (${f(q(yes, 0.75) - anchor)}), peak ${f(Math.max(...yes))} (${f(Math.max(...yes) - anchor)}); frames at or over the bar ${yes.filter((e) => e >= anchor - 6).length}/${yes.length}; over anchor-3: ${yes.filter((e) => e >= anchor - 3).length}`);
const ny = clip("neighbour-yes-ko", -36).filter((e) => e > -80);
console.log(`neighbour yes over anchor-3: ${ny.filter((e) => e >= anchor - 3).length}/${ny.length}`);
