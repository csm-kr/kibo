// AMBIENT_MARGIN_DB = 4, 5, 6 (with F and N, as 676aafa ships them) over the 676aafa Live rows' own timelines, at
// neighbour-to-customer gaps of 10, 8 and 6 dB. No new method: the replaylive.mts loop and alignments (neighbour onset
// -50..+100 ms, frame grid +0/10/20/30 ms, mic 0/200/400 ms late: 192 a row, 2304 a file), deaf only during the clip.
// No API calls. Only +4 has Live rows; +5 and +6 have none.
//   npx tsx spikes/speaker-gate/field/firstline/margins.mts --field <export> [--gate <676aafa loudGate.ts>]
//
// Files and timings: neighbour-first-ambient-lead.jsonl and -waits.jsonl, the first line at the logged 6.4-7.1 s;
// -early.jsonl, the first line at its logged time 0.3 s after the clip (2.6-3.5 s from the tap). Gap g: the neighbour
// at -26 - g dBFS speech RMS, the customer at -26. Beside it the gap as levelgap.mts measures it on the same mix (the
// customer's chunk level minus the 90th percentile of the other chunks), the number a phone recording would give.
// Per alignment, the customer's first line is: whole (sent from within 40 ms of its onset, closed after it ends),
// split (its start sent, the turn closed before it ends: the line's own 0.5 s pause against the 1 s hang-over, a
// hang-over matter, not the margin's), or held out (no turn sent its start). Neighbour first: a turn opened at or
// before the line's onset.
//
// Rule 1, written before the first run: usable = the neighbour first in at most 2 of 12 alignments (kibo-59's pass
// line (a)) in chat and in menu at the 6.4 s timing, and the line held out in at most 1 of 12 at both timings; ship
// the usable margin with the fewest neighbour-first alignments, ties to the smaller. The first run showed rule 1 is
// degenerate: a higher margin's cost lands in splits (the bar over the customer's softer phrase), not in held-out
// starts, so it ships +6 at every gap. Rule 2, written after that run and printed beside it: rule 1 plus the line
// whole in at least 90% of alignments at both timings. "off" (CLIP_RULES_OFF: the gate before 676aafa) is the
// reference: its splits are the hang-over's alone, its neighbour-first share the problem the margin is for.
// Before scoring, the loop below must give the build's own openMic turns at +4 in every alignment.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildMix, frameDb, FRAME, span, SR, useFixtures, type Mix } from "./mix";
import { at, besideGate, field, load, readRows, sha, type Row } from "./paths";
import { clipOf, inside, runMic, type Mic, type Span, type Turn } from "./phone";

const here = dirname(fileURLToPath(import.meta.url));
const f = field(here);
useFixtures(f.fixtures);
const G = await load(f.gate);
const { openMic } = await load(besideGate(f.gate, "openMic.ts"));
console.log(`gate ${sha(f.gate)} + openMic ${sha(besideGate(f.gate, "openMic.ts"))}; AMBIENT_MARGIN_DB in the build ${G.AMBIENT_MARGIN_DB}`);

interface RulesGate {
  push(e: number): boolean;
  readonly isOpen: boolean;
  interrupt(): void;
  segments(): Span[];
  hearClip(e: number): void;
}
/** openMic.frame's loop (676aafa) around a gate built with the given margin; no hint, no press. */
function runRules(margin: number | null, lv: (t: number) => number, from: number, to: number, deaf: Span[], clip: Span[]): Turn[] {
  const g = G.loudGate(G.REACH_BACK, margin === null ? G.CLIP_RULES_OFF : { ambientMarginDb: margin, floorFromClip: true, nearFirst: true }) as RulesGate;
  const turns: Turn[] = [];
  const wall: number[] = [];
  let heard = 0;
  let inClip = false;
  for (let t = from; t + 40 <= to; t += 40) {
    const e = lv(t);
    if (inside(deaf, t)) {
      inClip ||= inside(clip, t);
      if (inClip) g.hearClip(e);
      if (g.isOpen) {
        g.interrupt();
        turns[turns.length - 1].closeAt = t;
      }
      continue;
    }
    inClip = false;
    const was = g.isOpen;
    const open = g.push(e);
    heard++;
    wall.push(t);
    if (open && !was) {
      const segs = g.segments();
      const back = Math.min(30, Math.round((heard * 40 - segs[segs.length - 1][0]) / 40));
      turns.push({ openAt: t + 40, closeAt: null, sentFrom: wall[Math.max(0, wall.length - back)], closedBy: "end" });
    } else if (was && !open) turns[turns.length - 1].closeAt = t + 40;
  }
  return turns;
}

