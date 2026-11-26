// The candidates x gates table (kibo-fd's job 2 message to kibo-59, 11-27): every number in it, from the 12
// neighbour-first rows (evidence/open-mic-live/neighbour-first-rise-mid-turn.jsonl, the build fd59ce5, whose gate is
// f4d04b8's) and the speaker-gate bench's 64 flow mixes. No API calls. Run from the repo root (the bench's audio.ts
// uses the "@/" alias):
//   npx tsx spikes/speaker-gate/field/firstline/table.mts --field <feat/field-open export> --gate <that build's loudGate.ts>
//     [--port <676aafa's loudGate.ts, openMic.ts beside it>] [--bench <bench folder>] [--rows <rows.jsonl>]
// Parts, in order:
//   G1a  the candidate file with every option off equals --gate turn for turn.
//   G1   replay = log: the gate's first opening and closing against the logged "listening" and "thinking". The
//        neighbour's onset is not logged: fitted per row (D, -200 to +500 ms after "starting"); capture from the clip.
//   G1b  the same with one D for all rows and capture from the tap: the timing band replaylive.mts uses.
//   G2/3 per candidate: a neighbour turn before the customer's line, the line whole, the added close, the lead-in sent;
//        the line at the logged time (6.4-7.1 s) and 0.3 s after the clip (about 2.7 s); also with the neighbour as
//        loud as the customer (0 dB). D = 40 ms for every row. Deaf only during the clip.
//   Bench the 64 flow mixes (bench/inputs, git-ignored: built by build-flow.ts; skipped with a note when missing).
//   Port  676aafa's own openMic against the scored candidate A+4+F+N, turn for turn (12 rows x 2 timings x 2 levels).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loudGate as cand, type CandOpts } from "./loudGate-cand";
import { activeMs, buildMix, FRAME, frameDb, span, SR, useFixtures, type Mix } from "./mix";
import { arg, at, besideGate, field, load, readRows, sha, type Row } from "./paths";
import { clipOf, deafFromStates, inside, runMic, runPhone, type Gate, type Mic, type Span, type Turn } from "./phone";

const here = dirname(fileURLToPath(import.meta.url));
const f = field(here);
useFixtures(f.fixtures);
const portGate = resolve(arg("--port") ?? join(f.evidence, "../../src/lib/voice/loudGate.ts"));
const rowsFile = resolve(arg("--rows") ?? join(f.evidence, "neighbour-first-rise-mid-turn.jsonl"));
const { loudGate: current } = await load(f.gate);
const { openMic: portMic } = await load(besideGate(portGate, "openMic.ts"));
const rows = readRows(rowsFile);
const gate = () => current() as Gate;
const candidate = (o: CandOpts = {}) => cand("near", o) as unknown as Gate;
const med = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : NaN);
console.log(`gate ${sha(f.gate)} | candidate ${sha(join(here, "loudGate-cand.ts"))} | port ${sha(portGate)} + openMic ${sha(besideGate(portGate, "openMic.ts"))} | rows ${sha(rowsFile)} (${rows.length})`);

// ---- G1a
{
  let same = 0;
  for (const r of rows) {
    const m = buildMix(r.condition, at(r.states, "starting") + 40, [["enrol-en", r.customerFirstAt], ["hero-en", r.customerFirstAt + 9000]], 30000);
    const a = JSON.stringify(runPhone(m, gate(), at(r.states, "speaking"), 30000, deafFromStates(r.states)));
    const b = JSON.stringify(runPhone(m, candidate(), at(r.states, "speaking"), 30000, deafFromStates(r.states)));
    if (a === b) same++;
  }
  console.log(`\nG1a candidate file with no option equals the gate: ${same}/${rows.length}`);
}

