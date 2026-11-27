// The talk-over takes on /mic-test (kibo-59, kibo-fd 11-27): KIBO's own recorded voice plays for 12 to 15 s and the
// person talks over it on cue, so the offline study (spikes/speaker-gate/field/, feat/hold-to-talk) can see how the
// phone's echo, after the browser's canceller, looks next to what was played. Two WAVs are kept in the page's memory
// and saved on the phone with a JSON of marks: the microphone as the app's worklet gets it, and KIBO's voice as it was
// sent to the speaker, both at the context rate and both placed on the AudioContext clock. Nothing is sent anywhere.
//
// Every take opens with LEAD_S of KIBO talking and nobody else (where the echo's shape and gain are learnt), and ends
// TAIL_S after KIBO stops.
//   over:      the hero order said over KIBO from the end of the lead until KIBO stops.
//   shortYes:  a short "Yes, please pay." 1 s after a KIBO sentence starts (short early lines broke the last rule).
//   move:      nobody talks; the phone goes from about 25 cm to 10 cm and back while KIBO plays (a real coupling jump).
//   neighbour: a second person talks through the lead and on; the customer says the order after the lead.

export type TakeId = "over" | "shortYes" | "move" | "neighbour";
export const TAKES: TakeId[] = ["over", "shortYes", "move", "neighbour"];
export type TakeCue = "silent" | "order" | "yes" | "closer" | "back" | "neighbour" | "end";

/** KIBO's voice: the Korean greetings (Live's own voice, recorded), with natural pauses between their sentences. */
export const PLAYLIST = [{ url: "/audio/greeting/greeting-ko.mp3" }, { url: "/audio/greeting/greetingDine-ko.mp3" }];
/** The pause between two clips, as between two of KIBO's sentences. */
export const KIBO_GAP_S = 0.6;
export const LEAD_S = 5;
export const TAIL_S = 3;
/** How long the short line's cue shows, and the phone stays close in the move take. */
const SHORT_CUE_S = 2.5;
const CLOSE_S = 3.5;

export interface ClipAt {
  /** When the clip starts, AudioContext seconds. */
  at: number;
  seconds: number;
}

/** The take's cues on the context clock, in order; the last is "end", when the recording stops. */
export function schedule(take: TakeId, clips: ClipAt[]): { cue: TakeCue; at: number }[] {
  const start = clips[0].at;
  const kiboEnd = Math.max(...clips.map((c) => c.at + c.seconds));
  const lead = start + LEAD_S;
  const end = { cue: "end" as const, at: kiboEnd + TAIL_S };
  if (take === "over")
    return [
      { cue: "silent", at: start },
      { cue: "order", at: lead },
      { cue: "silent", at: kiboEnd },
      end,
    ];
  if (take === "shortYes") {
    const sentence = clips.find((c) => c.at >= lead);
    const yes = (sentence ? sentence.at : lead) + 1;
    return [
      { cue: "silent", at: start },
      { cue: "yes", at: yes },
      { cue: "silent", at: yes + SHORT_CUE_S },
      end,
    ];
  }
  if (take === "move")
    return [
      { cue: "silent", at: start },
      { cue: "closer", at: lead },
      { cue: "back", at: lead + CLOSE_S },
      { cue: "silent", at: kiboEnd },
      end,
    ];
  return [
    { cue: "silent", at: start },
    { cue: "neighbour", at: start + 0.5 },
    { cue: "order", at: lead },
    { cue: "silent", at: kiboEnd },
    end,
  ];
}

/** The cue at context time `t`. */
export function cueAt(cues: { cue: TakeCue; at: number }[], t: number): TakeCue {
  let now: TakeCue = "silent";
  for (const c of cues) if (t >= c.at) now = c.cue;
  return now;
}

/** Float samples as 16-bit PCM for a WAV. */
export function toInt16(x: Float32Array): Int16Array {
  return Int16Array.from(x, (v) => Math.max(-32768, Math.min(32767, Math.round(v * 32768))));
}

const CONSTRAINTS = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } as const;
/** The microphone as useLiveVoice asks for it. */
export const TALK_OVER_CONSTRAINTS: MediaTrackConstraints = CONSTRAINTS;

export interface TalkOverMarks {
  kind: "kibo-talkover";
  take: TakeId;
  startedAt: string;
  /** The context's sample rate: both WAVs are at it. */
  rate: number;
  /** firstSampleS: the context time of each WAV's first sample (from the worklet's currentFrame). */
  mic: { file: "mic"; firstSampleS: number; seconds: number; path: string };
  ref: { file: "ref"; firstSampleS: number; seconds: number; gain: 1; clips: { url: string; sha256: string; startS: number; seconds: number }[] };
  cues: { cue: TakeCue; at: number }[];
  /** getOutputTimestamp() at the start and the end: contextTime against performance.now(). */
  outputTimestamps: { contextTime: number; performanceTime: number }[];
  outputLatencyS: number | null;
  baseLatencyS: number | null;
  constraints: typeof CONSTRAINTS;
  settings: MediaTrackSettings;
  userAgent: string;
  /** Typed by the person: the phone model and the media volume. */
  note: string;
}

export function talkOverMarks(r: {
  take: TakeId;
  startedAt: Date;
  rate: number;
  mic: { firstSampleS: number; samples: number };
  ref: { firstSampleS: number; samples: number };
  clips: { url: string; sha256: string; startS: number; seconds: number }[];
  cues: { cue: TakeCue; at: number }[];
  outputTimestamps: { contextTime: number; performanceTime: number }[];
  outputLatencyS: number | null;
  baseLatencyS: number | null;
  settings: MediaTrackSettings;
  userAgent: string;
  note: string;
}): TalkOverMarks {
  return {
    kind: "kibo-talkover",
    take: r.take,
    startedAt: r.startedAt.toISOString(),
    rate: r.rate,
    mic: { file: "mic", firstSampleS: r.mic.firstSampleS, seconds: r.mic.samples / r.rate, path: "take-recorder worklet, after the browser's echo cancellation, context rate" },
    // useLiveVoice plays KIBO's buffers straight to the destination, with no gain node.
    ref: { file: "ref", firstSampleS: r.ref.firstSampleS, seconds: r.ref.samples / r.rate, gain: 1, clips: r.clips },
    cues: r.cues,
    outputTimestamps: r.outputTimestamps,
    outputLatencyS: r.outputLatencyS,
    baseLatencyS: r.baseLatencyS,
    constraints: CONSTRAINTS,
    settings: r.settings,
    userAgent: r.userAgent,
    note: r.note,
  };
}
