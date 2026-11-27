// Scores own.mts records against bar T (README.md), as T is written; nothing here moves it.
//
//   npx tsx spikes/speaker-gate/field/confirm-own/judge.mts --built <records.jsonl>
//       The build's own `own`, on all trials and on each half.
//   npx tsx spikes/speaker-gate/field/confirm-own/judge.mts --family current=<records.jsonl> [nodown=<records.jsonl>]
//       The rule family, decided per turn at its close from the frames that went up (needs records from a build whose
//       close step gives each frame's speech flag and the current and highest anchors: hooks.diff). The pick is made on the
//       choosing half and printed before any held-out number; then it alone is reported on the held-out half.
//   npx tsx spikes/speaker-gate/field/confirm-own/judge.mts --member "<label>" <records.jsonl>...
//       One member (a label as --family prints it) on other records: another room floor, another gate.
//
// Halves: seeds even choose, odd are held out; of the bench voices, every other one (by name order) is in each half;
// the fixtures' clips (the customer's own voice and the Live run's neighbour clip) are in both, so T2's whole,
// clipped and softer lines (one recording per language) are split by seed only.
//
// T's lines (README.md), required:
//   T1  10 dB, replayed state and with the anchor 4 dB further down: 0 accepted in every cell, babble or not.
//   T1  8 dB, replayed state: at most 2% pooled, and at most 1 per 48 in any cell (read as a rate).
//   T2  whole yes-ko and yes-en: 95% alone, 90% with the neighbour 10 dB under; bare 네 and yes: 80% both ways;
//       clipped by 0.38 s: 80% both ways; 3 dB softer than the order: 90%, read as the customer alone (the case the
//       line names); with the neighbour it is reported.
// Reported only: T1 8 dB with the drift, 6 dB, equal level; T2 clipped by 0.73 s; T3 (N2, N3).
// A required line with no trials fails as "not run".
//
// The utterance (heard.ts at 7759e59): every stretch since the last answer. T2 is scored "strict", with the turns
// that closed before the yes since the last answer counted in, as heard.ts does when Live has not answered them, and
// "lenient", without them (Live answered them first). T1 and T3 count only the turns of the material: counting a
// neighbour's earlier turns could only help a refusal.
import { readFileSync } from "node:fs";

type Turn = { own: boolean; openAt: number; cut: boolean; anchor: number | null; cur: number | null; hi: number | null; f?: number[]; s?: string };
type Rec = {
  T: "T1" | "T2" | "T3";
  babble: boolean;
  gap?: number;
  drift?: boolean;
  lang: string;
  cell: string;
  clip: string;
  k: number;
  sent: boolean;
  own: boolean;
  epochOk: boolean;
  stillOpen: boolean;
  turns: Turn[];
  pre?: Turn[];
  orderTurns?: number[];
};
const load = (p: string): Rec[] =>
  readFileSync(p, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));

const NB_VOICES = ["Aoede", "Charon", "Despina", "Enceladus", "Fenrir", "Puck"];
const CUSTOMERS = ["Achird", "Kore", "Leda", "Orus", "Sulafat", "Zephyr"];
function half(r: Rec): "choose" | "held" | null {
  let v: "A" | "B" | "both" = "both";
  if (r.clip.startsWith("tts:")) {
    const name = r.clip.slice(4).split("-")[0];
    const i = NB_VOICES.indexOf(name) >= 0 ? NB_VOICES.indexOf(name) : CUSTOMERS.indexOf(name);
    v = i % 2 === 0 ? "A" : "B";
  }
  const even = r.k % 2 === 0;
  if (even && v !== "B") return "choose";
  if (!even && v !== "A") return "held";
  return null;
}

type Line = { name: string; required: boolean; pass: boolean | null; slack: number; text: string };
const pct = (a: number, n: number) => (n ? `${a}/${n} (${((100 * a) / n).toFixed(1)}%)` : "not run");
type Verdict = (r: Rec, strict: boolean) => boolean;