/** levelgap.mts's gap on a mix: 0.6 s chunks (75th percentile of 40 ms frames) from `from`; the customer's level is the
 *  median of the louder half of the chunks centred in their line; the other talk's is the 90th percentile of the chunks
 *  wholly outside the line with 0.3 s either side. */
function measuredGap(m: Mix, from: number, to: number, line: Span): number {
  const pct = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))]; };
  const chunks: { t: number; level: number }[] = [];
  for (let t = from; t + 600 <= to; t += 600) {
    const fr: number[] = [];
    for (let k = 0; k < 15; k++) { const a = Math.round(((t + 40 * k) / 1000) * SR); fr.push(frameDb(m.x, a, a + FRAME)); }
    chunks.push({ t, level: pct(fr, 0.75) });
  }
  const cust = chunks.filter((c) => c.t + 300 >= line[0] && c.t + 300 < line[1]).map((c) => c.level);
  const custLevel = pct(cust.filter((l) => l >= pct(cust, 0.5)), 0.5);
  const other = chunks.filter((c) => c.t + 600 <= line[0] - 300 || c.t >= line[1] + 300).map((c) => c.level);
  return custLevel - pct(other, 0.9);
}

const FILES: [string, string][] = [["", "6.4 s"], ["-waits", "6.4 s"], ["-early", "2.7 s"]];
const MARGINS: (number | null)[] = [null, 4, 5, 6];
const label = (m: number | null) => (m === null ? "off" : `+${m}`);
const GAPS = [10, 8, 6];
const pc = (k: number, n: number) => `${((100 * k) / n).toFixed(1)}%`.padStart(6);
type Cell = { n: number; nbChat: number; nChat: number; nbMenu: number; nMenu: number; whole: number; split: number; held: number };
const table: Record<string, Cell> = {};
let checked = 0, agree = 0;
for (const [suffix, timing] of FILES) {
  const file = join(f.evidence, `neighbour-first-ambient-lead${suffix}.jsonl`);
  const rows: Row[] = readRows(file);
  const gaps: Record<number, number[]> = {};
  for (const r of rows) {
    const tap = at(r.states, "starting");
    const [clipStart, clipEnd] = clipOf(r.states);
    const deaf: Span[] = [[clipStart, clipEnd + 300]];
    const first = r.customerFirstAt;
    for (const gap of GAPS)
      for (let D = -50; D <= 100; D += 10) {
        const mx = buildMix(r.condition, tap + D, [["enrol-en", first]], first + 9000, -26 - gap);
        const [onset, lineEnd] = span(mx.cu, first, first + 6000)!;
        const to = lineEnd + 2500;
        if (D === 40) (gaps[gap] ??= []).push(measuredGap(mx, tap, to, [onset, lineEnd]));
        for (const phase of [0, 10, 20, 30]) {
          const lv0 = new Map<number, number>();
          const lv = (t: number) => { let v = lv0.get(t); if (v === undefined) { const a = Math.round((t / 1000) * SR); v = frameDb(mx.x, a, a + FRAME); lv0.set(t, v); } return v; };
          for (const late of [0, 200, 400]) {
            const from = clipStart + phase + late;
            if (gap === 10) {
              const a = runMic(openMic() as Mic, lv, from, to, deaf, [[clipStart, clipEnd]]).turns.map((t) => [t.openAt, t.closeAt, t.sentFrom]);
              const b = runRules(4, lv, from, to, deaf, [[clipStart, clipEnd]]).map((t) => [t.openAt, t.closeAt, t.sentFrom]);
              checked++;
              if (JSON.stringify(a) === JSON.stringify(b)) agree++;
            }
            for (const margin of MARGINS) {
              const turns = runRules(margin, lv, from, to, deaf, [[clipStart, clipEnd]]);
              const nbFirst = turns.some((t) => t.openAt <= onset);
              const cust = turns.find((t) => t.openAt > onset || (t.closeAt ?? Infinity) > onset);
              const sent = !!cust && cust.sentFrom <= onset + 40;
              const c = (table[`${suffix}|${margin}|${gap}`] ??= { n: 0, nbChat: 0, nChat: 0, nbMenu: 0, nMenu: 0, whole: 0, split: 0, held: 0 });
              c.n++;
              if (r.condition === "chat") (c.nChat++, nbFirst && c.nbChat++);
              else (c.nMenu++, nbFirst && c.nbMenu++);
              if (!sent) c.held++;
              else if ((cust!.closeAt ?? Infinity) >= lineEnd) c.whole++;
              else c.split++;
            }
          }
        }
      }
  }
  const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  console.log(`\n== neighbour-first-ambient-lead${suffix}.jsonl (${sha(file)}), first line at ${timing}`);
  console.log(`  gap (speech RMS) -> levelgap's measure on these mixes, median (range) over the rows: ${GAPS.map((g) => `${g} dB -> ${med(gaps[g]).toFixed(1)} (${Math.min(...gaps[g]).toFixed(1)}..${Math.max(...gaps[g]).toFixed(1)})`).join(" | ")}`);
  console.log(`  margin gap | neighbour first: chat   menu | line: whole  split   held out`);
  for (const margin of MARGINS)
    for (const gap of GAPS) {
      const c = table[`${suffix}|${margin}|${gap}`];
      console.log(`    ${label(margin).padEnd(4)} ${String(gap).padStart(2)} dB |              ${pc(c.nbChat, c.nChat)} ${pc(c.nbMenu, c.nMenu)} |     ${pc(c.whole, c.n)} ${pc(c.split, c.n)} ${pc(c.held, c.n)}`);
    }
}
console.log(`\nloop check: the loop above gives the build's own openMic turns at +4 in ${agree}/${checked} alignments (10 dB)`);

