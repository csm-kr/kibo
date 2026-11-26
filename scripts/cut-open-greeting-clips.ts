// The greeting clips for VOICE_INPUT=open (11-27): with no press, the greeting must not end with "Hold the mic button
// while you talk." Each hold-mode clip (public/audio/greeting/, scripts/make-greeting-clips.ts) is the greeting and
// then that sentence, said by Gemini Live in one breath with short pauses between sentences, so the open clip is the
// hold clip cut at the pause before it: no new voice, no Live session. Which pause is checked, not guessed (a pause
// can fall inside a sentence, as in Spanish): the clip is cut at each pause in turn, the cut is transcribed by Gemini
// (GEMINI_TEXT_MODEL), and the first cut whose transcript is the greeting letter for letter is kept (as the maker
// keeps a clip only when Live's own transcript is the line, R-017). A clip with no such cut is not made; the phone
// then lets Live say the greeting, as it does when a clip cannot be had.
// Cut 20 ms into the pause with a 10 ms fade; 24 kHz mono, 48 kbit/s, as the hold clips. clips.json beside the files
// holds the text each one says and where it was cut; scripts/greeting-clips.test.ts checks them.
// Run with `npm run fixtures:greeting-open` (reads GEMINI_API_KEY from .env; needs ffmpeg). The key is never printed.

import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GoogleGenAI } from "@google/genai";
import { lt, SPEECH_LANGUAGES } from "@/lib/i18n/languages";
import { CLIP_DIR, CLIP_KEYS, letters } from "./make-greeting-clips";

export const OPEN_CLIP_DIR = `${CLIP_DIR}/open`;

function pauses(file: string): [number, number][] {
  const out = spawnSync("ffmpeg", ["-hide_banner", "-i", file, "-af", "silencedetect=noise=-40dB:d=0.2", "-f", "null", "-"], { encoding: "utf8" }).stderr;
  const starts = [...out.matchAll(/silence_start: ([\d.]+)/g)].map((m) => Number(m[1]));
  const ends = [...out.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  return starts.map((s, i) => [s, ends[i] ?? s]);
}

function cut(file: string, at: number, out: string, args: string[]) {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", file, "-t", at.toFixed(3), "-af", `afade=t=out:st=${(at - 0.01).toFixed(3)}:d=0.01`, "-ac", "1", ...args, out]);
  if (r.status !== 0) throw new Error(`ffmpeg failed for ${out}`);
}

async function transcribe(ai: GoogleGenAI, wav: Buffer): Promise<string> {
  const res = await ai.models.generateContent({
    model: process.env.GEMINI_TEXT_MODEL ?? "gemini-3.8-flash",
    contents: [
      {
        role: "user",
        parts: [{ inlineData: { mimeType: "audio/wav", data: wav.toString("base64") } }, { text: "Write down exactly the words spoken in this audio, in the language spoken. Output only the words." }],
      },
    ],
  });
  return res.text ?? "";
}

async function main() {
  if (!process.env.GEMINI_API_KEY) {
    console.error("GEMINI_API_KEY is not set (.env).");
    process.exit(1);
  }
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const src = join(process.cwd(), CLIP_DIR);
  const dir = join(process.cwd(), OPEN_CLIP_DIR);
  mkdirSync(dir, { recursive: true });
  const tmp = join(process.env.TMPDIR ?? "/tmp", `kibo-open-clip-${process.pid}.wav`);
  const clips: Record<string, { text: string; seconds: number; cutAt: number }> = {};
  let calls = 0;
  for (const language of SPEECH_LANGUAGES)
    for (const key of CLIP_KEYS) {
      const name = `${key}-${language}`;
      const text = lt(key, language);
      const file = join(src, `${name}.mp3`);
      let kept = false;
      for (const [start] of pauses(file)) {
        const at = start + 0.02;
        cut(file, at, tmp, ["-ar", "16000"]);
        const said = await transcribe(ai, readFileSync(tmp));
        calls++;
        if (letters(said) !== letters(text)) continue;
        cut(file, at, join(dir, `${name}.mp3`), ["-ar", "24000", "-codec:a", "libmp3lame", "-b:a", "48k"]);
        clips[name] = { text, seconds: Math.round(at * 100) / 100, cutAt: Math.round(at * 1000) / 1000 };
        console.log(`${name}: cut at ${at.toFixed(2)} s`);
        kept = true;
        break;
      }
      if (!kept) console.log(`${name}: no cut says the greeting exactly; no clip`);
    }
  writeFileSync(join(dir, "clips.json"), `${JSON.stringify({ made: new Date().toISOString(), from: CLIP_DIR, clips }, null, 1)}\n`);
  console.log(`${Object.keys(clips).length} clips, ${calls} transcriptions`);
}

if (process.argv[1]?.endsWith("cut-open-greeting-clips.ts")) void main();
