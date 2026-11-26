import { describe, expect, it } from "vitest";
import { heardLog } from "./heard";

describe("heardLog", () => {
  it("an utterance is the customer's only if every stretch of it was", () => {
    const h = heardLog();
    h.spoke(true);
    h.answered(1);
    h.transcript(1, "Yes, please pay.");
    expect(h.of(1)).toEqual({ own: true, text: "Yes, please pay." });
    h.spoke(true);
    h.spoke(false);
    h.answered(2);
    expect(h.of(2).own).toBe(false);
  });

  it("a confirm for another seq, or with nothing spoken, is not the customer's", () => {
    const h = heardLog();
    expect(h.of(0)).toEqual({ own: false, text: "" });
    h.answered(3);
    expect(h.of(3).own).toBe(false);
    h.spoke(true);
    h.answered(4);
    expect(h.of(3)).toEqual({ own: false, text: "" });
  });

  it("a response that answers no new utterance keeps what was said for the next one; late transcript chunks join it", () => {
    const h = heardLog();
    h.spoke(true);
    h.answered(1);
    h.transcript(1, "That's all.");
    h.transcript(1, " I'll pay.");
    h.answered(1);
    expect(h.of(1)).toEqual({ own: true, text: "That's all. I'll pay." });
  });

  it("a typed line is the person's own and is its own text (Live sends no transcript of it)", () => {
    const h = heardLog();
    h.spoke(true, "yes please");
    h.answered(1);
    expect(h.of(1)).toEqual({ own: true, text: "yes please" });
  });
});
