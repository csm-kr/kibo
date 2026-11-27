// Short loud sounds over KIBO's reply: does a burst (white noise standing in for a cough, a clatter, a laugh) cut KIBO
// off? Customer anchored at -26 dBFS by the first order, no neighbour, clean echo, 120 ms, the six replies x 4 random
// points 0.4 s into the reply to 1.2 s before its end. Same session loop as bargein.mts. No API calls.
//   npx tsx spikes/speaker-gate/field/bargein/burst.mts --field <export> [--gate <loudGate.ts>] [--gate <another>]
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildMix, SR, useFixtures } from "../firstline/mix";
import { besideGate, field, load, sha } from "../firstline/paths";
import { decodeMp3, noise, rng, scaleTo, unitEcho } from "./echo";
import { runSession, type Mic, type Ref, type Voice } from "./session";

const here = dirname(fileURLToPath(import.meta.url));
const f = field(here);
useFixtures(f.fixtures);
const greet = join(resolve(f.fixtures, "../../.."), "public/audio/greeting");
const work = join(here, "work");
const gates = process.argv.flatMap((a, i, all) => (all[i - 1] === "--gate" ? [resolve(a)] : []));
if (!gates.length) gates.push(f.gate);
const voice = (n: string): Voice => {
  const played = scaleTo(decodeMp3(join(greet, `${n}.mp3`), work, n), -24);
  return { played, echo: unitEcho(played, "clean") };
};
const clip = voice("open/greetingDine-ko");
const REPLIES = ["greeting-en", "greeting-ko", "greeting-ja", "greeting-zh", "greetingDine-es", "greetingDine-fr"].map(voice);
const ROOM = noise(SR * 60, -60, 7);
const clipMs = (clip.played.length / SR) * 1000;

for (const gate of gates) {
  const openMic: () => Mic = (await load(besideGate(gate, "openMic.ts"))).openMic;
  const playRef: () => Ref = (await load(besideGate(gate, "playRef.ts"))).playRef;
  console.log(`build: loudGate ${sha(gate)}, openMic ${sha(besideGate(gate, "openMic.ts"))}, playRef ${sha(besideGate(gate, "playRef.ts"))}`);
  console.log("  coupling | burst dBFS RMS | cut KIBO off at 150 / 250 / 350 / 450 ms of burst");
  for (const C of [-30, -15])
    for (const db of [-18, -26]) {
      const cells = [150, 250, 350, 450].map((dur) => {
        let cuts = 0;
        let n = 0;
        REPLIES.forEach((reply, ri) => {
          for (let k = 0; k < 4; k++) {
            const r = rng(1000 * ri + 10 * k + dur + 7 * -db);
            const firstAt = clipMs + 1000;
            const cu = buildMix(null, 0, [["enrol-en", firstAt]], firstAt + 15000, -36, -26);
            const firstReplyAt = cu.lines[0][1] + 1300;
            const L = (reply.played.length / SR) * 1000;
            const a = Math.round(((firstReplyAt + 400 + r() * (L - 1600)) / 1000) * SR);
            const burst = noise(Math.round((dur / 1000) * SR), db, 99 + k);
            for (let i = 0; i < burst.length; i++) cu.x[a + i] += burst[i];
            const lengthMs = firstReplyAt + L + 2000;
            const res = runSession({ mic: openMic(), ref: playRef(), clip, replies: [reply], firstReplyAt, gapMs: 1200, echoDb: () => -24 + C, delayMs: 120, phaseMs: r() * 40, room: ROOM.slice(0, cu.x.length), cust: cu.x, duckDb: 0, barge: true, lengthMs });
            n++;
            if (res.barges.length) cuts++;
          }
        });
        return `${cuts}/${n}`.padStart(5);
      });
      console.log(`  ${String(C).padStart(4)} dB  | ${String(db).padStart(4)}           | ${cells.join("   ")}`);
    }
}
