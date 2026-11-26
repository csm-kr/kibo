import type { SpeechLanguage } from "@/lib/i18n/languages";

// The greeting as a prepared clip (11-26, the first hello): Live needs 2 to 3 s to connect before it can say its
// first line, so the phone says that line itself the moment voice starts. One file per AI language and greeting,
// spoken by Gemini Live itself in the voice it answers with, since the config names none (`npm run fixtures:greeting`,
// scripts/make-greeting-clips.ts; scripts/greeting-clips.test.ts fails when the copy and the files disagree). Live is
// told what was said and does not say it again (src/lib/voice/greeting.ts).

export type GreetingClipKey = "greeting" | "greetingDine";

/** `open` (VOICE_INPUT=open): the same clip cut before the line about holding the mic (scripts/cut-open-greeting-clips.ts). */
export const greetingClipUrl = (key: GreetingClipKey, language: SpeechLanguage, open = false) =>
  `/audio/greeting/${open ? "open/" : ""}${key}-${language}.mp3`;

const clips = new Map<string, Promise<AudioBuffer | null>>();

/**
 * The clip, fetched and decoded once per page. A static file, so it is loaded when the phone's page opens and is
 * ready at the tap; decoding needs no tap (an OfflineAudioContext). Null when it cannot be had: Live greets then.
 */
export function loadClip(url: string): Promise<AudioBuffer | null> {
  let clip = clips.get(url);
  if (!clip) {
    clip = fetch(url)
      .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error("no clip"))))
      .then((bytes) => new OfflineAudioContext(1, 1, 24000).decodeAudioData(bytes))
      .catch(() => {
        // Asked again at the next voice start.
        clips.delete(url);
        return null;
      });
    clips.set(url, clip);
  }
  return clip;
}
