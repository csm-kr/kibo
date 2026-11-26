// The phone's open-microphone loop, offline. runPhone: openMic.ts's frame() rebuilt around a bare gate (the candidates
// in loudGate-cand.ts have no openMic of their own), fed 40 ms frames of a rebuilt mix on the wall clock, deaf (no
// push) inside the given windows, as useLiveVoice.ts listen() does. runMic: the same with a build's own openMic.ts.
import { FRAME, SR, frameDb, type Mix } from "./mix";

export type Span = [number, number];
export const inside = (s: Span[], t: number) => s.some(([a, b]) => t >= a && t < b);

export interface Gate {
  push(e: number): boolean;
  readonly isOpen: boolean;
  interrupt(): void;
  segments(): Span[];
  readonly under?: boolean;
  /** Candidates only: frames heard while deaf (the clip-window rules use them; the bare gate has no such call). */
  deafFrame?(e: number, wallMs: number): void;
}

export interface Turn {
  /** Wall ms: the end of the frame that opened ("listening" shows then), the close, and the first audio sent. */
  openAt: number;
  closeAt: number | null;
  sentFrom: number;
  closedBy: "hang" | "cap" | "deaf" | "end";
}

const LOOK_BACK_FRAMES = 30;
const QUIET_HINT_MS = 3000;

/** Runs the mix from fromMs to toMs. deaf: wall windows. Returns the turns and when the hold hint fired. */
export function runPhone(m: Mix, g: Gate, fromMs: number, toMs: number, deaf: Span[]): { turns: Turn[]; hintAt: number | null } {
  const turns: Turn[] = [];
  const wall: number[] = []; // wall ms of each pushed frame's start
  let underMs = 0;
  let hintAt: number | null = null;
  for (let t = fromMs; t + 40 <= toMs; t += 40) {
    const a = Math.round((t / 1000) * SR);
    const e = frameDb(m.x, a, a + FRAME);
    if (inside(deaf, t)) {
      g.deafFrame?.(e, t);
      if (g.isOpen) {
        g.interrupt();
        const last = turns[turns.length - 1];
        last.closeAt = t;
        last.closedBy = "deaf";
      }
      continue;
    }
    const was = g.isOpen;
    const open = g.push(e);
    wall.push(t);
    if (open && !was) {
      underMs = 0;
      const segs = g.segments();
      const start = segs[segs.length - 1][0];
      const heard = wall.length;
      const back = Math.min(LOOK_BACK_FRAMES, Math.round((heard * 40 - start) / 40));
      turns.push({ openAt: t + 40, closeAt: null, sentFrom: wall[Math.max(0, heard - back)], closedBy: "end" });
    } else if (was && !open) {
      const last = turns[turns.length - 1];
      last.closeAt = t + 40;
      const segs = g.segments();
      const [s, z] = segs[segs.length - 1];
      last.closedBy = z - s >= 10_000 - 40 ? "cap" : "hang";
    } else if (!open && g.under) {
      underMs += 40;
      if (hintAt === null && underMs >= QUIET_HINT_MS) hintAt = t + 40;
    }
  }
  return { turns, hintAt };
}

/** A build's openMic(): frame(db, deaf, clip) at 676aafa; frame(db, deaf) before it (the clip flag is then ignored). */
export interface Mic {
  frame(db: number, deaf: boolean, clip?: boolean): { kind: "none" | "open" | "close" | "hint"; back?: number };
}

/** The phone's loop with a build's own openMic: levels on a wall clock from `from`, deaf and clip windows. */
export function runMic(m: Mic, levels: (t: number) => number, from: number, to: number, deaf: Span[], clip: Span[]) {
  const turns: Turn[] = [];
  const wall: number[] = [];
  let hintAt: number | null = null;
  for (let t = from; t + 40 <= to; t += 40) {
    const d = inside(deaf, t);
    const step = m.frame(levels(t), d, inside(clip, t));
    if (!d) wall.push(t);
    if (step.kind === "open") turns.push({ openAt: t + 40, closeAt: null, sentFrom: wall[Math.max(0, wall.length - Math.min(step.back ?? 0, LOOK_BACK_FRAMES))], closedBy: "end" });
    else if (step.kind === "close") {
      const last = turns[turns.length - 1];
      last.closeAt = d ? t : t + 40;
      last.closedBy = d ? "deaf" : "hang";
    } else if (step.kind === "hint" && hintAt === null) hintAt = t + 40;
  }
  return { turns, hintAt };
}

/** Deaf windows from a rehearse-open row's states: each "speaking" until the next state, plus the 300 ms mute tail. */
export function deafFromStates(states: string[]): Span[] {
  const out: Span[] = [];
  const st = states.map((s) => {
    const [name, at] = s.split("@");
    return { name, at: Number(at) };
  });
  st.forEach((s, i) => {
    if (s.name === "speaking") out.push([s.at, (st[i + 1]?.at ?? s.at + 5000) + 300]);
  });
  return out;
}

/** The greeting clip: the first "speaking" until the state after it (a row may skip "connecting"). */
export function clipOf(states: string[]): Span {
  const i = states.findIndex((s) => s.startsWith("speaking@"));
  const a = Number(states[i]?.split("@")[1]);
  const b = Number(states[i + 1]?.split("@")[1]);
  if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error("no greeting clip in the states");
  return [a, b];
}
