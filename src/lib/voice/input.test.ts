import { afterEach, describe, expect, it, vi } from "vitest";
import { bargeIn, voiceInput } from "./input";

afterEach(() => vi.unstubAllEnvs());

describe("voice input settings (server)", () => {
  it("VOICE_INPUT: open only when set to open", () => {
    vi.stubEnv("VOICE_INPUT", "open");
    expect(voiceInput()).toBe("open");
    vi.stubEnv("VOICE_INPUT", "");
    expect(voiceInput()).toBe("hold");
  });

  it("VOICE_BARGE_IN: on by default, off only when set to off (the switch for the tag, no rebuild)", () => {
    vi.stubEnv("VOICE_BARGE_IN", "");
    expect(bargeIn()).toBe(true);
    vi.stubEnv("VOICE_BARGE_IN", "off");
    expect(bargeIn()).toBe(false);
    vi.stubEnv("VOICE_BARGE_IN", "on");
    expect(bargeIn()).toBe(true);
  });
});
