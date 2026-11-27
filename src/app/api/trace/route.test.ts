import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetLimits } from "@/lib/limits/ip";
import { getStore } from "@/lib/store";
import { POST as createSession } from "../session/route";
import { jsonRequest, read } from "../testing";
import { POST, TRACE_LINE_MAX, TRACE_PER_MINUTE } from "./route";

// VOICE_TRACE=1 (kibo-59 11-27, test tags only): the phone posts one line per voice event and the server only logs it.

async function demo() {
  const { body } = await read(await createSession(jsonRequest("/api/session", { kioskId: "malo", demo: true })));
  return body as { sessionId: string; deviceToken: string; kioskToken: string };
}
const trace = (s: { sessionId: string }, token: string, body: object) =>
  POST(jsonRequest("/api/trace", { sessionId: s.sessionId, ...body }, { authorization: `Bearer ${token}` }));

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  resetLimits();
  log = vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  delete process.env.VOICE_TRACE;
  log.mockRestore();
});
const lines = () => log.mock.calls.map((c: unknown[]) => c.join(" ")).filter((l: string) => l.startsWith("voice trace:"));

describe("POST /api/trace", () => {
  it("is not there unless VOICE_TRACE=1", async () => {
    const s = await demo();
    for (const v of [undefined, "0", "true"]) {
      if (v === undefined) delete process.env.VOICE_TRACE;
      else process.env.VOICE_TRACE = v;
      expect((await read(await trace(s, s.deviceToken, { event: "user", text: "네" }))).status).toBe(404);
    }
    expect(lines()).toEqual([]);
  });

  it("logs one line: 6 characters of the session, the event and its text on one line, capped", async () => {
    process.env.VOICE_TRACE = "1";
    const s = await demo();
    expect((await read(await trace(s, s.deviceToken, { event: "user", text: "我要一个\n汉堡" }))).status).toBe(200);
    expect((await read(await trace(s, s.deviceToken, { event: "kibo", text: "가".repeat(1000) }))).status).toBe(200);
    const [a, b] = lines();
    expect(a).toBe(`voice trace: s=${s.sessionId.slice(0, 6)} user 我要一个 汉堡`);
    expect(a).not.toContain(s.sessionId);
    expect(b.length).toBeLessThanOrEqual(TRACE_LINE_MAX);
    expect(b).toMatch(/…$/);
  });

  it("only from the session's phone: the kiosk's token (403) or none (401) is refused, and nothing is logged", async () => {
    process.env.VOICE_TRACE = "1";
    const s = await demo();
    expect((await read(await trace(s, s.kioskToken, { event: "user", text: "x" }))).status).toBe(403);
    expect((await read(await POST(jsonRequest("/api/trace", { sessionId: s.sessionId, event: "user", text: "x" })))).status).toBe(401);
    expect(lines()).toEqual([]);
  });

  it("an unknown event or extra field is refused", async () => {
    process.env.VOICE_TRACE = "1";
    const s = await demo();
    expect((await read(await trace(s, s.deviceToken, { event: "anything", text: "x" }))).status).toBe(400);
    expect((await read(await trace(s, s.deviceToken, { event: "user", text: "x", token: "y" }))).status).toBe(400);
    expect(lines()).toEqual([]);
  });

  it("checks the phone in the store once, not for every line (kibo-fd: a transaction per line can hold a command)", async () => {
    process.env.VOICE_TRACE = "1";
    const s = await demo();
    const transact = vi.spyOn(getStore(), "transact");
    try {
      for (let i = 0; i < 5; i++) expect((await read(await trace(s, s.deviceToken, { event: "press" }))).status).toBe(200);
      expect(transact).toHaveBeenCalledTimes(1);
      // Another token for the same session is still checked, and refused.
      expect((await read(await trace(s, s.kioskToken, { event: "press" }))).status).toBe(403);
      expect(transact).toHaveBeenCalledTimes(2);
    } finally {
      transact.mockRestore();
    }
  });

  it("is rate-limited per address", async () => {
    process.env.VOICE_TRACE = "1";
    const s = await demo();
    for (let i = 0; i < TRACE_PER_MINUTE; i++) await trace(s, s.deviceToken, { event: "press" });
    expect((await read(await trace(s, s.deviceToken, { event: "press" }))).status).toBe(429);
    expect(lines()).toHaveLength(TRACE_PER_MINUTE);
  });
});
