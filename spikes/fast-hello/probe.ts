// The first hello (docs/GOAL.md "Plan of 11-26"): two questions the phone page cannot answer, asked of real Gemini
// Live through the phone's own path (a one-use token that pins the config, then a connection with the token).
//
//   setup  Does Live's setup time depend on what the token pins? Per session: token request, socket open to
//          setupComplete, and the greeting turn to its first audio. Variants, one after another in each round:
//            full     the phone's config (instructions with the menu, tools)
//            noMenu   the instructions cut at their first mention of <menu_data>: the persona and language rules
//                     stay (1,089 characters of 32,315), no greeting rule, no menu; the same tools. It says nothing
//                     to the greeting turn, so it has no helloMs
//            bare     one line of instructions, no tools
//   said   The phone plays the greeting itself. Does Live stay quiet, know the greeting was said, and not say it
//          again? The greeting goes up as a model turn that ends no turn (`role: "model"`, `turnComplete: false`);
//          after --quiet-ms without input the person answers:
//            --answer dine   a typed "Eat here, please." / "먹고 갈게요." (expected: setDineOption eat_in)
//            --answer order  the hero order as audio at four times real time (expected: addToCart first)
//          Tool calls are recorded and not run; the session ends at the first tool call or the end of the turn.
//
//   npx tsx --env-file=.env spikes/fast-hello/probe.ts --mode setup --rounds 3
//   ... --variants bare --voice Sulafat --save-audio <dir>   (a named voice; the hello's audio for voice-match.ts)
//   npx tsx --env-file=.env spikes/fast-hello/probe.ts --mode said --answer dine --lang ko --runs 2
// Results go to spikes/fast-hello/logs/<mode>-<time>.json: timings, tool names and arguments, what Live said. One
// Live session per run. The key is never printed.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GoogleGenAI, type LiveServerMessage, type Session as LiveSession } from "@google/genai";
import { getKiosk } from "@/lib/adapters/catalog";
import { liveConfig, liveConnectConfig } from "@/lib/agent/live";
import { lt } from "@/lib/i18n/languages";
import { GREETING_NOTE } from "@/lib/voice/greeting";
import { downsampleTo16k, int16ToBase64 } from "@/lib/voice/pcm";
import { readWav, writeWav } from "../../scripts/wav";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}
const MODE = arg("mode", "setup") as "setup" | "said";
const LANG = arg("lang", "en") as "ko" | "en";
const ROUNDS = Number(arg("rounds", "3"));
const RUNS = Number(arg("runs", "3"));
const ANSWER = arg("answer", "dine") as "dine" | "order";
const QUIET_MS = Number(arg("quiet-ms", "4000"));
/** setup: a folder for the hello's audio (24 kHz WAV per run), for spikes/fast-hello/voice-match.ts. Not committed. */
const SAVE = arg("save-audio", "");
/** setup: pin this voice instead of Live's default (liveConnectConfig sets none). */
const VOICE = arg("voice", "");

const kiosk = getKiosk("malo");
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { apiVersion: "v1alpha" } });
const greeting = `${lt("greetingDine", LANG, kiosk.domain)} ${lt("greetingHold", LANG)}`;

type Variant = "full" | "noMenu" | "bare";
const VARIANTS = arg("variants", "full,noMenu,bare").split(",") as Variant[];

function pinned(variant: Variant) {
  // The order as the phone's first token sees it: claimed, nothing chosen.
  const c = liveConfig(kiosk, { cart: [], status: "connected", dineOption: null, locale: LANG });
  if (variant === "noMenu") return { ...c, system: c.system.replace(/<menu_data>[\s\S]*<\/menu_data>/, "<menu_data>{}</menu_data>") };
  if (variant === "bare") return { ...c, system: `A message that starts with "${GREETING_NOTE}" comes from the phone: say the sentence after it once, word for word.`, tools: [] };
  return c;
}

interface Opened {
  live: LiveSession;
  tokenMs: number;
  setupMs: number;
  systemChars: number;
  toolsChars: number;
}

/** The phone's two steps: a token that pins the config, then a connection that sends only the model. */
async function open(variant: Variant, onmessage: (m: LiveServerMessage) => void): Promise<Opened> {
  const c = pinned(variant);
  const config = {
    ...liveConnectConfig(c.system, c.tools, c.languageCode),
    ...(VOICE ? { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } } } : {}),
  };
  const t0 = performance.now();
  const token = await ai.authTokens.create({
    config: {
      uses: 1,
      expireTime: new Date(Date.now() + 10 * 60_000).toISOString(),
      newSessionExpireTime: new Date(Date.now() + 60_000).toISOString(),
      liveConnectConstraints: { model: c.model, config },
      httpOptions: { apiVersion: "v1alpha" },
    },
  });
  const t1 = performance.now();
  const phone = new GoogleGenAI({ apiKey: token.name, httpOptions: { apiVersion: "v1alpha" } });
  // connect() resolves on setupComplete.
  const live = await phone.live.connect({ model: c.model, callbacks: { onmessage, onerror: () => {}, onclose: () => {} } });
  return {
    live,
    tokenMs: Math.round(t1 - t0),
    setupMs: Math.round(performance.now() - t1),
    systemChars: c.system.length,
    toolsChars: JSON.stringify(c.tools).length,
  };
}