// ---- G1, per-row onset, capture from the clip
{
  let worst = 0;
  const eos: number[] = [];
  const ecs: number[] = [];
  console.log(`\nG1 replay = log, the neighbour's onset fitted per row, capture from the clip's start`);
  for (const r of rows) {
    const tap = at(r.states, "starting");
    const lo = at(r.states, "listening");
    const th = at(r.states, "thinking", lo);
    let best: { D: number; err: number; eo: number; ec: number; by: string; open: number; close: number } | null = null;
    for (let D = -200; D <= 500; D += 10) {
      const m = buildMix(r.condition, tap + D, [["enrol-en", r.customerFirstAt]], 9000);
      const { turns } = runPhone(m, gate(), at(r.states, "speaking"), 9000, deafFromStates(r.states));
      const t = turns[0];
      if (!t || t.closeAt === null) continue;
      const eo = lo - t.openAt;
      const ec = th - t.closeAt;
      const err = Math.max(Math.abs(eo - 40), Math.abs(ec - 40));
      if (!best || err < best.err) best = { D, err, eo, ec, by: t.closedBy, open: t.openAt, close: t.closeAt };
    }
    worst = Math.max(worst, best!.err);
    eos.push(best!.eo);
    ecs.push(best!.ec);
    console.log(`  ${r.condition} ${r.run}: D ${best!.D} ms | log - replay: open ${best!.eo} ms, close ${best!.ec} ms (closed by ${best!.by}) | replay ${best!.open}-${best!.close}, log ${lo}-${th}`);
  }
  console.log(`  worst |log - replay - 40| ${worst} ms (the log lags by one 50 ms poll plus an evaluate)`);
  console.log(`  G1: the first turn opened and closed in the replay in ${eos.length}/${rows.length} rows; log - replay, open ${Math.min(...eos)}..${Math.max(...eos)} ms, close ${Math.min(...ecs)}..${Math.max(...ecs)} ms`);
}

// ---- G1b, one onset for all rows, capture from the tap
{
  const one = (r: Row, D: number) => {
    const tap = at(r.states, "starting");
    const m = buildMix(r.condition, tap + D, [["enrol-en", r.customerFirstAt]], 14000);
    const t = runPhone(m, gate(), tap, 14000, deafFromStates(r.states)).turns[0];
    const lo = at(r.states, "listening");
    return { lo, th: at(r.states, "thinking", lo), open: t?.openAt ?? null, close: t?.closeAt ?? null };
  };
  let best: { D: number; err: number } | null = null;
  for (let D = -300; D <= 400; D += 20) {
    const err = Math.max(...rows.flatMap((r) => { const o = one(r, D); return o.open === null || o.close === null ? [9999] : [Math.abs(o.lo - o.open - 40), Math.abs(o.th - o.close - 40)]; }));
    if (!best || err < best.err) best = { D, err };
  }
  const res = rows.flatMap((r) => { const o = one(r, best!.D); return [o.lo - o.open!, o.th - o.close!]; });
  console.log(`\nG1b one onset for all rows (capture from the tap): D = ${best!.D} ms, log - replay ${Math.min(...res)}..${Math.max(...res)} ms (worst |.. - 40| ${best!.err})`);
}

