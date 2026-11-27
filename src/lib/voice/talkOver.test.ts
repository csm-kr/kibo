import { describe, expect, it } from "vitest";
import { cueAt, KIBO_GAP_S, PLAYLIST, schedule, TAIL_S, LEAD_S, talkOverMarks, toInt16, type TakeId } from "./talkOver";

// The talk-over takes on /mic-test (kibo-59, kibo-fd 11-27): KIBO's voice plays and the person talks over it on cue,
// for the offline study of how the phone's echo looks next to what was played. Pure parts: the cue table and the marks.

/** The playlist's two clips as decoded: 6.83 s and 5.72 s, KIBO starting 0.3 s into the context. */
const T0 = 0.3;
const CLIPS = [
  { at: T0, seconds: 6.83 },
  { at: T0 + 6.83 + KIBO_GAP_S, seconds: 5.72 },
];
const KIBO_END = CLIPS[1].at + CLIPS[1].seconds;

describe("talk-over takes: the cue table", () => {
  it("every take has KIBO talking and nobody else for its first 5 s: the lead where the echo is learnt", () => {
    for (const take of ["over", "shortYes", "move"] as TakeId[]) {
      const cues = schedule(take, CLIPS);
      expect(cues[0], take).toEqual({ cue: "silent", at: T0 });
      expect(cues[1].at - T0, take).toBeGreaterThanOrEqual(LEAD_S);
    }
    // The neighbour take: only the neighbour talks in the lead (the customer waits as in the others).
    const n = schedule("neighbour", CLIPS);
    expect(n.slice(0, 2).map((c) => c.cue)).toEqual(["silent", "neighbour"]);
    expect(n.find((c) => c.cue === "order")!.at - T0).toBeGreaterThanOrEqual(LEAD_S);
  });

  it("over: the order is said from the end of the lead until KIBO stops, then 3 s of silence", () => {
    expect(schedule("over", CLIPS)).toEqual([
      { cue: "silent", at: T0 },
      { cue: "order", at: T0 + LEAD_S },
      { cue: "silent", at: KIBO_END },
      { cue: "end", at: KIBO_END + TAIL_S },
    ]);
  });

  it("shortYes: the short line 1 s after a KIBO sentence starts, the first that starts after the lead", () => {
    const cues = schedule("shortYes", CLIPS);
    const yes = cues.find((c) => c.cue === "yes")!;
    expect(yes.at).toBeCloseTo(CLIPS[1].at + 1, 6);
    expect(cues.at(-1)).toEqual({ cue: "end", at: KIBO_END + TAIL_S });
  });

  it("move: closer, then back, while KIBO plays and nobody talks", () => {
    const cues = schedule("move", CLIPS).map((c) => c.cue);
    expect(cues).toEqual(["silent", "closer", "back", "silent", "end"]);
    const s = schedule("move", CLIPS);
    expect(s[2].at).toBeLessThan(KIBO_END);
  });

  it("the cue now, by the context clock; before KIBO starts it is silent, after the end it is the end", () => {
    const cues = schedule("over", CLIPS);
    expect(cueAt(cues, 0)).toBe("silent");
    expect(cueAt(cues, T0 + LEAD_S - 0.01)).toBe("silent");
    expect(cueAt(cues, T0 + LEAD_S)).toBe("order");
    expect(cueAt(cues, KIBO_END + 1)).toBe("silent");
    expect(cueAt(cues, KIBO_END + TAIL_S)).toBe("end");
  });

  it("the playlist is 12 to 15 s of KIBO's own recorded voice, with a gap between its clips", () => {
    expect(PLAYLIST.length).toBeGreaterThanOrEqual(2);
    expect(KIBO_END - T0).toBeGreaterThanOrEqual(12);
    expect(KIBO_END - T0).toBeLessThanOrEqual(15);
  });
});

describe("talk-over takes: the files", () => {
  it("float samples become 16-bit PCM, clipped at full scale", () => {
    expect([...toInt16(Float32Array.from([0, 0.5, -0.5, 1, -1, 2, -2]))]).toEqual([0, 16384, -16384, 32767, -32768, 32767, -32768]);
  });

  it("the marks put both recordings, every clip and every cue on the one context clock", () => {
    const cues = schedule("over", CLIPS);
    const m = talkOverMarks({
      take: "over",
      startedAt: new Date("2026-11-27T03:00:00Z"),
      rate: 48000,
      mic: { firstSampleS: 0.0213, samples: 48000 * 17 },
      ref: { firstSampleS: 0.0213, samples: 48000 * 17 },
      clips: CLIPS.map((c, i) => ({ url: PLAYLIST[i].url, sha256: "ab".repeat(32), startS: c.at, seconds: c.seconds })),
      cues,
      outputTimestamps: [
        { contextTime: 0.01, performanceTime: 1000 },
        { contextTime: 17.4, performanceTime: 18400 },
      ],
      outputLatencyS: 0.04,
      baseLatencyS: 0.01,
      settings: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, sampleRate: 48000 },
      userAgent: "test",
      note: "phone model, volume 70%",
    });
    expect(m.kind).toBe("kibo-talkover");
    expect(m.take).toBe("over");
    expect(m.rate).toBe(48000);
    expect(m.mic).toEqual({ file: "mic", firstSampleS: 0.0213, seconds: 17, path: "take-recorder worklet, after the browser's echo cancellation, context rate" });
    expect(m.ref.file).toBe("ref");
    expect(m.ref.gain).toBe(1);
    expect(m.ref.clips).toHaveLength(2);
    expect(m.cues).toEqual(cues);
    expect(m.constraints).toEqual({ echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 });
    expect(m.settings.echoCancellation).toBe(true);
    expect(m.outputTimestamps).toHaveLength(2);
    expect(m.note).toBe("phone model, volume 70%");
  });
});
