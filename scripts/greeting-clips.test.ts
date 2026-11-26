// The phone's prepared greeting (public/audio/greeting/, `npm run fixtures:greeting`): a clip for every language and
// greeting the phone can say, each saying today's copy. A changed line in src/lib/i18n without new clips fails here,
// because the phone would say the old sentence and tell Live it said the new one.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lt, SPEECH_LANGUAGES } from "@/lib/i18n/languages";
import { greetingClipUrl } from "@/lib/voice/greetingClip";
import { OPEN_CLIP_DIR } from "./cut-open-greeting-clips";
import { CLIP_DIR, CLIP_KEYS, clipText, letters } from "./make-greeting-clips";

const DIR = join(process.cwd(), CLIP_DIR);
const index = JSON.parse(readFileSync(join(DIR, "clips.json"), "utf8")) as { clips: Record<string, { text: string; seconds: number }> };
const all = SPEECH_LANGUAGES.flatMap((language) => CLIP_KEYS.map((key) => ({ key, language })));

describe("greeting clips", () => {
  it("are one per language and greeting, and no other", () => {
    expect(Object.keys(index.clips).sort()).toEqual(all.map((c) => `${c.key}-${c.language}`).sort());
  });

  it.each(all)("$key-$language says the phone's copy, and its file holds that many seconds of 48 kbit/s audio", ({ key, language }) => {
    const clip = index.clips[`${key}-${language}`];
    expect(clip.text).toBe(clipText(key, language));
    expect(clip.seconds).toBeGreaterThan(1.5);
    expect(clip.seconds).toBeLessThan(12);
    // The file the phone asks for, under public/.
    const bytes = statSync(join(process.cwd(), "public", greetingClipUrl(key, language))).size;
    expect(bytes / (clip.seconds * 6000)).toBeGreaterThan(0.8);
    expect(bytes / (clip.seconds * 6000)).toBeLessThan(1.25);
  });

  it("the greeting has one wording on every kind of kiosk: a clip is chosen by language and greeting alone", () => {
    for (const { key, language } of all) expect(lt(key, language, "ticket"), `${key}-${language}`).toBe(lt(key, language));
  });

  it("a transcript is compared by its letters: spacing and punctuation may differ, words may not", () => {
    expect(letters("Hi! Eat here, or take out?")).toBe(letters("hi eat here or take out"));
    expect(letters("안녕하세요! 드시고 가세요")).toBe(letters("안녕하세요 드시고가세요."));
    expect(letters("Hi! Eat here?")).not.toBe(letters("Hi! Eat there?"));
  });
});

describe("open-microphone greeting clips (VOICE_INPUT=open, scripts/cut-open-greeting-clips.ts)", () => {
  const OPEN = join(process.cwd(), OPEN_CLIP_DIR);
  const open = JSON.parse(readFileSync(join(OPEN, "clips.json"), "utf8")) as { clips: Record<string, { text: string; seconds: number }> };

  it("are one per language and greeting, and no other", () => {
    expect(Object.keys(open.clips).sort()).toEqual(all.map((c) => `${c.key}-${c.language}`).sort());
  });

  it.each(all)("$key-$language says the greeting without the line about holding the mic, cut from the full clip", ({ key, language }) => {
    const clip = open.clips[`${key}-${language}`];
    expect(letters(clip.text)).toBe(letters(lt(key, language)));
    expect(clip.seconds).toBeLessThan(index.clips[`${key}-${language}`].seconds);
    const bytes = statSync(join(process.cwd(), "public", greetingClipUrl(key, language, true))).size;
    expect(bytes / (clip.seconds * 6000)).toBeGreaterThan(0.8);
    expect(bytes / (clip.seconds * 6000)).toBeLessThan(1.25);
  });
});