// ---- G2/G3
const CANDS: [string, () => Gate][] = [
  ["current", gate],
  ...[3, 4, 6].map((m) => [`A +${m} dB`, () => candidate({ ambientMargin: m })] as [string, () => Gate]),
  ...[1000, 2000, 3000].map((n) => [`B N=${n / 1000} s`, () => candidate({ leadSettleMs: n })] as [string, () => Gate]),
  ["current+F", () => candidate({ floorFromClip: true })],
  ...[4, 6].map((m) => [`A+${m}+F`, () => candidate({ ambientMargin: m, floorFromClip: true })] as [string, () => Gate]),
  ...[4, 5, 6].map((m) => [`A+${m}+F+N`, () => candidate({ ambientMargin: m, floorFromClip: true, nearFirst: true })] as [string, () => Gate]),
];
function session(r: Row, mk: () => Gate, timing: "logged" | "prompt", nbDb: number, neighbour = true) {
  const [clipStart, clipEnd] = clipOf(r.states);
  const deafEnd = clipEnd + 300;
  const first = timing === "logged" ? r.customerFirstAt : deafEnd;
  const m = buildMix(neighbour ? r.condition : null, at(r.states, "starting") + 40, [["enrol-en", first]], first + 9000, nbDb);
  const [onset, lineEnd] = span(m.cu, first, first + 6000)!;
  const { turns, hintAt } = runPhone(m, mk(), clipStart, first + 9000, [[clipStart, deafEnd]]);
  const cust = turns.find((t) => t.openAt > onset || (t.closeAt ?? Infinity) > onset);
  const whole = !!cust && cust.sentFrom <= onset + 40 && (cust.closeAt ?? Infinity) >= lineEnd;
  const lead = cust ? activeMs(m.nb, cust.sentFrom, Math.min(onset, cust.closeAt ?? onset)) : 0;
  return { nbFirst: turns.filter((t) => t.openAt <= onset).length, cust, whole, closeAfterEnd: cust?.closeAt != null ? cust.closeAt - lineEnd : null, openAfterOnset: cust ? cust.openAt - onset : null, lead, hintAt, deafEnd, onset };
}
const num = (xs: (number | null)[]) => xs.filter((v): v is number => v !== null && !Number.isNaN(v));
for (const timing of ["logged", "prompt"] as const) {
  console.log(`\nG2/G3 customer's first line ${timing === "logged" ? "at the logged time (6.4-7.1 s)" : "0.3 s after the clip ends (about 2.7 s)"}, neighbour 10 dB quieter`);
  const base = rows.map((r) => session(r, gate, timing, -36, false));
  for (const [name, mk] of CANDS) {
    const s = rows.map((r) => session(r, mk, timing, -36));
    const added = num(s.map((x, i) => (x.closeAfterEnd != null && base[i].closeAfterEnd != null ? x.closeAfterEnd - base[i].closeAfterEnd! : null)));
    console.log(
      `  ${name.padEnd(12)} neighbour turn before the customer ${s.filter((x) => x.nbFirst > 0).length}/12 | line whole ${s.filter((x) => x.whole).length}/12` +
        ` | open after onset median ${med(num(s.map((x) => x.openAfterOnset)))} ms | close after line end median ${med(num(s.map((x) => x.closeAfterEnd)))} ms (alone ${med(num(base.map((x) => x.closeAfterEnd)))}), added max ${added.length ? Math.max(...added) : "-"} ms` +
        ` | neighbour lead-in sent median ${med(s.map((x) => x.lead))} ms | hint fired ${s.filter((x) => x.hintAt !== null).length}/12, before the customer ${s.filter((x) => x.hintAt !== null && x.hintAt < x.onset).length}/12`,
    );
  }
}
console.log(`\nG2/G3 at 0 dB: neighbour as loud as the customer (both -26 dBFS)`);
for (const [name, mk] of CANDS.filter(([n]) => n.startsWith("current") || n.startsWith("A")))
  for (const timing of ["logged", "prompt"] as const) {
    const s = rows.map((r) => session(r, mk, timing, -26));
    console.log(`  ${name.padEnd(12)} ${timing.padEnd(7)} neighbour turn before the customer ${s.filter((x) => x.nbFirst > 0).length}/12 | a turn holding the line ${s.filter((x) => !!x.cust).length}/12, whole ${s.filter((x) => x.whole).length}/12 | hint fired ${s.filter((x) => x.hintAt !== null).length}/12`);
  }

