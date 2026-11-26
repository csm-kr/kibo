// Which named voice does Gemini Live speak with when the config names none? The docs do not say (read 11-26), and
// the phone's prepared greeting must sound like the voice that answers after it. Live's own greeting (saved by
// `probe.ts --mode setup --save-audio <dir>`) is compared with the same sentence from Gemini TTS in each of its 30
// prebuilt voices, by two plain measures over the voiced 40 ms frames:
//   f0Hz    median pitch (autocorrelation, 60 to 400 Hz)
//   ltasDb  distance between the long-term average spectra: 24 log-spaced bands from 100 Hz to 8 kHz, in dB, each
//           spectrum with its own mean taken off (so loudness does not count), root mean square of the differences
// The smallest ltasDb with a matching pitch is the likely voice; a measure, not a listening test.
//
//   npx tsx --env-file=.env spikes/fast-hello/voice-match.ts --live <dir with live-*.wav> --cache <dir for TTS wavs> --lang en
// Writes spikes/fast-hello/logs/voice-match-<lang>.json. One TTS request per voice (kept in --cache); no Live session.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GoogleGenAI } from "@google/genai";
import { getKiosk } from "@/lib/adapters/catalog";
import { lt } from "@/lib/i18n/languages";
import { cutTrailingBurst, readWav, ttsPcm, writeWav } from "../../scripts/wav";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}
const LIVE = arg("live", "");
const CACHE = arg("cache", "");
const LANG = arg("lang", "en") as "ko" | "en";
const MODEL = process.env.GEMINI_TTS_MODEL ?? "gemini-3.8-flash-tts";
const RATE = 24000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const VOICES = [
  "Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede", "Callirrhoe", "Autonoe",
  "Enceladus", "Iapetus", "Umbriel", "Algieba", "Despina", "Erinome", "Algenib", "Rasalgethi", "Laomedeia", "Achernar",
  "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird", "Zubenelgenubi", "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat",
];

const N = 1024;
const HOP = 480;
const BANDS = 24;

function fftPower(frame: Float64Array): Float64Array {
  const re = Float64Array.from(frame);
  const im = new Float64Array(N);
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j], re[i]];
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < N; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
  const p = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) p[i] = re[i] * re[i] + im[i] * im[i];
  return p;
}

function pitch(frame: Float64Array): number | null {
  const lo = Math.floor(RATE / 400);
  const hi = Math.ceil(RATE / 60);
  let e = 0;
  for (const x of frame) e += x * x;
  let best = 0;
  let lag = 0;
  for (let l = lo; l <= hi; l++) {
    let c = 0;
    for (let i = 0; i + l < N; i++) c += frame[i] * frame[i + l];
    if (c > best) {
      best = c;
      lag = l;
    }
  }
  // A clear period only: unvoiced consonants have none.
  return lag > 0 && best / e > 0.5 ? RATE / lag : null;
}

function features(pcm: Int16Array, rate: number): { f0Hz: number; ltas: number[]; seconds: number } {
  if (rate !== RATE) throw new Error(`expected ${RATE} Hz audio, got ${rate}`);
  const edges = Array.from({ length: BANDS + 1 }, (_, i) => 100 * (8000 / 100) ** (i / BANDS));
  const sums = new Float64Array(BANDS);
  const f0: number[] = [];
  let frames = 0;
  for (let at = 0; at + N <= pcm.length; at += HOP) {
    const frame = new Float64Array(N);
    let rms = 0;
    for (let i = 0; i < N; i++) {
      frame[i] = pcm[at + i] / 0x8000;
      rms += frame[i] * frame[i];
    }
    if (Math.sqrt(rms / N) < 0.02) continue;
    const hz = pitch(frame);
    if (hz !== null) f0.push(hz);
    for (let i = 0; i < N; i++) frame[i] *= 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
    const p = fftPower(frame);
    for (let b = 0; b < BANDS; b++) {
      let s = 0;
      for (let k = Math.ceil((edges[b] * N) / RATE); k < (edges[b + 1] * N) / RATE; k++) s += p[k];
      sums[b] += s;
    }
    frames++;
  }
  const db = Array.from(sums, (s) => 10 * Math.log10(s / Math.max(frames, 1) + 1e-12));
  const mean = db.reduce((a, b) => a + b, 0) / BANDS;
  f0.sort((a, b) => a - b);
  return { f0Hz: Math.round(f0[Math.floor(f0.length / 2)] ?? 0), ltas: db.map((x) => x - mean), seconds: Math.round((pcm.length / rate) * 100) / 100 };
}

