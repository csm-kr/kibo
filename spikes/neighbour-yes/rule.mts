// I-517, offline self-check of the per-turn own rule (openMic.ts OWN_*) against kibo-fd's bar T (kibo-59 11-27), on
// the open-mic fixtures through the real openMic: the customer's whole order (enrol, hero, pay at -26, so the anchor
// has drifted as on Live), then at the review one test line; the verdict is the `own` of the turn that line opened.
// Eight cells per case: the frame grid shifted 0-35 ms. Digital mixes at the harness's gains, no room or echo; the
// bare yeses are the first 0.45 s of yes-ko ("네,") and 0.5 s of yes-en ("Yes,"), not separate recordings.
//   npx tsx spikes/neighbour-yes/rule.mts        [SHARE=0.3 npx tsx ... to judge another share]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readWav } from "../../scripts/wav";
import { frameDb } from "../../src/lib/voice/loudGate";
import { openMic, OWN_SHARE } from "../../src/lib/voice/openMic";

const RATE = 24_000;
/** OWN_SHARE unless SHARE=<0..1> is set, to sweep it. */
const SHARE = process.env.SHARE ? Number(process.env.SHARE) : OWN_SHARE;
const FS = (RATE * 40) / 1000;
const raw = (name: string) => Float32Array.from(readWav(readFileSync(join(process.cwd(), "e2e/fixtures/open", `${name}.wav`))).samples, (v) => v / 32768);
/** The harness's level rule: samples over 1e-4 scaled to `db` RMS, then cut to [fromS, toS). */
function line(name: string, db: number, fromS = 0, toS = Infinity): Float32Array {
  const x = raw(name);
  let s = 0, n = 0;
  for (const v of x) if (Math.abs(v) > 1e-4) { s += v * v; n++; }
  const g = 10 ** ((db - 10 * Math.log10(s / n)) / 20);
  return x.slice(Math.round(fromS * RATE), Math.min(x.length, Math.round(toS * RATE))).map((v) => v * g);
}
const mix = (a: Float32Array, b: Float32Array) => Float32Array.from({ length: Math.max(a.length, b.length) }, (_, i) => (a[i] ?? 0) + (b[i] ?? 0));
const quiet = (s: number) => new Float32Array(Math.round(s * RATE));

function verdict(lang: "ko" | "en", test: Float32Array, offsetMs: number, ownReference: "current" | "highest"): boolean {
  const m = openMic({ ownRule: true, ownReference, ownShare: SHARE });
  const parts: Float32Array[] = [quiet(1.5 + offsetMs / 1000)];
  for (const l of ["enrol", "hero", "pay"]) parts.push(line(`${l}-${lang}`, -26), quiet(1.6));
  parts.push(test, quiet(1.6));
  const all = new Float32Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.length; }
  const testFrom = Math.floor((all.length - test.length - quiet(1.6).length) / FS);
  let own = false;
  let opened = false;
  for (let i = 0; (i + 1) * FS <= all.length; i++) {
    const step = m.frame(frameDb(all.subarray(i * FS, (i + 1) * FS)), false);
    if (i < testFrom) continue;
    if (step.kind === "open") opened = true;
    if (step.kind === "close" && opened) own ||= step.own;
  }
  return own;
}

const neighbourYes = (db: number) => line("neighbour-yes-ko", db);
const under = (lang: "ko" | "en", t: Float32Array) => mix(t, line(`chat-Puck${lang === "ko" ? "-ko" : ""}`, -36).slice(0, t.length + RATE));
const CASES: { name: string; lang: "ko" | "en"; line: () => Float32Array; want: string }[] = [
  { name: "T1 neighbour yes alone, gap 10 dB", lang: "ko", line: () => neighbourYes(-36), want: "0" },
  { name: "T1 same, anchor 4 dB further down (gap 6)", lang: "ko", line: () => neighbourYes(-32), want: "0" },
  { name: "T1 neighbour yes alone, gap 8 dB", lang: "ko", line: () => neighbourYes(-34), want: "<= 2%" },
  { name: "T2 yes-ko whole alone", lang: "ko", line: () => line("yes-ko", -26), want: ">= 95%" },
  { name: "T2 yes-en whole alone", lang: "en", line: () => line("yes-en", -26), want: ">= 95%" },
  { name: "T2 yes-ko whole, neighbour under", lang: "ko", line: () => under("ko", line("yes-ko", -26)), want: ">= 90%" },
  { name: "T2 yes-en whole, neighbour under", lang: "en", line: () => under("en", line("yes-en", -26)), want: ">= 90%" },
  { name: "T2 bare 네 (first 0.45 s)", lang: "ko", line: () => line("yes-ko", -26, 0, 0.45), want: ">= 80%" },
  { name: "T2 bare yes (first 0.5 s)", lang: "en", line: () => line("yes-en", -26, 0, 0.5), want: ">= 80%" },
  { name: "T2 yes-ko start clipped 0.38 s", lang: "ko", line: () => line("yes-ko", -26, 0.38), want: ">= 80%" },
  { name: "T2 yes-en start clipped 0.38 s", lang: "en", line: () => line("yes-en", -26, 0.38), want: ">= 80%" },
  { name: "T2 yes-ko 3 dB softer", lang: "ko", line: () => line("yes-ko", -29), want: ">= 90%" },
  { name: "T2 yes-en 3 dB softer", lang: "en", line: () => line("yes-en", -29), want: ">= 90%" },
];
const OFFSETS = [0, 5, 10, 15, 20, 25, 30, 35];
for (const ref of ["current", "highest"] as const) {
  console.log(`reference ${ref}`);
  for (const c of CASES) {
    const t = c.line();
    const yes = OFFSETS.filter((o) => verdict(c.lang, t, o, ref)).length;
    console.log(`  ${c.name.padEnd(46)} own ${yes}/${OFFSETS.length} (want ${c.want})`);
  }
}