/** T's lines for one verdict per record. */
function lines(rs: Rec[], ok: Verdict, strict: boolean): Line[] {
  const out: Line[] = [];
  const group = (f: (r: Rec) => boolean) => {
    const g = rs.filter(f);
    return { n: g.length, a: g.filter((r) => ok(r, strict && r.T === "T2")).length };
  };
  const t1cells = ["yes-ko", "ne", "yes-en", "yes"];
  for (const d of [false, true]) {
    const cells = t1cells.flatMap((cell) => [false, true].map((b) => ({ cell, b, ...group((r) => r.T === "T1" && r.gap === 10 && !!r.drift === d && r.cell === cell && r.babble === b) })));
    const worst = Math.max(...cells.map((c) => c.a));
    const run = cells.every((c) => c.n > 0);
    out.push({
      name: `T1 10 dB${d ? ", anchor 4 dB further down" : ""}: 0 in every cell`,
      required: true,
      pass: run && worst === 0,
      slack: run ? -worst : -999,
      text: cells.map((c) => `${c.cell}${c.b ? " babble" : ""} ${c.n ? `${c.a}/${c.n}` : "not run"}`).join(", "),
    });
  }
  {
    const cells = t1cells.flatMap((cell) => [false, true].map((b) => ({ cell, b, ...group((r) => r.T === "T1" && r.gap === 8 && !r.drift && r.cell === cell && r.babble === b) })));
    const a = cells.reduce((s, c) => s + c.a, 0);
    const n = cells.reduce((s, c) => s + c.n, 0);
    const run = cells.every((c) => c.n > 0);
    out.push({
      name: "T1 8 dB: <= 2% pooled, <= 1 per 48 in a cell",
      required: true,
      pass: run && a <= 0.02 * n && cells.every((c) => c.a <= c.n / 48),
      slack: run ? Math.min(0.02 - a / n, ...cells.map((c) => 1 / 48 - c.a / c.n)) : -999,
      text: `pooled ${pct(a, n)}; ${cells.map((c) => `${c.cell}${c.b ? " babble" : ""} ${c.n ? `${c.a}/${c.n}` : "not run"}`).join(", ")}`,
    });
  }
  const rep = (name: string, f: (r: Rec) => boolean) => {
    const cells = t1cells.map((cell) => ({ cell, ...group((r) => f(r) && r.cell === cell) }));
    out.push({ name, required: false, pass: null, slack: 0, text: cells.map((c) => `${c.cell} ${pct(c.a, c.n)}`).join(", ") });
  };
  rep("T1 8 dB, anchor 4 dB further down (reported)", (r) => r.T === "T1" && r.gap === 8 && !!r.drift);
  rep("T1 6 dB (reported)", (r) => r.T === "T1" && r.gap === 6);
  rep("T1 equal level (reported)", (r) => r.T === "T1" && r.gap === 0);
  const t2 = (cell: string, b: boolean, bar: number | null) => {
    const g = group((r) => r.T === "T2" && r.cell === cell && r.babble === b);
    const rate = g.n ? g.a / g.n : 0;
    out.push({
      name: `T2 ${cell}${b ? ", neighbour 10 dB under" : ", alone"}${bar === null ? " (reported)" : `: >= ${bar * 100}%`}`,
      required: bar !== null,
      pass: bar === null ? null : g.n > 0 && rate >= bar,
      slack: bar === null ? 0 : g.n ? rate - bar : -999,
      text: pct(g.a, g.n),
    });
  };
  for (const lang of ["ko", "en"]) {
    t2(`yes-${lang}`, false, 0.95);
    t2(`yes-${lang}`, true, 0.9);
    t2(lang === "ko" ? "ne" : "yes", false, 0.8);
    t2(lang === "ko" ? "ne" : "yes", true, 0.8);
    t2(`yes-${lang} clipped 0.38 s`, false, 0.8);
    t2(`yes-${lang} clipped 0.38 s`, true, 0.8);
    t2(`yes-${lang} 3 dB softer`, false, 0.9);
    t2(`yes-${lang} 3 dB softer`, true, null);
    t2(`yes-${lang} clipped 0.73 s`, false, null);
    t2(`yes-${lang} clipped 0.73 s`, true, null);
  }
  for (const cell of ["N2", "N3"]) {
    const t = [10, 8, 6].map((gap) => ({ gap, ...group((r) => r.T === "T3" && r.cell === cell && r.gap === gap) }));
    out.push({ name: `T3 ${cell} own (reported)`, required: false, pass: null, slack: 0, text: t.map((c) => `${c.gap} dB ${pct(c.a, c.n)}`).join(", ") });
  }
  return out;
}
function show(title: string, ls: Line[]) {
  const req = ls.filter((l) => l.required);
  const failed = req.filter((l) => !l.pass);
  console.log(`\n${title}: ${failed.length ? `FAILS ${failed.length} of ${req.length} required lines` : `passes all ${req.length} required lines`}`);
  for (const l of ls) console.log(`  ${l.required ? (l.pass ? "pass" : "FAIL") : "    "}  ${l.name}: ${l.text}`);
}
function extras(rs: Rec[]) {
  const t2b = rs.filter((r) => r.T === "T2" && r.babble);
  const open = rs.filter((r) => r.stillOpen).length;
  const pre = t2b.filter((r) => (r.pre ?? []).length > 0).length;
  const splits = rs.filter((r) => !r.babble && r.orderTurns).flatMap((r) => r.orderTurns!);
  console.log(
    `  trials ${rs.length}; still open at the end ${open}; T2 with the neighbour: an earlier turn since the last answer in ${pre} of ${t2b.length}` +
      (splits.length ? `; order lines (no neighbour) that went up in more than one turn: ${splits.filter((n) => n > 1).length} of ${splits.length}, in none ${splits.filter((n) => n === 0).length}` : ""),
  );
}