// ---- Bench
{
  const BENCH = resolve(arg("--bench") ?? join(here, "../../bench"));
  const refs = join(BENCH, "refs-flow.json");
  if (!existsSync(refs)) console.log(`\nBench skipped: no refs-flow.json in the --bench folder`);
  else {
    const R = JSON.parse(readFileSync(refs, "utf8")) as { trials: Record<string, { id: string; cell: string; customer: { turns: { startMs: number; endMs: number }[] }; bystanders: { startMs: number; endMs: number }[] }> };
    const trials = Object.values(R.trials);
    const missing = trials.filter((r) => !existsSync(join(BENCH, "inputs", r.id, "mix.wav"))).length;
    if (missing) console.log(`\nBench skipped: ${missing} of ${trials.length} mixes missing from bench/inputs (git-ignored; build-flow.ts makes them)`);
    else {
      const { decodeWav } = await import("../../bench/audio");
      const data = trials.map((r) => {
        const { x } = decodeWav(readFileSync(join(BENCH, "inputs", r.id, "mix.wav")));
        const db: number[] = [];
        for (let i = 0; i + 640 <= x.length; i += 640) {
          let s = 0;
          for (let j = i; j < i + 640; j++) s += x[j] * x[j];
          db.push(10 * Math.log10(Math.max(s / 640, 1e-10)));
        }
        return { cell: r.cell.replace("flow/", ""), db, cust: r.customer.turns.map((u) => [u.startMs, u.endMs] as Span), bys: r.bystanders.map((b) => [b.startMs, b.endMs] as Span) };
      });
      const run = (db: number[], g: Gate, deaf: Span[]) => {
        const sent: Span[] = [];
        const wall: number[] = [];
        let cur: { from: number } | null = null;
        for (let k = 0; k < db.length; k++) {
          const t = k * 40;
          if (inside(deaf, t)) {
            g.deafFrame?.(db[k], t);
            if (g.isOpen) {
              g.interrupt();
              sent.push([cur!.from, t]);
              cur = null;
            }
            continue;
          }
          const was = g.isOpen;
          const open = g.push(db[k]);
          wall.push(t);
          if (open && !was) {
            const segs = g.segments();
            const back = Math.min(30, Math.round((wall.length * 40 - segs[segs.length - 1][0]) / 40));
            cur = { from: wall[Math.max(0, wall.length - back)] };
          } else if (was && !open) {
            sent.push([cur!.from, t + 40]);
            cur = null;
          }
        }
        if (cur) sent.push([cur.from, db.length * 40]);
        return sent;
      };
      const BC: [string, () => Gate][] = [
        ["current", gate],
        ["current+F", () => candidate({ floorFromClip: true })],
        ...[4, 5, 6].map((m) => [`A+${m}+F+N`, () => candidate({ ambientMargin: m, floorFromClip: true, nearFirst: true })] as [string, () => Gate]),
        ["A+4 only", () => candidate({ ambientMargin: 4 })],
        ["B N=2 s", () => candidate({ leadSettleMs: 2000 })],
      ];
      console.log(`\nBench: 64 flow mixes. S0 = the gate from 0 s, never deaf (as screen.ts); S1 = a clip 0-2.35 s, deaf to 2.65 s and 1-6.3 s after each customer turn`);
      const score = (name: string, mk: () => Gate, scen: "S0" | "S1") => {
        const by: Record<string, { n: number; bo: number; boIn: number; cu: number; cuIn: number; closes: number; nbFirst: number; startLost: number }> = {};
        for (const d of data) {
          const deaf: Span[] = scen === "S0" ? [] : [[0, 2650], ...d.cust.map(([, e]) => [e + 1000, e + 6300] as Span)];
          const sent = run(d.db, mk(), deaf);
          const b = (by[d.cell.replace(/^(en|ko)\//, "")] ??= { n: 0, bo: 0, boIn: 0, cu: 0, cuIn: 0, closes: 0, nbFirst: 0, startLost: 0 });
          b.n++;
          for (let k = 0; k < d.db.length; k++) {
            const t = k * 40;
            const c = inside(d.cust, t);
            if (c && !inside(deaf, t)) {
              b.cu++;
              if (inside(sent, t)) b.cuIn++;
            } else if (!c && inside(d.bys, t)) {
              b.bo++;
              if (inside(sent, t)) b.boIn++;
            }
          }
          b.closes += sent.filter(([, e]) => d.cust.some(([s, x]) => e > s && e < x)).length;
          const first = d.cust[0][0];
          if (sent.some(([s]) => s < first - 300)) b.nbFirst++;
          const ft = sent.find(([, e]) => e > first);
          if (!ft || ft[0] > first + 40) b.startLost++;
        }
        console.log(
          `  ${scen} ${name.padEnd(10)} ` +
            ["chat@-10", "menu@-10", "chat@0", "menu@0"]
              .map((g) => { const b = by[g]; return `${g}: nb-only sent ${Math.round((100 * b.boIn) / b.bo)}% cust sent ${Math.round((100 * b.cuIn) / b.cu)}% closes-in ${b.closes} nbFirst ${b.nbFirst}/${b.n} start lost ${b.startLost}`; })
              .join(" | "),
        );
      };
      score("current", gate, "S0");
      for (const [name, mk] of BC) score(name, mk, "S1");
    }
  }
}

// ---- Port
{
  let same = 0;
  let total = 0;
  const lv = (m: Mix) => (t: number) => { const a = Math.round((t / 1000) * SR); return frameDb(m.x, a, a + FRAME); };
  const turnsOf = (ts: Turn[]) => JSON.stringify(ts.map((t) => [t.openAt, t.closeAt, t.sentFrom]));
  for (const timing of ["logged", "prompt"] as const)
    for (const nbDb of [-36, -26])
      for (const r of rows) {
        const [clipStart, clipEnd] = clipOf(r.states);
        const first = timing === "logged" ? r.customerFirstAt : clipEnd + 300;
        const m = buildMix(r.condition, at(r.states, "starting") + 40, [["enrol-en", first]], first + 9000, nbDb);
        const a = runMic(portMic() as Mic, lv(m), clipStart, first + 9000, [[clipStart, clipEnd + 300]], [[clipStart, clipEnd]]).turns;
        const b = runPhone(m, candidate({ ambientMargin: 4, floorFromClip: true, nearFirst: true }), clipStart, first + 9000, [[clipStart, clipEnd + 300]]).turns;
        total++;
        if (turnsOf(a) === turnsOf(b)) same++;
      }
  console.log(`\nPort: the --port build's own openMic vs the scored candidate A+4+F+N (12 rows x 2 timings x -10/0 dB): same turns in ${same}/${total}`);
}
