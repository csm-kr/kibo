import { describe, expect, it } from "vitest";
import { confirmMicWords, micAction, micStatus } from "./Dock";

describe("mic words", () => {
  it("hold (the default) is as before: listening means the finger is down", () => {
    expect(micStatus("ready")).toBeUndefined();
    expect(micStatus("listening")).toBe("micListening");
    expect(micAction("ready")).toBe("micHold");
    expect(micAction("listening")).toBe("micRelease");
  });

  it("open: ready is already listening, a turn the gate opened shows it heard, and the button still offers the hold", () => {
    const open = { finger: false };
    expect(micStatus("ready", open)).toBe("micListening");
    expect(micStatus("listening", open)).toBe("micHeard");
    expect(micStatus("thinking", open)).toBe("micThinking");
    expect(micStatus("listening", { finger: true })).toBe("micListening");
    expect(micAction("listening", { finger: true })).toBe("micRelease");
  });

  it("open: the words under the mic never ask for a hold the person does not need (owner 11-27, I-481)", () => {
    const open = { finger: false };
    for (const s of ["ready", "listening", "thinking", "speaking"] as const) expect(micAction(s, open)).toBe("micJustTalk");
    // Not listening yet: nothing to say to it.
    expect(micAction("connecting", open)).toBe("micWait");
    expect(micAction("reconnecting", open)).toBe("micWait");
    expect(micAction("starting", open)).toBe("micWait");
    expect(micAction("off", open)).toBe("micTap");
    // A press still wins, and the words follow the finger.
    expect(micAction("listening", { finger: true })).toBe("micRelease");
    // Hold to talk is unchanged.
    for (const s of ["ready", "thinking", "speaking", "connecting", "reconnecting"] as const) expect(micAction(s)).toBe("micHold");
  });

  it("open: the words say what the mic can do right now: cut KIBO off, wait for it, or just talk (I-485, I-492)", () => {
    // KIBO speaks and a sentence can cut it off (barge-in): the words say so, and that short answers come after.
    expect(micAction("speaking", { finger: false, hearing: "cut" })).toBe("micCutIn");
    // KIBO speaks and the phone is deaf (barge-in off, turned off, or the order review's reply): talk when it finishes.
    expect(micAction("speaking", { finger: false, hearing: "deaf" })).toBe("micAfterKibo");
    // A reply still under way across a tool call, deaf: one moment, not an invitation (the pause is not "ready").
    expect(micAction("thinking", { finger: false, hearing: "deaf" })).toBe("micWait");
    // Waiting for an answer while the gate hears (after a turn, or a tool pause with barge-in on): just talk.
    expect(micAction("thinking", { finger: false, hearing: "hears" })).toBe("micJustTalk");
    expect(micAction("ready", { finger: false, hearing: "hears" })).toBe("micJustTalk");
    // A press still wins.
    expect(micAction("listening", { finger: true, hearing: "cut" })).toBe("micRelease");
    // Hold to talk is unchanged.
    expect(micAction("speaking")).toBe("micHold");
  });

  it("the review's mic (P4): no \"say yes\" while KIBO speaks or a reply is coming; one line where just talking works (QA Q3, Q7)", () => {
    const open = { finger: false, hearing: "hears" as const };
    expect(confirmMicWords("ready", open)).toEqual(["sayYesNow"]);
    expect(confirmMicWords("listening", open)).toEqual(["sayYesNow"]);
    expect(confirmMicWords("speaking", { finger: false, hearing: "deaf" })).toEqual(["micAfterKibo"]);
    expect(confirmMicWords("thinking", { finger: false, hearing: "deaf" })).toEqual(["micWait"]);
    expect(confirmMicWords("listening", { finger: true, hearing: "hears" })).toEqual(["micRelease"]);
    // A spoken yes refused as not the customer's (kibo-59 11-27): where "say yes" stood, hold and say it; a press as usual.
    const again = { finger: false, hearing: "hears" as const, holdToConfirm: true };
    expect(confirmMicWords("ready", again)).toEqual(["holdSayYes"]);
    expect(confirmMicWords("listening", again)).toEqual(["holdSayYes"]);
    expect(confirmMicWords("listening", { ...again, finger: true })).toEqual(["micRelease"]);
    expect(confirmMicWords("speaking", { ...again, hearing: "deaf" })).toEqual(["micAfterKibo"]);
    // Hold to talk: the hold, and that a spoken yes works, while nothing is under way.
    expect(confirmMicWords("ready")).toEqual(["micHold", "sayYes"]);
    expect(confirmMicWords("speaking")).toEqual(["micHold"]);
    expect(confirmMicWords("thinking")).toEqual(["micHold"]);
    expect(confirmMicWords("listening")).toEqual(["micRelease"]);
  });
});