// Rules 1 and 2, per the header (the margins only; "off" is the reference).
const keys = (m: number | null, gap: number) => ({ late: ["", "-waits"].map((x) => table[`${x}|${m}|${gap}`]), early: table[`-early|${m}|${gap}`] });
const usable = (m: number | null, gap: number, rule: 1 | 2) => {
  const { late, early } = keys(m, gap);
  const nb = late.every((c) => c.nbChat / c.nChat <= 2 / 12 && c.nbMenu / c.nMenu <= 2 / 12);
  const held = [...late, early].every((c) => c.held / c.n <= 1 / 12);
  const whole = [...late, early].every((c) => c.whole / c.n >= 0.9);
  return nb && held && (rule === 1 || whole);
};
const nbCount = (m: number | null, gap: number) => keys(m, gap).late.reduce((s, c) => s + c.nbChat + c.nbMenu, 0);
for (const rule of [1, 2] as const) {
  console.log(`\nRule ${rule}${rule === 1 ? " (before the run)" : " (after the first run: also whole >= 90% at both timings)"}:`);
  for (const gap of GAPS) {
    const ok = MARGINS.filter((m): m is number => m !== null && usable(m, gap, rule));
    const pick = [...ok].sort((a, b) => nbCount(a, gap) - nbCount(b, gap) || a - b)[0];
    console.log(`  ${gap} dB: usable ${ok.length ? ok.map(label).join(", ") : "none"}; ${pick ? `ship +${pick}` : "hold to talk"}`);
  }
}
