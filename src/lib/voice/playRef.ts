import { frameDb } from "./loudGate";

// VOICE_INPUT=open barge-in (I-474): the phone knows exactly what KIBO plays, so a microphone frame can be judged
// against it. useLiveVoice adds every buffer it schedules (Live's audio and the greeting clip) at its AudioContext start
// time; for a microphone frame ending at context time t, `at(t)` is the loudest KIBO's voice was over the playback
// times the frame could be hearing. The speaker path (output latency, the room, input latency) delays the echo by an
// amount the page cannot know exactly, so the window reaches ECHO_LAG_MAX_MS back and ECHO_LAG_EARLY_MS ahead
// (a clock that runs early) rather than assuming an alignment. Pure: no browser needed.

/** The envelope's resolution. */
const STEP_MS = 10;
/** How far behind a microphone frame the echo of what played can arrive (output and input latency, the room). */
export const ECHO_LAG_MAX_MS = 250;
/** How far ahead of the frame the window reaches, in case the frame's time stamp is late. */
export const ECHO_LAG_EARLY_MS = 50;
/** The microphone frame's own length (openMic.ts). */
const FRAME_MS = 40;

type Chunk = { at: number; end: number; env: Float32Array };

export function playRef() {
  let chunks: Chunk[] = [];

  return {
    /** A buffer scheduled to start at context time `at` (seconds). */
    add(at: number, samples: Float32Array, rate: number) {
      const step = Math.max(1, Math.round((rate * STEP_MS) / 1000));
      const env = new Float32Array(Math.ceil(samples.length / step));
      for (let i = 0; i < env.length; i++) env[i] = frameDb(samples.subarray(i * step, (i + 1) * step));
      chunks.push({ at, end: at + samples.length / rate, env });
    },
    /** Playback stopped: nothing scheduled plays any more. */
    clear() {
      chunks = [];
    },
    /** The loudest KIBO's voice was over the playback times a microphone frame ending at `t` could hear; null when
     *  nothing scheduled overlaps them. */
    at(t: number): number | null {
      const from = t - (FRAME_MS + ECHO_LAG_MAX_MS) / 1000;
      const to = t + ECHO_LAG_EARLY_MS / 1000;
      chunks = chunks.filter((c) => c.end > from - 1);
      let best: number | null = null;
      for (const c of chunks) {
        if (c.end <= from || c.at >= to) continue;
        const i0 = Math.max(0, Math.floor(((from - c.at) * 1000) / STEP_MS));
        const i1 = Math.min(c.env.length, Math.ceil(((to - c.at) * 1000) / STEP_MS));
        for (let i = i0; i < i1; i++) if (best === null || c.env[i] > best) best = c.env[i];
      }
      return best;
    },
  };
}
