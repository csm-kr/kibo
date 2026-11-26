import { describe, expect, it } from "vitest";
import { cueAt, ORDER_AT, recordingMarks, recordingName, wavFile } from "./levelGap";

describe("wavFile", () => {
  it("is a mono 16-bit PCM WAV at the given rate holding the chunks in order", () => {
    const wav = wavFile([Int16Array.from([1, -2]), Int16Array.from([32767])], 16000);
    const v = new DataView(wav.buffer);
    const text = (at: number) => String.fromCharCode(...wav.slice(at, at + 4));
    expect(wav.length).toBe(44 + 6);
    expect(text(0)).toBe("RIFF");
    expect(v.getUint32(4, true)).toBe(36 + 6);
    expect(text(8)).toBe("WAVE");
    expect(text(12)).toBe("fmt ");
    expect(v.getUint16(20, true)).toBe(1); // PCM
    expect(v.getUint16(22, true)).toBe(1); // mono
    expect(v.getUint32(24, true)).toBe(16000);
    expect(v.getUint32(28, true)).toBe(32000); // bytes a second
    expect(v.getUint16(34, true)).toBe(16);
    expect(text(36)).toBe("data");
    expect(v.getUint32(40, true)).toBe(6);
    expect([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true)]).toEqual([1, -2, 32767]);
  });

  it("with nothing recorded is a valid empty file", () => {
    expect(wavFile([], 16000).length).toBe(44);
  });
});

describe("cueAt", () => {
  it("follows the level-gap protocol: silent, the order at about 10 s, silent, again at about 35 s, silent", () => {
    expect(ORDER_AT).toEqual([
      [10, 16],
      [35, 41],
    ]);
    expect(cueAt(0)).toBe("silent");
    expect(cueAt(9.9)).toBe("silent");
    expect(cueAt(10)).toBe("order");
    expect(cueAt(15.9)).toBe("order");
    expect(cueAt(16)).toBe("silent");
    expect(cueAt(35)).toBe("again");
    expect(cueAt(41)).toBe("silent");
    expect(cueAt(59)).toBe("silent");
  });
});

describe("recordingName", () => {
  it("names the local time and, when the greeting played, its span in seconds", () => {
    const at = new Date(2026, 10, 27, 6, 5, 9);
    expect(recordingName(at, null)).toBe("kibo-levelgap-20261127-060509");
    expect(recordingName(at, [0.512, 3.4])).toBe("kibo-levelgap-20261127-060509-clip-0.51-3.40");
  });
});

describe("recordingMarks", () => {
  it("says what the file holds, when the greeting played and when the order was asked for", () => {
    const m = recordingMarks({
      startedAt: new Date("2026-11-26T21:05:09.000Z"),
      samples: 16000 * 60,
      clipUrl: "/audio/greeting/open/greetingDine-ko.mp3",
      clip: [0.512, 3.4],
      outputLatencyS: 0.02,
      userAgent: "UA",
    });
    expect(m).toEqual({
      startedAt: "2026-11-26T21:05:09.000Z",
      rate: 16000,
      seconds: 60,
      capture: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, path: "pcm-recorder worklet, downsampleTo16k" },
      clip: { url: "/audio/greeting/open/greetingDine-ko.mp3", startS: 0.512, endS: 3.4, outputLatencyS: 0.02 },
      orderAskedAtS: [
        [10, 16],
        [35, 41],
      ],
      userAgent: "UA",
    });
  });

  it("has no clip when none played", () => {
    expect(recordingMarks({ startedAt: new Date(0), samples: 8000, clipUrl: null, clip: null, outputLatencyS: null, userAgent: "UA" }).clip).toBeNull();
  });
});
