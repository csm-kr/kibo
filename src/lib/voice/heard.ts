// VOICE_INPUT=open: what the phone tells the server about the utterance behind a spoken confirmCheckout (the `heard`
// field, src/lib/session/service.ts). An utterance is everything sent between two answers, so it is the customer's
// only if every stretch of it was: a finger hold or a typed line, or a gate turn the gate took as theirs
// (openMic.ts `own`). The text is Live's transcript of it, for the server's check that it is a confirmation.

export function heardLog() {
  /** Whether everything sent since the last answered utterance was the customer's; null: nothing sent. */
  let pending: boolean | null = null;
  let pendingText = "";
  let last = { seq: -1, own: false, text: "" };
  return {
    /** A stretch of speech went up, or a typed line (`typed`: Live sends no transcript of it). */
    spoke(own: boolean, typed?: string): void {
      pending = (pending ?? true) && own;
      if (typed) pendingText = `${pendingText} ${typed}`.trim();
    },
    /** A response began; `seq` is the utterance it answers (useLiveVoice's turns.seq). */
    answered(seq: number): void {
      if (seq === last.seq) return;
      last = { seq, own: pending === true, text: pendingText };
      pending = null;
      pendingText = "";
    },
    /** Live's transcript of the utterance `seq`, in pieces as it comes. */
    transcript(seq: number, text: string): void {
      if (seq === last.seq && text.trim()) last.text = `${last.text}${text}`.trim();
    },
    /** What a confirm made for `seq` sends; an utterance not known is not the customer's. */
    of(seq: number): { own: boolean; text: string } {
      return seq === last.seq ? { own: last.own, text: last.text } : { own: false, text: "" };
    },
  };
}
