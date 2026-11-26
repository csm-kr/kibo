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
    expect(micAction("listening", open)).toBe("micHold");
    expect(micStatus("listening", { finger: true })).toBe("micListening");
    expect(micAction("listening", { finger: true })).toBe("micRelease");
  });
});
