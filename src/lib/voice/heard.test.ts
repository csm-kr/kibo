import { describe, expect, it } from "vitest";
import { heardLog } from "./heard";

describe("heardLog", () => {
  it("an utterance is the customer's only if every stretch of it was", () => {
    const h = heardLog();
    h.spoke(true);
    h.answered(1);
    h.transcript(1, "Yes, please pay.");
    expect(h.of(1)).toMatchObject({ own: true, text: "Yes, please pay." });
    h.spoke(true);
    h.spoke(false);
    h.answered(2);
    expect(h.of(2).own).toBe(false);
  });

  it("a confirm for another seq, or with nothing spoken, is not the customer's", () => {
    const h = heardLog();
    expect(h.of(0)).toMatchObject({ own: false, text: "" });
    h.answered(3);
    expect(h.of(3).own).toBe(false);
    h.spoke(true);
    h.answered(4);
    expect(h.of(3)).toMatchObject({ own: false, text: "" });
  });

  it("a response that answers no new utterance keeps what was said for the next one; late transcript chunks join it", () => {
    const h = heardLog();
    h.spoke(true);
    h.answered(1);
    h.transcript(1, "That's all.");
    h.transcript(1, " I'll pay.");
    h.answered(1);
    expect(h.of(1)).toMatchObject({ own: true, text: "That's all. I'll pay." });
  });

  it("a typed line is the person's own and is its own text (Live sends no transcript of it)", () => {
    const h = heardLog();
    h.spoke(true, "yes please");
    h.answered(1);
    expect(h.of(1)).toMatchObject({ own: true, text: "yes please" });
  });

  it("a stretch the gate let in before its anchor last changed is not the customer's (I-471)", () => {
    const h = heardLog();
    // A neighbour's "yes" let in at the anchor they set (epoch 0); then the customer, louder, lifted it (epoch 1).
    h.spoke(null, undefined, 0);
    h.ended(0, true);
    h.answered(1);
    expect(h.of(1, 0).own).toBe(true);
    expect(h.of(1, 1).own).toBe(false);
    // The stretch that lifted it ended in the new epoch: the customer's.
    h.spoke(null, undefined, 0);
    h.ended(1, true);
    h.answered(2);
    expect(h.of(2, 1).own).toBe(true);
    // A finger or a typed line is the customer's whatever the epoch.
    h.spoke(true);
    h.answered(3);
    expect(h.of(3, 5).own).toBe(true);
  });

  it("ended() only dates a gate turn still open: one that closed keeps the epoch it ended in", () => {
    const h = heardLog();
    // A neighbour's turn ends in epoch 0; then a hold re-anchors (epoch 1); a later ended() must not move it.
    h.spoke(null, undefined, 0);
    h.ended(0, true);
    h.spoke(true);
    h.ended(1, true);
    h.answered(1);
    expect(h.of(1, 1).own).toBe(false);
  });

  it("a gate turn is the customer's only by its verdict at the close (I-517); one still open when the reply began is not", () => {
    const h = heardLog();
    h.spoke(null, undefined, 0);
    h.ended(0, false);
    h.answered(1);
    expect(h.of(1, 0).own).toBe(false);
    h.spoke(null, undefined, 0);
    h.ended(0, true);
    h.answered(2);
    expect(h.of(2, 0).own).toBe(true);
    // The reply began with the turn still open: ended() without a verdict.
    h.spoke(null, undefined, 0);
    h.ended(0);
    h.answered(3);
    expect(h.of(3, 0).own).toBe(false);
    // Never closed at all.
    h.spoke(null, undefined, 0);
    h.answered(4);
    expect(h.of(4, 0).own).toBe(false);
  });

  it("with the level rule off a gate turn carries its open-time own (540a1f1): ended() without a verdict keeps it", () => {
    const h = heardLog();
    // A turn the reply cut short, still open, was own when it opened.
    h.spoke(true, undefined, 0);
    h.ended(0);
    h.answered(1);
    expect(h.of(1, 0).own).toBe(true);
    // Never closed at all.
    h.spoke(true, undefined, 0);
    h.answered(2);
    expect(h.of(2, 0).own).toBe(true);
    h.spoke(false, undefined, 0);
    h.ended(0);
    h.answered(3);
    expect(h.of(3, 0).own).toBe(false);
  });

  it("a press makes the utterance the customer's: gate stretches before it are dropped, whatever they were (the finger is the consent)", () => {
    const h = heardLog();
    // A neighbour's babble opened the gate (not own) in epoch 0, then the customer held and said yes; the hold re-anchors.
    h.spoke(false, undefined, 0);
    h.ended(0, false);
    h.pressed();
    h.answered(1);
    h.transcript(1, "네, 결제해 주세요.");
    expect(h.of(1, 1)).toMatchObject({ own: true, text: "네, 결제해 주세요." });
    // One still open when the finger came down.
    h.spoke(null, undefined, 1);
    h.pressed();
    h.answered(2);
    expect(h.of(2, 2).own).toBe(true);
  });

  it("held: the utterance was said during a press or typed (VOICE_CONFIRM=hold: the customer's finger); a gate turn is not", () => {
    const h = heardLog();
    h.spoke(true, undefined, 0);
    h.ended(0, true);
    h.answered(1);
    expect(h.of(1, 0)).toMatchObject({ own: true, held: false });
    h.spoke(true, "yes");
    h.answered(2);
    expect(h.of(2).held).toBe(true);
    h.spoke(false, undefined, 0);
    h.pressed();
    h.answered(3);
    expect(h.of(3, 1)).toMatchObject({ own: true, held: true });
    // The next utterance starts unheld.
    h.spoke(true, undefined, 1);
    h.answered(4);
    expect(h.of(4, 1).held).toBe(false);
    expect(h.of(9)).toEqual({ own: false, text: "", held: false });
  });
});
