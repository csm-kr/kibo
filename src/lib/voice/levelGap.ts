// The level-gap recording on /mic-test (11-27, the field test): one minute of what the app's microphone path hears
// (the same getUserMedia constraints and worklet as useLiveVoice, downsampled to 16 kHz as sent to Live), kept in the
// page's memory and saved on the phone as a WAV with a JSON of marks beside it. Nothing is sent anywhere. The greeting
// clip may play through the AI voice's path at the start, so the file shows what echo cancellation leaves of it and
// what gain control does to the room meanwhile. Read by spikes/speaker-gate/field/levelgap.mts (feat/hold-to-talk);
// the protocol is docs/TESTING.md "Measure the level gap once".

export const RECORD_RATE = 16000;

/** When the page asks for the hero order, in seconds from the start: about 10 s and about 35 s, 6 s each. */
export const ORDER_AT: [number, number][] = [
  [10, 16],
  [35, 41],
];

export type Cue = "silent" | "order" | "again";

export function cueAt(seconds: number): Cue {
  if (seconds >= ORDER_AT[0][0] && seconds < ORDER_AT[0][1]) return "order";
  if (seconds >= ORDER_AT[1][0] && seconds < ORDER_AT[1][1]) return "again";
  return "silent";
}

/** A mono 16-bit PCM WAV of the chunks, in order. */
export function wavFile(chunks: Int16Array[], rate: number): Uint8Array {
  const samples = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(44 + samples * 2);
  const v = new DataView(out.buffer);
  const text = (at: number, s: string) => [...s].forEach((ch, i) => v.setUint8(at + i, ch.charCodeAt(0)));
  text(0, "RIFF");
  v.setUint32(4, 36 + samples * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, "data");
  v.setUint32(40, samples * 2, true);
  let at = 44;
  for (const c of chunks)
    for (const s of c) {
      v.setInt16(at, s, true);
      at += 2;
    }
  return out;
}

const two = (n: number) => String(n).padStart(2, "0");

/** File name without extension: local time, and the greeting's span when it played. */
export function recordingName(at: Date, clip: [number, number] | null): string {
  const stamp = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
  return `kibo-levelgap-${stamp}${clip ? `-clip-${clip[0].toFixed(2)}-${clip[1].toFixed(2)}` : ""}`;
}

export interface RecordingMarks {
  startedAt: string;
  rate: number;
  seconds: number;
  capture: { echoCancellation: true; noiseSuppression: true; autoGainControl: true; channelCount: 1; path: string };
  /** startS: when the page started the clip, endS: when it ended, by the recorded samples; the speaker adds outputLatencyS. */
  clip: { url: string; startS: number; endS: number; outputLatencyS: number | null } | null;
  orderAskedAtS: [number, number][];
  userAgent: string;
}

export function recordingMarks(r: {
  startedAt: Date;
  samples: number;
  clipUrl: string | null;
  clip: [number, number] | null;
  outputLatencyS: number | null;
  userAgent: string;
}): RecordingMarks {
  return {
    startedAt: r.startedAt.toISOString(),
    rate: RECORD_RATE,
    seconds: r.samples / RECORD_RATE,
    capture: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, path: "pcm-recorder worklet, downsampleTo16k" },
    clip: r.clipUrl && r.clip ? { url: r.clipUrl, startS: r.clip[0], endS: r.clip[1], outputLatencyS: r.outputLatencyS } : null,
    orderAskedAtS: ORDER_AT,
    userAgent: r.userAgent,
  };
}