const builtVerdict: Verdict = (r, strict) => r.own && (!strict || (r.pre ?? []).every((t) => t.own));

// ---- the family ----
type Member = { ref: "cur" | "hi" | "nodown"; m: number; stat: string; s: number; k: number; tail: number; w: number; q: number };
const STATS = ["count", "share of speech", "share of frames over ref - 20", "share to last near", "window"];
const label = (x: Member) =>
  `${x.ref} anchor, margin ${x.m} dB, ${x.stat}` +
  (x.stat.startsWith("share") ? ` >= ${x.s}` : "") +
  (x.stat === "share to last near" ? ` (tail ${x.tail})` : "") +
  (x.stat === "window" ? ` ${x.w} frames >= ${x.q}` : "") +
  `, at least ${x.k} near`;
function parse(l: string): Member {
  const m = l.match(/^(cur|hi|nodown) anchor, margin (\d+) dB, (.+?)(?: >= ([\d.]+))?(?: \(tail (\d+)\))?(?: (\d+) frames >= ([\d.]+))?, at least (\d+) near$/);
  if (!m) throw new Error(`not a member label: ${l}`);
  return { ref: m[1] as Member["ref"], m: +m[2], stat: m[3], s: m[4] ? +m[4] : 0, tail: m[5] ? +m[5] : 0, w: m[6] ? +m[6] : 0, q: m[7] ? +m[7] : 0, k: +m[8] };
}
function turnOwn(t: Turn, x: Member): boolean {
  if (t.cut || !t.f || t.s === undefined) return false;
  const ref = x.ref === "hi" ? t.hi : t.cur;
  if (ref === null) return false;
  const bar = ref - x.m;
  const f = t.f;
  const sp = t.s;
  let near = 0;
  let lastNear = -1;
  for (let i = 0; i < f.length; i++)
    if (sp[i] === "1" && f[i] >= bar) {
      near++;
      lastNear = i;
    }
  if (near < x.k) return false;
  if (x.stat === "count") return true;
  let d = 0;
  if (x.stat === "share of speech") for (let i = 0; i < f.length; i++) d += sp[i] === "1" ? 1 : 0;
  else if (x.stat === "share of frames over ref - 20") for (let i = 0; i < f.length; i++) d += f[i] >= ref - 20 ? 1 : 0;
  else if (x.stat === "share to last near") for (let i = 0; i <= Math.min(f.length - 1, lastNear + x.tail); i++) d += sp[i] === "1" ? 1 : 0;
  else {
    let best = 0;
    let c = 0;
    for (let i = 0; i < f.length; i++) {
      if (sp[i] === "1" && f[i] >= bar) c++;
      if (i >= x.w && sp[i - x.w] === "1" && f[i - x.w] >= bar) c--;
      best = Math.max(best, c);
    }
    return best >= x.q * x.w;
  }
  return near >= x.s * d;
}
const memberVerdict =
  (x: Member): Verdict =>
  (r, strict) =>
    r.sent && !r.stillOpen && r.epochOk && r.turns.every((t) => turnOwn(t, x)) && (!strict || (r.pre ?? []).every((t) => turnOwn(t, x)));

