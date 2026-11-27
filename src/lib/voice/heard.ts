// VOICE_INPUT=open: what the phone tells the server about the utterance behind a spoken confirmCheckout (the `heard`
// field, src/lib/session/service.ts). An utterance is everything sent between two answers, so it is the customer's
// only if every stretch of it was: a finger hold or a typed line, or a gate turn judged theirs when it closed
// (openMic.ts `own`; with OWN_RULE on, enough of its speech at the customer's level, I-517, and one still open when the
// reply began is not)
// that ended in the gate's current epoch: a turn let in before the anchor last changed hands (a louder
// customer lifted it, or a hold re-anchored it) was let in at someone else's level (I-471). The text is Live's
// transcript of it, for the server's check that it is a confirmation.

export function heardLog() {
  /** Each stretch sent since the last answered utterance: the customer's or not; null, a gate turn not yet judged. */
  let pending: (boolean | null)[] = [];
  let pendingText = "";
  /** The gate epochs the pending stretches ended in (a finger or a typed line has none). */
  let epochs: number[] = [];
  /** The latest gate turn has not ended yet. */
  let gateOpen = false;
  /** VOICE_CONFIRM=hold, `held`: a real finger hold (openMic.ts release) or a typed line went up, and no gate stretch
   *  did earlier in the utterance (REVIEW-1b: one Live activity cannot be split, so a press after the neighbour's
   *  words would carry them). */
  let fingerHeld = false;
  let gateSeen = false;
  let last = { seq: -1, own: false, text: "", epochs: [] as number[], held: false };
  return {
    /** A stretch of speech went up, or a typed line (`typed`: Live sends no transcript of it). `epoch`: a gate turn,
     *  opened in that epoch, whose `own` is null until ended() judges it. */
    spoke(own: boolean | null, typed?: string, epoch?: number): void {
      pending.push(own);
      if (typed) {
        pendingText = `${pendingText} ${typed}`.trim();
        if (!gateSeen) fingerHeld = true;
      }
      gateOpen = epoch !== undefined;
      if (gateOpen) {
        epochs.push(epoch!);
        gateSeen = true;
      }
    },
    /** The latest gate turn ended, in this epoch, with the gate's verdict; none (cut off still open): the verdict it
     *  opened with (OWN_RULE off, 540a1f1), or not the customer's if it had none; nothing if it already had ended. */
    ended(epoch: number, own?: boolean): void {
      if (gateOpen) {
        epochs[epochs.length - 1] = epoch;
        pending[pending.length - 1] = own ?? pending[pending.length - 1] ?? false;
      }
      gateOpen = false;
    },
    /** The finger went down: its stretch is the customer's. Gate stretches before it keep their verdicts and epochs
     *  (REVIEW-1b 1, 5: their audio is in the same utterance). The limit: a neighbour's yes heard during the hold goes
     *  up as the customer's; the finger is the consent, and the words check reads what was said. */
    pressed(): void {
      pending.push(true);
      gateOpen = false;
    },
    /** The finger came up; `real`: a real hold (openMic.ts release), which makes the utterance held if no gate
     *  stretch went up before it. */
    released(real: boolean): void {
      if (real && !gateSeen) fingerHeld = true;
    },
    /** A response began; `seq` is the utterance it answers (useLiveVoice's turns.seq). */
    answered(seq: number): void {
      if (seq === last.seq) return;
      last = { seq, own: pending.length > 0 && pending.every((x) => x === true), text: pendingText, epochs, held: fingerHeld };
      pending = [];
      fingerHeld = false;
      gateSeen = false;
      pendingText = "";
      epochs = [];
    },
    /** Live's transcript of the utterance `seq`, in pieces as it comes. */
    transcript(seq: number, text: string): void {
      if (seq === last.seq && text.trim()) last.text = `${last.text}${text}`.trim();
    },
    /** What a confirm made for `seq` sends, with the gate's epoch now; an utterance not known is not the customer's. */
    of(seq: number, epoch?: number): { own: boolean; text: string; held: boolean } {
      if (seq !== last.seq) return { own: false, text: "", held: false };
      return { own: last.own && (epoch === undefined || last.epochs.every((e) => e === epoch)), text: last.text, held: last.held };
    },
  };
}
