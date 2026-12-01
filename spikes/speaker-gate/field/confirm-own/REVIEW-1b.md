Review of fdc6b72, 4eae877, facd908 (feat/field-open at 45ccec0), kibo-fd, 2026-11-27. Lines are 45ccec0's.
Sequences A to C were run against the committed openMic.ts, hold.ts and heard.ts (scratch seq.mts, driven as the hook does).
The rest are by reading.

1. A finger tap during an open gate turn counts as a hold that sent (4eae877). Run: sequence B.
   - Where: useLiveVoice.ts:457 (the gate's open calls hold.press), :537 (the finger's press calls hold.press again,
     a no-op: hold.ts:20 `if (held) return`), :552 (heldSent = end && !short), :1066 (said.pressed), :1080 (mic.release(heldSent)).
   - Why: "short" is timed from the hold's start, which is the gate's open, not the finger's press. A 120 ms tap 1 s into a neighbour's gate turn gives short=false, so heldSent=true and the gate is shut for 5 s (openMic.ts:405).
   - Sequence: review open. A neighbour's "네, 결제해 주세요" opens the gate (own=true, anchored). The customer taps the mic 1 s in, by reflex or to stop something, then says "아니요, 잠깐만요". Result: heard.of gives own=true. The customer's "아니요" is not heard (shut). The utterance Live answers is the neighbour's yes.
   - heard.ts:41-43 pressed() also clears the utterance's epochs. So a stretch the epoch check would have refused (let in before a louder talker lifted the anchor, I-471) becomes own after any press, even a tap.
   - The commit's own words: "a tap leaves it hearing". It does not, inside a gate turn.

2. A tap after a held yes ends the shut (4eae877). Run: sequence A.
   - Where: openMic.ts:405, `shut = sent ? ... : 0`, sets 0 on any release that did not send. hook :1080.
   - Sequence: held "네" released (shut 5 s), then a 120 ms tap 1 s later, before the reply. Result: shut 0, and the neighbour's talk opens a gate turn 40 ms after the tap (own=true). It joins the held utterance.
   - Without the tap (A0) the neighbour is ignored.

3. A hold with no speech leaves the phone deaf for 5 s (4eae877). Run: sequence C.
   - Where: hold.ts end = sent, which is true once any frame went up (room noise counts); a hold of 400 ms or more is not short. So openMic.ts:405 shuts for 125 frames.
   - Sequence: the customer presses, hesitates 0.6 s, releases without a word, then says "네" 2 s later. The gate does not hear it.
   - If Live does not answer an empty turn, openMic.ts:347 drops the customer's sentences for 5 s. The pill shows "thinking" for those 5 s (awaitAnswer), so it is not hidden, but the customer cannot just talk.

4. The shut can outlast the pill (4eae877; reading).
   - Where: useLiveVoice.ts:570 `if (r.sources.size > 0) return;` returns before awaitAnswer (:574) when the finger comes up while KIBO's voice plays. shut was set at :1080 anyway, if any frame went up during the hold (frames go up only while KIBO is not playing, so the hold began in a pause).
   - openMic.ts:347 counts shut only on frames that are not deaf. So it runs out 5 s after KIBO stops playing.
   - Sequence: hold in a pause of KIBO's reply, KIBO resumes, the finger comes up while it plays. KIBO stops. If that reply's end and Live's answer to the held turn fall inside one responding period, turns.ts never goes false to true, so mic.answered() (:672) is not called. The pill goes to "ready" (no answer timer), while the gate stays shut for up to 5 s.
   - Needs a check on Live: whether Live answers the held turn inside the same responding period.

5. A stretch the press "drops" still reaches Live (4eae877; reading).
   - Where: heard.ts:41-43 pressed() drops the verdicts of earlier gate stretches, not their audio. A finger press during an open gate turn continues the same Live activity (point 1: one hold), so Live's transcript of the utterance holds the neighbour's words from before the press.
   - Sequence: neighbour "네, 결제해 주세요" opens the gate; the customer presses and says "네". One activity, one transcript, own=true.
   - The commit names the case of a neighbour's yes during the hold. This one is before the press.

6. After 5 s the shut opens with no reply yet (4eae877; reading).
   - Where: openMic.ts:347 and SHUT_AFTER_HOLD_MS. Anything after 5 s joins the held utterance as an anchored gate turn (own=true).
   - It matters only if Live's first reply message comes more than 5 s after the release. I have no measure of how often that happens.

7. Minor (reading). During the shut the hook still fills its look-back buffer (useLiveVoice.ts:419: `!finger && !deaf`), but the gate does not count those frames. A gate turn opening as the shut ends can therefore reach back up to the 200 ms pre-roll into the shut window's audio.

8. The notice is cleared by the neighbour (facd908; reading).
   - Where: AssistantPanel.tsx:271 clears confirmAgain on any change to "listening". In open mode a gate opening sets "listening" (useLiveVoice.ts:465), whoever opened it.
   - Sequence: CONFIRM_AGAIN, the notice and "누른 채 '네'" show. A neighbour's talk opens the gate, so the notice is cleared and the dock goes back to "\"네\"라고 말씀하세요" (Dock.tsx: holdToConfirm false gives sayYesNow). The customer is told to just say yes, the way that was refused.
   - It can also stick. If onConfirmAgain fires while the state is already "listening" (the customer pressed again before the refusal came back), the clear at :271 needs a change to "listening", so the notice survives that whole turn. With voice turned off at the review it never clears (only the note shows; the dock words need ready or listening).

9. Wider than its name (facd908; reading).
   - Where: service.ts openMicGuard returns false when the words check fails on the customer's own words, which is also CONFIRM_AGAIN.
   - So "hold the button and say yes" also follows a misheard customer yes ("내일"). That is a sound remedy, but the commit and I-520 call it "refused as not the customer's".

10. More draws at the guard (facd908; reading).
    - Where: instructions.ts:353, "Each time the user says yes after that refusal, call confirmCheckout again … Never stop calling it for a yes."
    - With OWN_RULE off, an anchored neighbour's turn is own, so each later yes from anyone gets a words check. The old line ("Do not call confirmCheckout again until they answer") stopped after one refusal.
    - It is not a new hole, since the first neighbour yes already passes when own. But the instruction raises the number of tries per review.
