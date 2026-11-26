import { describe, expect, it } from "vitest";
import { micAction, micStatus } from "./Dock";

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
});
