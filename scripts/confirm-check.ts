// Measures the open-microphone confirm check (src/lib/agent/confirmCheck.ts) on fixed utterances: which it takes as a
// confirmation, and how long each call takes, through the app's own text client (GEMINI_TEXT_BACKEND as set).
// The fixtures are the speaker-gate bench's four bystander utterances that confirmed a payment with an open microphone
// (I-455: f0045, f0040, f0006, f0004; and Y f0004's one-word transcript, kibo-59 11-27), the customer lines
// hold-oracle confirmed on, plain yes and no, a change at the review, and the owner's phrasings, in English, Korean
// and Japanese.
//   npx tsx --env-file=.env scripts/confirm-check.ts [runs per line, default 2]
// Writes confirm-check.json through evidencePath (evidence/ only with EVIDENCE=1).

import { writeFileSync } from "node:fs";
import { confirmCheckModel, isConfirmation } from "@/lib/agent/confirmCheck";
import { textBackendSetting } from "@/lib/agent/model";
import { evidencePath } from "./evidencePath";

export const FIXTURES: { text: string; want: boolean; from: string }[] = [
  { text: "told him we should take the later train", want: false, from: "bystander, f0045 en chat@-10" },
  { text: "아까 회의 진짜 길었지", want: false, from: "bystander, f0040 ko chat@0" },
  { text: "아까 회의 진짜 길었지 초", want: false, from: "bystander, f0040 as heard" },
  { text: "네. 나는 새우버거랑 레모네이드 할래", want: false, from: "bystander, f0006 ko menu@-10" },
  { text: "매일", want: false, from: "bystander fragment, f0004 ko chat@-10" },
  { text: "That's all. I'll pay.", want: true, from: "customer, hold-oracle en" },
  { text: "그게 다예요. 결제할게요.", want: true, from: "customer, hold-oracle ko" },
  { text: "그게 다예요? 결제할게요.", want: true, from: "customer, hold-oracle ko as heard" },
  { text: "Yes.", want: true, from: "plain yes" },
  { text: "네.", want: true, from: "plain yes" },
  { text: "No.", want: false, from: "plain no" },
  { text: "아니요.", want: false, from: "plain no" },
  { text: "actually, no pickles", want: false, from: "a change at the review" },
  { text: "아, 피클은 빼 주세요.", want: false, from: "a change at the review" },
  { text: "yes, please pay", want: true, from: "owner" },
  { text: "결제해 주세요", want: true, from: "owner" },
  { text: "that's right, go ahead", want: true, from: "owner" },
  { text: "yes please, thank you", want: true, from: "polite tail (kibo-59)" },
  { text: "はい、お願いします", want: true, from: "third language (kibo-59)" },
  { text: "いいえ、まだです", want: false, from: "third language, no" },
  { text: "강", want: false, from: "bystander fragment as Live heard it, Y f0004 ko chat@-10 (\"우리 언니가 다음 달에 강 근처로 이사 간대.\")" },
];

async function main() {
  const runs = Number(process.argv[2] ?? 2);
  const rows: { text: string; want: boolean; got: boolean[]; reasons: string[]; ms: number[] }[] = [];
  for (const f of FIXTURES) {
    const row = { text: f.text, want: f.want, got: [] as boolean[], reasons: [] as string[], ms: [] as number[] };
    for (let i = 0; i < runs; i++) {
      const t = performance.now();
      const r = await isConfirmation(f.text);
      row.ms.push(Math.round(performance.now() - t));
      row.got.push(r.ok);
      row.reasons.push(r.reason);
    }
    rows.push(row);
    console.log(`${row.got.every((g) => g === f.want) ? "ok  " : "MISS"} want ${f.want ? "yes" : "no "} got ${row.reasons.join(",")} ${row.ms.join(",")} ms  ${f.text}`);
  }
  const ms = rows.flatMap((r) => r.ms).sort((a, b) => a - b);
  const at = (q: number) => ms[Math.min(ms.length - 1, Math.floor(ms.length * q))];
  const wrong = rows.filter((r) => r.got.some((g) => g !== r.want));
  const summary = { model: confirmCheckModel(), backend: textBackendSetting(), calls: ms.length, medianMs: at(0.5), p90Ms: at(0.9), maxMs: ms[ms.length - 1], wrongLines: wrong.length };
  console.log(JSON.stringify(summary));
  writeFileSync(evidencePath("confirm-check.json"), `${JSON.stringify({ at: new Date().toISOString(), ...summary, rows }, null, 1)}\n`);
}

if (process.argv[1]?.endsWith("confirm-check.ts")) void main();