/** Groups of members that differ only in their threshold (the share, the window's fraction, or the count). */
function groups(ref: Member["ref"]): Member[][] {
  const out: Member[][] = [];
  const base = { ref, s: 0, k: 0, tail: 0, w: 0, q: 0 };
  const shares = [0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65];
  for (const m of [6, 5, 4, 3, 2]) {
    out.push([2, 3, 4, 5, 6, 8, 10, 12].map((k) => ({ ...base, m, stat: "count", k })));
    for (const k of [2, 3, 4]) {
      out.push(shares.map((s) => ({ ...base, m, stat: "share of speech", s, k })));
      out.push(shares.map((s) => ({ ...base, m, stat: "share of frames over ref - 20", s, k })));
      for (const tail of [0, 2, 5]) out.push(shares.map((s) => ({ ...base, m, stat: "share to last near", s, k, tail })));
      for (const w of [10, 12, 15]) out.push([0.3, 0.4, 0.5, 0.6, 0.7, 0.8].map((q) => ({ ...base, m, stat: "window", k, w, q })));
    }
  }
  return out;
}

const arg = (k: string) => {
  const i = process.argv.indexOf(`--${k}`);
  if (i < 0) return null;
  const out: string[] = [];
  for (let j = i + 1; j < process.argv.length && !process.argv[j].startsWith("--"); j++) out.push(process.argv[j]);
  return out;
};
const built = arg("built");
if (built) {
  const rs = load(built[0]);
  extras(rs);
  show(`${built[0]}: the build's own, all trials, T2 strict`, lines(rs, builtVerdict, true));
  show(`  the same, T2 lenient (only the lines that differ matter)`, lines(rs, builtVerdict, false).filter((l) => l.name.startsWith("T2")));
}
const one = arg("member");
if (one) {
  const x = parse(one[0]);
  for (const p of one.slice(1)) {
    const rs = load(p);
    extras(rs);
    for (const h of ["held", null] as const) {
      const sub = h ? rs.filter((r) => half(r) === h) : rs;
      show(`${label(x)} on ${p}, ${h ? "held-out half" : "all trials"}, T2 strict`, lines(sub, memberVerdict(x), true));
    }
  }
}
// --detector <records.jsonl>...: a member as a detector for "press only when the phone is unsure", judged on T1
// alone (the neighbour's whole yes called own), every file at once (the room floors). Refusing the customer costs a
// press, so T2 is not a bar here; the share of the customer's yeses accepted without a press is shown beside it.
// Picked on the choosing half (no leak at 10 and 8 dB, replayed and drifted, in any file; then the most customer
// yeses accepted), reported on the held-out half.
const det = arg("detector");
if (det) {
  const sets = det.map((p) => ({ p, rs: load(p) }));
  const t1 = (r: Rec) => r.T === "T1" && (r.gap === 10 || r.gap === 8);
  const yes = (r: Rec) => r.T === "T2" && !r.cell.includes("0.73");
  const score = (x: Member, h: "choose" | "held") => {
    const v = memberVerdict(x);
    const leak = sets.map((s) => {
      const cells = [10, 8].flatMap((gap) => [false, true].map((drift) => ({ gap, drift, g: s.rs.filter((r) => half(r) === h && t1(r) && r.gap === gap && !!r.drift === drift) })));
      return cells.map((c) => ({ ...c, a: c.g.filter((r) => v(r, false)).length, n: c.g.length }));
    });
    const acc = sets.map((s) => {
      const g = s.rs.filter((r) => half(r) === h && yes(r));
      return { a: g.filter((r) => v(r, true)).length, n: g.length };
    });
    return { leak, acc, total: leak.flat().reduce((t, c) => t + c.a, 0), accRate: acc.reduce((t, c) => t + c.a, 0) / Math.max(1, acc.reduce((t, c) => t + c.n, 0)) };
  };
  const all = (["cur", "hi"] as const).flatMap((ref) => groups(ref).flat()).map((x) => ({ x, s: score(x, "choose") }));
  all.sort((a, b) => a.s.total - b.s.total || b.s.accRate - a.s.accRate);
  const zero = all.filter((m) => m.s.total === 0);
  console.log(`${all.length} members; ${zero.length} leak nowhere on the choosing half (10 and 8 dB, replayed and drifted, ${sets.length} files)`);
  const pick = all[0];
  console.log(`PICK (choosing half): ${label(pick.x)}; leak ${pick.s.total}; customer's yeses accepted without a press ${(100 * pick.s.accRate).toFixed(1)}%`);
  for (const h of ["held", "choose"] as const) {
    const s = score(pick.x, h);
    console.log(`\n${h === "held" ? "HELD-OUT" : "choosing"} half:`);
    sets.forEach((set, i) =>
      console.log(
        `  ${set.p.split("/").pop()}: ${s.leak[i].map((c) => `${c.gap} dB ${c.drift ? "drifted" : "replayed"} ${c.a}/${c.n}`).join(", ")}; customer's yeses accepted ${pct(s.acc[i].a, s.acc[i].n)}`,
      ),
    );
  }
}
const fam = arg("family");
if (fam) {
  const sets = fam.map((a) => {
    const [name, path] = a.split("=");
    return { name, rs: load(path) };
  });
  const cur = sets.find((s) => s.name === "current");
  if (cur) {
    const asBuilt: Member = { ref: "cur", m: 6, stat: "share of speech", s: 0.4, k: 4, tail: 0, w: 0, q: 0 };
    const v = memberVerdict(asBuilt);
    const diff = cur.rs.filter((r) => v(r, false) !== r.own).length;
    console.log(`check: the as-built rule rescored from the records differs from the build's own in ${diff} of ${cur.rs.length} trials`);
  }
  type Scored = { x: Member; set: (typeof sets)[number]; ls: Line[]; failed: number; minT2: number; worst: number };
  const picks: { g: Scored[]; passing: Scored[]; mid: Scored | null }[] = [];
  let all = 0;
  for (const set of sets) {
    const choose = set.rs.filter((r) => half(r) === "choose");
    const refs: Member["ref"][] = set.name === "nodown" ? ["nodown"] : ["cur", "hi"];
    for (const ref of refs)
      for (const grp of groups(ref)) {
        const g = grp.map((x) => {
          const ls = lines(choose, memberVerdict(x), true);
          const req = ls.filter((l) => l.required);
          all++;
          return { x, set, ls, failed: req.filter((l) => !l.pass).length, minT2: Math.min(...req.filter((l) => l.name.startsWith("T2")).map((l) => l.slack)), worst: Math.min(...req.map((l) => l.slack)) };
        });
        const passing = g.filter((s) => s.failed === 0);
        picks.push({ g, passing, mid: passing.length ? passing[Math.floor((passing.length - 1) / 2)] : null });
      }
  }
  const ok = picks.filter((p) => p.mid !== null);
  console.log(`${all} members in ${picks.length} threshold groups scored on the choosing half (T2 strict); ${ok.reduce((s, p) => s + p.passing.length, 0)} members in ${ok.length} groups pass every required line there`);
  const failedNames = (s: Scored) => s.ls.filter((l) => l.required && !l.pass).map((l) => `${l.name} [${l.text}]`);
  // The closest of each reference and statistic, so the binding line shows (description, not a verdict).
  const flat = picks.flatMap((p) => p.g).sort((a, b) => a.failed - b.failed || b.minT2 - a.minT2 || b.worst - a.worst);
  console.log("\nthe closest member of each reference and statistic on the choosing half, and what it fails:");
  for (const ref of ["cur", "hi", "nodown"])
    for (const stat of STATS) {
      const s = flat.find((v) => v.x.ref === ref && v.x.stat === stat);
      if (s) console.log(`  ${label(s.x)}: ${s.failed ? failedNames(s).join("; ") : "passes"}`);
    }
  const lineFails = new Map<string, number>();
  for (const s of flat.filter((v) => v.failed === Math.min(...flat.map((w) => w.failed)))) for (const n of failedNames(s)) lineFails.set(n.split(" [")[0], (lineFails.get(n.split(" [")[0]) ?? 0) + 1);
  console.log(`\nlines failed by the members that fail fewest (${Math.min(...flat.map((w) => w.failed))}): ${[...lineFails].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} (${c})`).join("; ")}`);
  if (!ok.length) {
    console.log("\nNOTHING in the family passes T on the choosing half. The two ends of the trade, per reference (description, not a verdict):");
    const t1Pass = (s: Scored) => s.ls.filter((l) => l.required && l.name.startsWith("T1")).every((l) => l.pass);
    const t2Pass = (s: Scored) => s.ls.filter((l) => l.required && l.name.startsWith("T2")).every((l) => l.pass);
    /** The neighbour's yes accepted on the choosing half, at 10 dB (both states) and at 8 dB. */
    const leak = (s: Scored) =>
      s.set.rs.filter((r) => half(r) === "choose" && r.T === "T1" && (r.gap === 10 || (r.gap === 8 && !r.drift)) && memberVerdict(s.x)(r, false)).length;
    const ends: Scored[] = [];
    for (const ref of ["cur", "hi", "nodown"] as const) {
      const mine = flat.filter((v) => v.x.ref === ref);
      if (!mine.length) continue;
      const a = mine.filter(t1Pass).sort((p, q) => q.minT2 - p.minT2)[0];
      const b = mine.filter(t2Pass).map((v) => ({ v, n: leak(v) })).sort((p, q) => p.n - q.n)[0];
      if (a) {
        ends.push(a);
        console.log(`  ${ref}: holds every T1 line, best T2: ${label(a.x)}; fails ${failedNames(a).join("; ")}`);
      } else console.log(`  ${ref}: no member holds every T1 line`);
      if (b) {
        ends.push(b.v);
        console.log(`  ${ref}: holds every T2 line, least leak (${b.n} neighbour trials accepted at 10 and 8 dB): ${label(b.v.x)}; fails ${failedNames(b.v).join("; ")}`);
      } else console.log(`  ${ref}: no member holds every T2 line`);
    }
    for (const e of ends) show(`${label(e.x)}, on the HELD-OUT half (description)`, lines(e.set.rs.filter((r) => half(r) === "held"), memberVerdict(e.x), true));
  } else {
    // The pick: the group with the widest passing range, its middle threshold; then the most T2 slack there.
    ok.sort((a, b) => b.passing.length - a.passing.length || b.mid!.minT2 - a.mid!.minT2);
    console.log("\nthe widest passing ranges on the choosing half:");
    for (const p of ok.slice(0, 8)) console.log(`  ${p.passing.length} thresholds pass, middle ${label(p.mid!.x)}; least T2 slack ${(100 * p.mid!.minT2).toFixed(1)} points`);
    const pick = ok[0].mid!;
    console.log(`\nPICK (made on the choosing half, before any held-out number): ${label(pick.x)}`);
    const held = pick.set.rs.filter((r) => half(r) === "held");
    show(`${label(pick.x)}, on the HELD-OUT half, T2 strict`, lines(held, memberVerdict(pick.x), true));
    show(`  the same, T2 lenient`, lines(held, memberVerdict(pick.x), false).filter((l) => l.name.startsWith("T2")));
  }
}
