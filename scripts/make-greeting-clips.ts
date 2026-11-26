// The phone's prepared greeting (src/lib/voice/greetingClip.ts): every greeting the phone can say, spoken by Gemini
// Live itself and saved, one MP3 per AI language and greeting in public/audio/greeting/. Live, not Gemini TTS: the
// phone's config names no voice, Live's default voice matched none of the 30 TTS voices, and naming one made the
// connection slower (spikes/fast-hello/logs/voice-match-en.json, setup-*.json; 11-26). So the clip is the very voice
// that answers after it.
// One Live session (model and recognition settings as the phone's, no tools, one line of instructions) gets each line
// as the phone's greeting turn and says it; a clip is kept only when Live's own transcript of what it said is the
// line, letter for letter (R-017). The speech is cut to 20 ms of quiet around it with 10 ms fades, so it starts at
// once; 24 kHz mono, 48 kbit/s. clips.json beside the files holds the text each one says; scripts/greeting-clips.test.ts
// fails when the copy in src/lib/i18n changed and the clips were not made again.
// Run with `npm run fixtures:greeting` (reads GEMINI_API_KEY from .env; needs ffmpeg), or with clip names
// (`-- greeting-ko greetingDine-th`) to make only those again. The key is never printed.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GoogleGenAI, type LiveServerMessage } from "@google/genai";
import { getKiosk } from "@/lib/adapters/catalog";
import { liveConfig, liveConnectConfig } from "@/lib/agent/live";
import { lt, SPEECH_LANGUAGES, type SpeechLanguage } from "@/lib/i18n/languages";
import { GREETING_NOTE } from "@/lib/voice/greeting";
import type { GreetingClipKey } from "@/lib/voice/greetingClip";
import { fade, trimToSpeech } from "./wav";

const LIVE_RATE = 24_000;
const TRIES = 3;
export const CLIP_KEYS: GreetingClipKey[] = ["greeting", "greetingDine"];
export const CLIP_DIR = "public/audio/greeting";

/** What a clip says: the greeting, then how to answer by voice (as AssistantPanel passes it to useLiveVoice). */
export const clipText = (key: GreetingClipKey, language: SpeechLanguage) => `${lt(key, language)} ${lt("greetingHold", language)}`;

/** Letters and digits only: a transcript may space and punctuate a sentence differently, never word it differently. */
export const letters = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function mp3(samples: Int16Array, file: string) {
  const out = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "error", "-y", "-f", "s16le", "-ar", String(LIVE_RATE), "-ac", "1", "-i", "pipe:0", "-codec:a", "libmp3lame", "-b:a", "48k", file],
    { input: Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength) },
  );
  if (out.status !== 0) throw new Error(`ffmpeg failed for ${file}`);
}

async function main() {
  if (!process.env.GEMINI_API_KEY) {
    console.error("GEMINI_API_KEY is not set (.env).");
    process.exit(1);
  }
  const only = process.argv.slice(2);
  const dir = join(process.cwd(), CLIP_DIR);
  mkdirSync(dir, { recursive: true });
  const index = join(dir, "clips.json");
  const clips: Record<string, { text: string; seconds: number }> = existsSync(index)
    ? (JSON.parse(readFileSync(index, "utf8")) as { clips: Record<string, { text: string; seconds: number }> }).clips
    : {};

  // The phone's model and recognition settings; no voice is named, so this is the voice the phone's Live speaks with.
  const { model, languageCode } = liveConfig(getKiosk("malo"), { cart: [], status: "connected", dineOption: null, locale: "en" });
  const system = `Each message that starts with "${GREETING_NOTE}" comes from the phone: say the sentence after it once, word for word, in its own language, and nothing else.`;
  let audio: Buffer[] = [];
  let said = "";
  let done = false;
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { apiVersion: "v1alpha" } });
  const live = await ai.live.connect({
    model,
    config: liveConnectConfig(system, [], languageCode),
    callbacks: {
      onmessage: (m: LiveServerMessage) => {
        const sc = m.serverContent;
        for (const p of sc?.modelTurn?.parts ?? []) if (p.inlineData?.data) audio.push(Buffer.from(p.inlineData.data, "base64"));
        if (sc?.outputTranscription?.text) said += sc.outputTranscription.text;
        if (sc?.turnComplete) done = true;
      },
      onerror: () => {},
      onclose: () => (done = true),
    },
  });
  const failed: string[] = [];
  try {
    for (const language of SPEECH_LANGUAGES) {
      for (const key of CLIP_KEYS) {
        const name = `${key}-${language}`;
        if (only.length > 0 && !only.includes(name)) continue;
        const text = clipText(key, language);
        let kept = false;
        for (let attempt = 1; attempt <= TRIES && !kept; attempt++) {
          audio = [];
          said = "";
          done = false;
          live.sendClientContent({ turns: [{ role: "user", parts: [{ text: `${GREETING_NOTE} ${text}` }] }], turnComplete: true });
          for (let i = 0; i < 300 && !done; i++) await sleep(100);
          // The transcript's last words can arrive just after the turn's end.
          await sleep(500);
          const pcm = Buffer.concat(audio);
          const samples = new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.length - (pcm.length % 2)));
          if (letters(said) !== letters(text) || samples.length === 0) {
            console.log(`${name}: try ${attempt} said something else (${letters(said).length} letters for ${letters(text).length})`);
            continue;
          }
          const speech = fade(trimToSpeech(samples, LIVE_RATE, 20), LIVE_RATE, 10);
          mp3(speech, join(dir, `${name}.mp3`));
          clips[name] = { text, seconds: Math.round((speech.length / LIVE_RATE) * 100) / 100 };
          console.log(`${name}.mp3: ${clips[name].seconds} s`);
          kept = true;
        }
        if (!kept) failed.push(name);
      }
    }
  } finally {
    live.close();
  }
  const sorted = Object.fromEntries(Object.entries(clips).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(index, JSON.stringify({ voice: "Gemini Live's default voice (no voice named in the config)", model, clips: sorted }, null, 2) + "\n");
  if (failed.length > 0) throw new Error(`not made: ${failed.join(", ")}`);
}

if (process.argv[1]?.endsWith("make-greeting-clips.ts")) {
  main().catch((e) => {
    console.error("greeting clips failed:", e instanceof Error ? e.message : "error");
    process.exit(1);
  });
}