const distance = (a: number[], b: number[]) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0) / a.length);

async function tts(ai: GoogleGenAI, voice: string, text: string): Promise<Int16Array> {
  const file = join(CACHE, `tts-${voice}-${LANG}.wav`);
  if (existsSync(file)) return readWav(readFileSync(file)).samples;
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await ai.models.generateContent({
        model: MODEL,
        contents: [{ role: "user", parts: [{ text }] }],
        config: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
      });
      const b64 = res.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData?.data;
      if (!b64) throw new Error("no audio");
      const raw = Buffer.from(b64, "base64");
      const { rate, samples } = raw.toString("ascii", 0, 4) === "RIFF" ? readWav(raw) : { rate: RATE, samples: ttsPcm(raw) };
      const pcm = cutTrailingBurst(samples, rate);
      writeFileSync(file, writeWav(pcm, rate));
      return pcm;
    } catch (e) {
      const status = typeof e === "object" && e !== null && "status" in e ? e.status : undefined;
      if (attempt >= 4 || (status !== 429 && status !== 500 && status !== 503 && !(e instanceof Error && e.message === "no audio"))) throw e;
      await sleep(15_000);
    }
  }
}

async function main() {
  if (!LIVE || !CACHE) throw new Error("--live and --cache are required");
  mkdirSync(CACHE, { recursive: true });
  const text = `${lt("greetingDine", LANG, getKiosk("malo").domain)} ${lt("greetingHold", LANG)}`;
  const liveFiles = readdirSync(LIVE).filter((f) => f.startsWith("live-") && f.includes(`-${LANG}-`) && f.endsWith(".wav"));
  if (liveFiles.length === 0) throw new Error("no live-*.wav for this language");
  const live = liveFiles.map((f) => {
    const { rate, samples } = readWav(readFileSync(join(LIVE, f)));
    return { file: f, ...features(samples, rate) };
  });
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const voices = [];
  for (const voice of VOICES) {
    const f = features(await tts(ai, voice, text), RATE);
    const ltasDb = live.map((l) => Math.round(distance(l.ltas, f.ltas) * 100) / 100);
    voices.push({ voice, f0Hz: f.f0Hz, seconds: f.seconds, ltasDb, meanLtasDb: Math.round((ltasDb.reduce((a, b) => a + b, 0) / ltasDb.length) * 100) / 100 });
    console.log(`${voice.padEnd(14)} f0 ${f.f0Hz} Hz  ltas ${ltasDb.join(" ")} dB`);
  }
  voices.sort((a, b) => a.meanLtasDb - b.meanLtasDb);
  // How far apart two takes of one voice are: Live against Live.
  const liveToLive = live.flatMap((a, i) => live.slice(i + 1).map((b) => Math.round(distance(a.ltas, b.ltas) * 100) / 100));
  const out = {
    about:
      "Live's greeting (files named by the Live voice: 'default' = no voice in the config) against Gemini TTS in each prebuilt voice, " +
      "same sentence. f0Hz = median pitch; ltasDb = distance between long-term average spectra (24 log bands, 100 Hz to 8 kHz, " +
      "mean removed), one value per Live file; liveToLiveDb = the same distance between the Live files themselves. " +
      "spikes/fast-hello/voice-match.ts. A measure, not a listening test.",
    at: new Date().toISOString(),
    ttsModel: MODEL,
    lang: LANG,
    text,
    live: live.map(({ file, f0Hz, seconds }) => ({ file, f0Hz, seconds })),
    liveToLiveDb: liveToLive,
    voices,
  };
  const dir = join(process.cwd(), "spikes/fast-hello/logs");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `voice-match-${LANG}.json`);
  writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
  console.log(file, "\nclosest:", voices.slice(0, 5).map((v) => `${v.voice} ${v.meanLtasDb} dB, ${v.f0Hz} Hz`).join("; "), "\nlive f0:", live.map((l) => l.f0Hz).join(" "));
}

main().catch((e) => {
  console.error("voice-match failed:", e instanceof Error ? e.name : "error", typeof e === "object" && e !== null && "status" in e ? e.status : e instanceof Error ? e.message.slice(0, 120) : "");
  process.exit(1);
});
