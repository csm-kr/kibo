import type { SessionStatus } from "@/types/session";
import type { TurnEvent } from "./turns";

// Shared by the instructions (server) and the voice hook (browser). Its own file, so the browser never bundles the
// instructions (docs/SECURITY.md "Gemini Live tokens").

export const GREETING_NOTE = "Greeting from the phone:";

const BEFORE_REVIEW = new Set<SessionStatus>(["idle", "connected", "ordering"]);

/**
 * Which first line (src/lib/i18n/phone.ts): while the kiosk (K2) and the phone (P2) ask eat here or take out, the
 * greeting asks it too (owner 10-18, I-420); "connected" never has a dine option, the first one moves to ordering.
 */
export function greetingKey(status: SessionStatus, dine: boolean): "greetingDine" | "greeting" {
  return dine && status === "connected" ? "greetingDine" : "greeting";
}

/** What a tool call in the greeting's own response gets instead of running: nothing is done. */
export const HELD_RESULT = {
  ok: false,
  code: "CONFLICT",
  message: "That was the phone's greeting, not the user's words; nothing was done. Wait for the user.",
};

/** `turnComplete`: Live answers the turn (it speaks the greeting). False: context only, Live says nothing. */
export interface GreetingTurn {
  turns: { role: "user" | "model"; parts: { text: string }[] }[];
  turnComplete: boolean;
}

/**
 * The AI speaks first when voice opens (owner 10-17): one text turn from the phone with a fixed sentence, which the
 * Live instructions say to speak word for word. Once per voice start, so a reconnect never greets again. Never an
 * utterance: the phone does not count its own turns, and text gets no input transcription back (src/lib/voice/turns.ts).
 * Tool calls in its own response are held, so the greeting can change nothing.
 *
 * The phone may say the greeting itself, at once, from a prepared clip while Live still connects (11-26,
 * src/lib/voice/greetingClip.ts). Live is then told what was said as a model turn that ends no turn: it knows the
 * question it "asked" and says nothing, so the sentence is never heard twice.
 */
export function greeter() {
  let sent = false;
  let open = false;
  /** What the phone's clip said, until Live was told. */
  let clip: string | null = null;
  return {
    /** The phone's clip may play: nothing was decided yet in this voice start, and Live would be asked to greet. */
    canPlay(greeting: string | null, status: SessionStatus | null): greeting is string {
      return !sent && Boolean(greeting) && status !== null && BEFORE_REVIEW.has(status);
    },
    /** The phone played the greeting itself: Live will not be asked to say it. */
    played(greeting: string): void {
      sent = true;
      clip = greeting;
    },
    /**
     * The turn to send when a connection opens, or null: greeted already in this voice start, no greeting (the
     * conversation has begun, or not the phone), or the review or payment is under way.
     */
    onConnected(greeting: string | null, status: SessionStatus | null): GreetingTurn | null {
      if (clip !== null) {
        const said = clip;
        clip = null;
        return { turns: [{ role: "model", parts: [{ text: said }] }], turnComplete: false };
      }
      if (sent || !greeting || !status || !BEFORE_REVIEW.has(status)) return null;
      sent = true;
      open = true;
      return { turns: [{ role: "user", parts: [{ text: `${GREETING_NOTE} ${greeting}` }] }], turnComplete: true };
    },
    /** The person talked first (a hold begun while voice connected): this voice start has no greeting. */
    skip(): void {
      sent = true;
    },
    /** The greeting's response ends with its turn or an interruption, or once the user speaks. */
    onMessage(events: TurnEvent[]): void {
      if (events.some((e) => e.type === "userSpeech" || e.type === "responseEnd")) open = false;
    },
    /** Tool calls now belong to the greeting's response: answer them with HELD_RESULT and run nothing. */
    get holdsTools(): boolean {
      return open;
    },
  };
}
