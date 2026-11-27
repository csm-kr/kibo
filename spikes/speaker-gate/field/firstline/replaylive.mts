// Pass line (d) for the 676aafa Live runs (feat/field-open 42d2522 and 9f1548b: neighbour-first-ambient-lead.jsonl,
// -waits.jsonl, -early.jsonl): the build's own openMic replayed over each row's rebuilt mix on the row's own timeline,
// up to the first "thinking". Later lines' start times are not logged, so later turns are not replayed. No API calls.
//   npx tsx spikes/speaker-gate/field/firstline/replaylive.mts --field <export> [--gate <676aafa loudGate.ts>]
//     [--control <f4d04b8 loudGate.ts>] [rows.jsonl ...]
//
// Criterion, fixed before the new rows were looked at. A row is EQUAL when all hold:
//   S1 (log only)  the first "listening" after the clip comes after customerFirstAt.
//   S2 (replay)    no replay turn opens at or before the customer's line onset, and the first turn after it closes.
//   T  (timing)    log - replay, "listening" against the opening and "thinking" against the closing, inside
//                  [-60, +160] ms: the band of table.mts G1b (the earlier rows at one onset: -54 to +153 ms).
// Fixed inputs: neighbour onset D = 40 ms after "starting", frames from the first "speaking", the clip from the first
// "speaking" to the next state, deaf = each "speaking" to the next state + 300 ms.
// Sensitivity: D -50 to +100 ms, the 40 ms frame grid shifted 0/10/20/30 ms, the mic opening 0/200/400 ms late
// (16 x 4 x 3 = 192 alignments a row). Control: the same rows through --control's build; it must fail S2 where the
// old gate let the neighbour in, or "equal" says nothing there.
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildMix, levelAt, span, useFixtures } from "./mix";
import { arg, at, besideGate, field, load, readRows, sha, type Row } from "./paths";
import { clipOf, deafFromStates, runMic, type Mic } from "./phone";

const here = dirname(fileURLToPath(import.meta.url));
const f = field(here);
useFixtures(f.fixtures);
const control = arg("--control");
const mics: Record<string, () => Mic> = { build: (await load(besideGate(f.gate, "openMic.ts"))).openMic };
if (control) mics.control = (await load(besideGate(resolve(control), "openMic.ts"))).openMic;
const files = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && !all[i - 1]?.startsWith("--"));
const FILES = files.length ? files.map((x) => resolve(x)) : ["", "-waits", "-early"].map((s) => join(f.evidence, `neighbour-first-ambient-lead${s}.jsonl`));
const BAND = [-60, 160];
const inBand = (v: number) => v >= BAND[0] && v <= BAND[1];
console.log(`build openMic ${sha(besideGate(f.gate, "openMic.ts"))} + loudGate ${sha(f.gate)}${control ? ` | control loudGate ${sha(resolve(control))}` : " | no control"}`);

function row(r: Row, which: string, D = 40, phase = 0, late = 0) {
  const tap = at(r.states, "starting");
  const [clipStart, clipEnd] = clipOf(r.states);
  const first = r.customerFirstAt;
  const logOpen = at(r.states, "listening", clipStart);
  const logClose = at(r.states, "thinking", logOpen);
  for (const v of [tap, first, logOpen, logClose]) if (!Number.isFinite(v)) throw new Error(`${r.condition} ${r.run}: a state is missing`);
  const end = logClose + 3000;
  const mx = buildMix(r.condition, tap + D, [["enrol-en", first]], end + 200, -36);
  const [onset, lineEnd] = span(mx.cu, first, first + 6000)!;
  const { turns, hintAt } = runMic(mics[which](), (t) => levelAt(mx, t), clipStart + phase + late, end, deafFromStates(r.states), [[clipStart, clipEnd]]);
  const before = turns.filter((t) => t.openAt <= onset).length;
  const cust = turns.find((t) => t.openAt > onset);
  const s1 = logOpen > first;
  const s2 = before === 0 && !!cust && cust.closeAt !== null;
  const eo = cust ? logOpen - cust.openAt : NaN;
  const ec = cust?.closeAt != null ? logClose - cust.closeAt : NaN;
  const split = !!cust && cust.closeAt !== null && cust.closeAt < lineEnd;
  const logHints = (r.hints ?? []).filter((h) => h < logClose).length;
  return { s1, s2, t: inBand(eo) && inBand(ec), ok: s1 && s2 && inBand(eo) && inBand(ec), before, eo, ec, split, onset, lineEnd, cust, hint: hintAt !== null && hintAt < logClose, logHints, logOpen, logClose, clipStart, clipEnd };
}

for (const file of FILES) {
  const rows = readRows(file);
  console.log(`\n== ${basename(file)} (${sha(file)}, ${rows.length} rows)`);
  const base = rows.map((r) => row(r, "build"));
  base.forEach((o, i) =>
    console.log(
      `  ${rows[i].condition} ${rows[i].run}: ${o.ok ? "EQUAL" : "NOT EQUAL"} | clip ${o.clipStart}-${o.clipEnd} | line ${o.onset}-${o.lineEnd} | opens before the line: replay ${o.before}, log ${o.s1 ? 0 : "yes"}` +
        ` | listening log ${o.logOpen} replay ${o.cust?.openAt} (${o.eo}) | thinking log ${o.logClose} replay ${o.cust?.closeAt} (${o.ec})${o.split ? " SPLIT" : ""} | hint before the first thinking: replay ${o.hint ? 1 : 0}, log ${o.logHints}`,
    ),
  );
  const range = (xs: number[]) => `${Math.min(...xs)}..${Math.max(...xs)}`;
  console.log(`  verdict: EQUAL ${base.filter((o) => o.ok).length}/${rows.length} (S1 ${base.filter((o) => o.s1).length}, S2 ${base.filter((o) => o.s2).length}, T ${base.filter((o) => o.t).length}); log - replay: listening ${range(base.map((o) => o.eo))}, thinking ${range(base.map((o) => o.ec))} ms`);
  let cases = 0, s2fail = 0, tfail = 0, splits = 0;
  const failRows = new Set<string>();
  for (const r of rows)
    for (let D = -50; D <= 100; D += 10)
      for (const phase of [0, 10, 20, 30])
        for (const late of [0, 200, 400]) {
          const o = row(r, "build", D, phase, late);
          cases++;
          if (!o.s2) (s2fail++, failRows.add(`${r.condition} ${r.run}`));
          if (!o.t) tfail++;
          if (o.split) splits++;
        }
  console.log(`  sensitivity (${cases} alignments): S2 fails ${s2fail} (rows: ${[...failRows].join(", ") || "none"}), timing outside the band ${tfail}, the first line split ${splits}`);
  if (mics.control) {
    const ctl = rows.map((r) => row(r, "control"));
    console.log(`  control: the replay opens before the line in ${ctl.filter((o) => o.before > 0).length}/${rows.length}, EQUAL ${ctl.filter((o) => o.ok).length}/${rows.length}`);
  }
}
