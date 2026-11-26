// Who decides when the microphone goes to Live (ADR-014), set per deployment by VOICE_INPUT on the server:
// "hold" (unset, or any other value): the person holds the mic button while they talk (I-431);
// "open": no press, the loudness gate decides (src/lib/voice/openMic.ts), and the order review is confirmed by a tap
// only, because the "new utterance" a spoken yes needs can be a bystander's.

export type VoiceInput = "open" | "hold";

/** Server only: the browser has no VOICE_INPUT and always reads "hold". */
export const voiceInput = (): VoiceInput => (process.env.VOICE_INPUT === "open" ? "open" : "hold");