async function setupRun(variant: Variant, n: number) {
  let firstAudio = 0;
  let done = false;
  let promptTokens: number | null = null;
  const audio: Buffer[] = [];
  const o = await open(variant, (m) => {
    for (const p of m.serverContent?.modelTurn?.parts ?? []) if (p.inlineData?.data) audio.push(Buffer.from(p.inlineData.data, "base64"));
    if (!firstAudio && audio.length > 0) firstAudio = performance.now();
    if (m.usageMetadata?.promptTokenCount) promptTokens = m.usageMetadata.promptTokenCount;
    if (m.serverContent?.turnComplete) done = true;
  });
  const sent = performance.now();
  o.live.sendClientContent({ turns: [{ role: "user", parts: [{ text: `${GREETING_NOTE} ${greeting}` }] }], turnComplete: true });
  for (let i = 0; i < 150 && !done; i++) await sleep(100);
  o.live.close();
  if (SAVE) {
    mkdirSync(SAVE, { recursive: true });
    const pcm = Buffer.concat(audio);
    writeFileSync(join(SAVE, `live-${VOICE || "default"}-${LANG}-${variant}-${n}.wav`), writeWav(new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2), 24000));
  }
  const { live: _live, ...times } = o;
  void _live;
  return { variant, voice: VOICE || "default", ...times, helloMs: firstAudio ? Math.round(firstAudio - sent) : null, promptTokens };
}

function heroFrames(): string[] {
  const { rate, samples } = readWav(readFileSync(join(process.cwd(), "e2e/fixtures", `hero-${LANG}.wav`)));
  const pcm = downsampleTo16k(Float32Array.from(samples, (s) => s / 0x8000), rate);
  const frames: string[] = [];
  for (let i = 0; i + 640 <= pcm.length; i += 640) frames.push(int16ToBase64(pcm.subarray(i, i + 640)));
  return frames;
}

async function saidRun() {
  let said = "";
  let heard = "";
  let audioBeforeAnswer = 0;
  let answered = false;
  let done = false;
  const tools: { name: string; args: unknown }[] = [];
  const o = await open("full", (m) => {
    const sc = m.serverContent;
    if (sc?.outputTranscription?.text) said += sc.outputTranscription.text;
    if (sc?.inputTranscription?.text) heard += sc.inputTranscription.text;
    if (!answered && sc?.modelTurn?.parts?.some((p) => p.inlineData?.data)) audioBeforeAnswer++;
    for (const c of m.toolCall?.functionCalls ?? []) tools.push({ name: c.name ?? "", args: c.args });
    if (m.toolCall?.functionCalls?.length || sc?.turnComplete) done = answered;
  });
  o.live.sendClientContent({ turns: [{ role: "model", parts: [{ text: greeting }] }], turnComplete: false });
  await sleep(QUIET_MS);
  answered = true;
  const saidBeforeAnswer = said;
  if (ANSWER === "dine") {
    o.live.sendClientContent({ turns: [{ role: "user", parts: [{ text: LANG === "ko" ? "먹고 갈게요." : "Eat here, please." }] }], turnComplete: true });
  } else {
    // What waited for the connection goes up one 40 ms frame every 10 ms (src/lib/voice/heldBack.ts), then its end.
    for (const data of heroFrames()) {
      o.live.sendRealtimeInput({ audio: { data, mimeType: "audio/pcm;rate=16000" } });
      await sleep(10);
    }
    o.live.sendRealtimeInput({ audioStreamEnd: true });
  }
  for (let i = 0; i < 200 && !done; i++) await sleep(100);
  // A tool call ends the run; what was said with it still arrives for a moment.
  await sleep(1500);
  o.live.close();
  return { answer: ANSWER, lang: LANG, setupMs: o.setupMs, audioChunksBeforeAnswer: audioBeforeAnswer, saidBeforeAnswer, heard, said, tools };
}

async function main() {
  if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is not set (.env)");
  const runs: unknown[] = [];
  if (MODE === "setup") {
    for (let r = 0; r < ROUNDS; r++) {
      for (const v of VARIANTS) {
        const out = await setupRun(v, r);
        runs.push(out);
        console.log(JSON.stringify(out));
      }
    }
  } else {
    for (let r = 0; r < RUNS; r++) {
      const out = await saidRun();
      runs.push(out);
      console.log(JSON.stringify(out));
    }
  }
  const dir = join(process.cwd(), "spikes/fast-hello/logs");
  mkdirSync(dir, { recursive: true });
  const at = new Date().toISOString();
  const file = join(dir, `${MODE}${MODE === "said" ? `-${ANSWER}-${LANG}` : ""}-${at.replace(/[:.]/g, "").slice(0, 15)}.json`);
  writeFileSync(file, JSON.stringify({ mode: MODE, at, model: pinned("full").model, greeting, runs }, null, 2) + "\n");
  console.log(file);
}

main().catch((e) => {
  // Name and status only: an upstream message can echo the request.
  console.error("probe failed:", e instanceof Error ? e.name : "error", typeof e === "object" && e !== null && "status" in e ? e.status : "");
  process.exit(1);
});
