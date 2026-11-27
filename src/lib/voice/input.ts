// Who decides when the microphone goes to Live (ADR-014), set per deployment by VOICE_INPUT on the server:
// "hold" (unset, or any other value): the person holds the mic button while they talk (I-431);
// "open": no press, the loudness gate decides (src/lib/voice/openMic.ts), and the order review is confirmed by a tap
// only, because the "new utterance" a spoken yes needs can be a bystander's.

export type VoiceInput = "open" | "hold";

/** Server only: the browser has no VOICE_INPUT and always reads "hold". */
export const voiceInput = (): VoiceInput => (process.env.VOICE_INPUT === "open" ? "open" : "hold");

/** Server only, open microphone: whether the customer's voice can cut KIBO's reply off (I-474). On unless
 *  VOICE_BARGE_IN=off, the switch for a phone whose speaker makes KIBO cut itself off; read per request, no rebuild. */
export const bargeIn = (): boolean => process.env.VOICE_BARGE_IN !== "off";

/** Server only, open microphone: VOICE_CONFIRM=hold (kibo-59 11-27, off by default) lets only a yes said during a
 *  press (or typed) confirm at the review; a yes nobody pressed for is refused, at any level, in any noise. */
export const confirmHold = (): boolean => voiceInput() === "open" && process.env.VOICE_CONFIRM === "hold";

/** Server only, rehearsal only (I-517): VOICE_GATE_LOG=1 makes the phone keep each gate turn's levels and verdict in
 *  `window.__kiboGate` for scripts/rehearse-open.ts. Off by default; levels only, never audio. */
export const gateLog = (): boolean => process.env.VOICE_GATE_LOG === "1";

/** VOICE_TRACE=1 (kibo-59 11-27): test tags only, never production. The phone posts one line per voice event to
 *  /api/trace, which logs it; the lines hold the customer's words (docs/SECURITY.md). */
export const voiceTrace = (): boolean => process.env.VOICE_TRACE === "1";
