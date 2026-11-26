import { ApiError, Behavior, EndSensitivity, Modality, type GoogleGenAI } from "@google/genai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getKiosk } from "@/lib/adapters/catalog";
import { CommandError } from "@/lib/commands/errors";
import { resetLimits } from "@/lib/limits/ip";
import { MemoryUsageStore, type UsageStore } from "@/lib/limits/usage";
import { claimSession, createSession, runCommand } from "@/lib/session/service";
import { MemoryStore } from "@/lib/store/memory";
import { geminiTokenIssuer, issueLiveToken, liveConfig, liveConnectConfig, liveTokenRequest, type LiveTokenIssuer } from "./live";

/** 2026-10-13 12:00 KST */
const T0 = Date.UTC(2026, 9, 13, 3, 0);
const HERO_LINE = { itemId: "cheese_burger", variant: "set", selections: { drink: ["zero_cola"] } };

let store: MemoryStore;
let usage: UsageStore;
let now: number;
let issued: Parameters<LiveTokenIssuer["create"]>[0][];
let issuer: LiveTokenIssuer;

beforeEach(() => {
  resetLimits();
  store = new MemoryStore();
  usage = new MemoryUsageStore();
  now = T0;
  issued = [];
  issuer = {
    async create(input) {
      issued.push(input);
      return { name: `auth_tokens/t${issued.length}` };
    },
  };
});
afterEach(() => vi.restoreAllMocks());

const deps = () => ({ store, usage, issuer, now: () => now });

async function demo() {
  const r = await createSession(store, { kioskId: "malo", demo: true }, T0);
  return { sessionId: r.sessionId, deviceToken: r.deviceToken!, kioskToken: r.kioskToken };
}

async function claimed() {
  const r = await createSession(store, { kioskId: "malo" }, T0);
  const { deviceToken } = await claimSession(store, { sessionId: r.sessionId, claimToken: r.claimToken }, T0);
  return { sessionId: r.sessionId, deviceToken, kioskToken: r.kioskToken };
}

const issue = (s: { sessionId: string }, bearer: string | null) =>
  issueLiveToken(deps(), { sessionId: s.sessionId, bearer, locale: "en", ip: "192.0.2.1" });

async function errorOf(p: Promise<unknown>): Promise<CommandError> {
  const e = await p.catch((x) => x);
  if (!(e instanceof CommandError)) throw new Error("expected a CommandError");
  return e;
}

let cid = 0;
function kiosk(s: { sessionId: string; kioskToken: string }, type: string, args: object = {}, extra: object = {}) {
  const body = { sessionId: s.sessionId, commandId: `k${++cid}`, type, args, source: "touch", ...extra };
  return runCommand(store, { body, bearer: s.kioskToken }, now);
}

describe("issueLiveToken", () => {
  // Owner 10-18: 3 min ran out mid-order on /demo, so a demo start gets a real phone's 10 min.
  it("demo: a one-use token for 10 min of voice; new sessions only in the next 60 s", async () => {
    const s = await demo();
    const out = await issue(s, s.deviceToken);
    expect(out).toEqual({ token: "auth_tokens/t1", model: "gemini-3.8-live", expiresAt: T0 + 600_000, voiceSeconds: 600 });
    expect(issued[0].expireTime).toBe(new Date(T0 + 600_000).toISOString());
    expect(issued[0].newSessionExpireTime).toBe(new Date(T0 + 60_000).toISOString());
  });

  it("a normal session gets 10 min", async () => {
    const s = await claimed();
    const out = await issue(s, s.deviceToken);
    expect(out.voiceSeconds).toBe(600);
    expect(out.expiresAt).toBe(T0 + 600_000);
    expect(issued[0].expireTime).toBe(new Date(T0 + 600_000).toISOString());
  });

  it("pins the model, the instructions with the menu and the current cart, and the 11 tools", async () => {
    const s = await demo();
    await kiosk(s, "addToCart", HERO_LINE);
    await issue(s, s.deviceToken);
    const { model, system, tools } = issued[0];
    expect(model).toBe("gemini-3.8-live");
    expect(system).toContain("<menu_data>");
    expect(system).toContain("Cart lines, already applied; do not add these again:");
    expect(system).toContain("cheese_burger");
    const [{ functionDeclarations }] = tools as { functionDeclarations: { name: string }[] }[];
    expect(functionDeclarations.map((d) => d.name).sort()).toEqual(
      [
        "addToCart",
        "callStaff",
        "confirmCheckout",
        "offerChoices",
        "removeFromCart",
        "requestCheckout",
        "setDineOption",
        "setKioskLanguage",
        "showMenu",
        "undoLastChange",
        "updateCart",
      ].sort(),
    );
  });

  it("the model id comes from GEMINI_LIVE_MODEL", async () => {
    vi.stubEnv("GEMINI_LIVE_MODEL", "gemini-3.1-flash-live-preview");
    try {
      const s = await demo();
      expect((await issue(s, s.deviceToken)).model).toBe("gemini-3.1-flash-live-preview");
      expect(issued[0].model).toBe("gemini-3.1-flash-live-preview");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("VOICE_INPUT=open pins the flow-of-meaning lines and the tap-only review; unset pins neither", async () => {
    try {
      vi.stubEnv("VOICE_INPUT", "open");
      const s = await demo();
      await issue(s, s.deviceToken);
      expect(issued[0].system).toContain("Follow THIS customer's flow of meaning");
      expect(issued[0].system).toContain("Never call confirmCheckout: only the tap confirms.");
      vi.stubEnv("VOICE_INPUT", "");
      await issue(s, s.deviceToken);
      expect(issued[1].system).not.toContain("flow of meaning");
      expect(issued[1].system).toContain("always say they can say yes");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("UNAUTHORIZED without a token, FORBIDDEN with the kiosk token; nothing issued", async () => {
    const s = await demo();
    expect((await errorOf(issue(s, null))).code).toBe("UNAUTHORIZED");
    expect((await errorOf(issue(s, s.kioskToken))).code).toBe("FORBIDDEN");
    expect(issued).toEqual([]);
  });

  it("NOT_FOUND for an unknown session", async () => {
    expect((await errorOf(issue({ sessionId: "x".repeat(22) }, "t"))).code).toBe("NOT_FOUND");
  });

  it("CONFLICT once the session is paying", async () => {
    const s = await demo();
    await kiosk(s, "setDineOption", { option: "eat_in" });
    const added = await kiosk(s, "addToCart", HERO_LINE);
    await kiosk(s, "requestCheckout");
    await kiosk(s, "confirmCheckout", {}, { cartVersion: added.cartVersion });
    expect((await errorOf(issue(s, s.deviceToken))).code).toBe("CONFLICT");
    expect(issued).toEqual([]);
  });

  it("GONE after the session expired", async () => {
    const s = await demo();
    now = T0 + 11 * 60_000;
    expect((await errorOf(issue(s, s.deviceToken))).code).toBe("GONE");
    expect(issued).toEqual([]);
  });

  // I-410: a demo session had 2 tokens, so a third mic tap (or a tap again while connecting) said "Voice is busy".
  it("RATE_LIMITED: the 7th token of a demo or a normal session, saying this order's voice is used up", async () => {
    const d = await demo();
    for (let i = 0; i < 6; i++) await issue(d, d.deviceToken);
    const e = await errorOf(issue(d, d.deviceToken));
    expect(e.code).toBe("RATE_LIMITED");
    expect(e.message).toBe("Voice time for this order is up. Please type instead.");
    expect(e.detail).toEqual({ limit: "session" });

    const n = await claimed();
    for (let i = 0; i < 6; i++) await issue(n, n.deviceToken);
    expect((await errorOf(issue(n, n.deviceToken))).detail).toEqual({ limit: "session" });
    expect(issued).toHaveLength(12);
  });

  it("a judge's own phone on a pairable demo session keeps the demo limits: 10 min, 6 tokens", async () => {
    const r = await createSession(store, { kioskId: "malo", demo: true, pairPhone: true }, T0);
    const { deviceToken } = await claimSession(store, { sessionId: r.sessionId, claimToken: r.claimToken }, T0);
    const s = { sessionId: r.sessionId };
    expect((await issue(s, deviceToken)).voiceSeconds).toBe(600);
    for (let i = 0; i < 5; i++) await issue(s, deviceToken);
    expect((await errorOf(issue(s, deviceToken))).code).toBe("RATE_LIMITED");
  });

  it("I-150: a token the issuer failed to create gives back the session, address and daily counts", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (let i = 0; i < 199; i++) await usage.bump("2026-10-13", "voiceSessions", 200);
    const s = await demo();
    issuer.create = async () => {
      throw new CommandError("UPSTREAM", "Voice is not available right now. Please type instead.");
    };
    expect((await errorOf(issue(s, s.deviceToken))).code).toBe("UPSTREAM");
    // The day's last token and all of the demo session's are still there.
    expect(await usage.bump("2026-10-13", "voiceSessions", 200)).toBe(true);
    await usage.refund("2026-10-13", "voiceSessions");
    issuer.create = async () => ({ name: "auth_tokens/ok" });
    await issue(s, s.deviceToken);
    expect((await errorOf(issue(s, s.deviceToken))).code).toBe("RATE_LIMITED");
  });

  it("CONFLICT while paying, without counting the token", async () => {
    const s = await demo();
    await kiosk(s, "setDineOption", { option: "eat_in" });
    const added = await kiosk(s, "addToCart", HERO_LINE);
    await kiosk(s, "requestCheckout");
    await kiosk(s, "confirmCheckout", {}, { cartVersion: added.cartVersion });
    expect((await errorOf(issue(s, s.deviceToken))).code).toBe("CONFLICT");
    expect(await store.transact(s.sessionId, (_s, sec) => ({ value: sec?.liveTokenCount ?? 0 }))).toBe(0);
  });

  it("RATE_LIMITED after 200 voice sessions in a day", async () => {
    for (let i = 0; i < 200; i++) await usage.bump("2026-10-13", "voiceSessions", 200);
    const s = await demo();
    const e = await errorOf(issue(s, s.deviceToken));
    expect(e.code).toBe("RATE_LIMITED");
    // Shared load, not this order's own allowance (I-410).
    expect(e.message).toBe("Voice is busy right now. Please type instead.");
    expect(e.detail).toBeUndefined();
    expect(issued).toEqual([]);
  });
});

describe("liveConfig", () => {
  it("builds the instructions in the requested language", () => {
    const k = getKiosk("malo");
    const ko = liveConfig(k, { cart: [], status: "connected", dineOption: null, locale: "ko" });
    expect(ko.system).toContain("The phone is set to Korean.");
    expect(ko.system).toContain("Cart: empty");
  });

  it("an AI language other than Korean or English sets the recognizer and the instructions; names stay English", () => {
    const k = getKiosk("malo");
    const opts = { cart: [], status: "connected" as const, dineOption: null, locale: "en" as const };
    const ja = liveConfig(k, { ...opts, language: "ja" });
    expect(ja.languageCode).toBe("ja-JP");
    expect(ja.system).toContain("The phone is set to Japanese.");
    expect(liveConfig(k, { ...opts, language: "zh" }).languageCode).toBe("cmn-CN");
    expect(liveConfig(k, { ...opts, language: "th" }).languageCode).toBe("th-TH");
  });

  it("the token request takes an optional language from the picker's list only", () => {
    expect(liveTokenRequest.safeParse({ sessionId: "a".repeat(22), locale: "en", language: "vi" }).success).toBe(true);
    expect(liveTokenRequest.safeParse({ sessionId: "a".repeat(22), locale: "en" }).success).toBe(true);
    expect(liveTokenRequest.safeParse({ sessionId: "a".repeat(22), locale: "en", language: "de" }).success).toBe(false);
  });

  it("issueLiveToken passes the chosen language's code to the issuer", async () => {
    const s = await demo();
    await issueLiveToken(deps(), { sessionId: s.sessionId, bearer: s.deviceToken, locale: "en", language: "fr", ip: "192.0.2.1" });
    expect(issued[0].languageCode).toBe("fr-FR");
    expect(issued[0].system).toContain("The phone is set to French.");
  });

  it("the speech recognizer's language follows the phone locale: ko-KR or en-US", () => {
    const k = getKiosk("malo");
    const opts = { cart: [], status: "connected" as const, dineOption: null };
    expect(liveConfig(k, { ...opts, locale: "ko" }).languageCode).toBe("ko-KR");
    expect(liveConfig(k, { ...opts, locale: "en" }).languageCode).toBe("en-US");
  });

  it("the recognizer gets the chosen language first, then Korean and English, no duplicates (16-judge-r3-fixes:0)", () => {
    const codes = (code: string) => liveConnectConfig("sys", [], code).inputAudioTranscription.languageCodes;
    expect(codes("ja-JP")).toEqual(["ja-JP", "ko-KR", "en-US"]);
    expect(codes("ko-KR")).toEqual(["ko-KR", "en-US"]);
    expect(codes("en-US")).toEqual(["en-US", "ko-KR"]);
  });

  it("Live instructions start in the chosen language and then follow the user's latest words", () => {
    const k = getKiosk("malo");
    const en = liveConfig(k, { cart: [], status: "connected", dineOption: null, locale: "en" });
    expect(en.system).toContain("The phone is set to English. Use English only until the user says something");
    expect(en.system).toContain("Reply in the language of the user's latest own words, spoken or typed");
  });

  it("issueLiveToken passes the locale's language code to the issuer", async () => {
    const s = await demo();
    await issueLiveToken(deps(), { sessionId: s.sessionId, bearer: s.deviceToken, locale: "ko", ip: "192.0.2.1" });
    expect(issued[0].languageCode).toBe("ko-KR");
  });
});

function fakeAi(create: (req: unknown) => Promise<unknown>) {
  return { authTokens: { create } } as unknown as GoogleGenAI;
}

const INPUT = {
  model: "gemini-3.8-live",
  system: "sys",
  tools: [{ functionDeclarations: [] }],
  languageCode: "ko-KR",
  expireTime: "2026-10-13T03:03:00.000Z",
  newSessionExpireTime: "2026-10-13T03:01:00.000Z",
};

describe("geminiTokenIssuer", () => {
  it("one use, times, and model, instructions, tools, audio, transcription language and end of speech pinned", async () => {
    const create = vi.fn().mockResolvedValue({ name: "auth_tokens/abc" });
    expect(await geminiTokenIssuer(fakeAi(create)).create(INPUT)).toEqual({ name: "auth_tokens/abc" });
    const { config } = create.mock.calls[0][0];
    expect(config.uses).toBe(1);
    expect(config.expireTime).toBe(INPUT.expireTime);
    expect(config.newSessionExpireTime).toBe(INPUT.newSessionExpireTime);
    // No lockAdditionalFields: with constraints set, every LiveConnectConfig field is locked (SDK docs, case 2).
    expect(config.lockAdditionalFields).toBeUndefined();
    expect(config.liveConnectConstraints).toEqual({
      model: "gemini-3.8-live",
      config: {
        responseModalities: [Modality.AUDIO],
        systemInstruction: "sys",
        tools: INPUT.tools,
        // Without a language, short Korean answers ("네") came back empty or in another language (voice-compare).
        // Korean and English are always hints too: the user may speak either on any picker (16-judge-r3-fixes:0).
        inputAudioTranscription: { languageCodes: ["ko-KR", "en-US"] },
        outputAudioTranscription: {},
        realtimeInputConfig: {
          automaticActivityDetection: { endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH, silenceDurationMs: 1000 },
        },
      },
    });
    expect(config.httpOptions).toEqual({ apiVersion: "v1alpha" });
  });

  it("offerChoices is NON_BLOCKING in the token, so the phone can answer it without a new response (I-417)", async () => {
    const create = vi.fn().mockResolvedValue({ name: "auth_tokens/abc" });
    const tools = [{ functionDeclarations: [{ name: "offerChoices" }, { name: "addToCart" }] }];
    await geminiTokenIssuer(fakeAi(create)).create({ ...INPUT, tools });
    expect(create.mock.calls[0][0].config.liveConnectConstraints.config.tools).toEqual([
      { functionDeclarations: [{ name: "offerChoices", behavior: Behavior.NON_BLOCKING }, { name: "addToCart" }] },
    ]);
    // The relay (Vertex AI) gets liveConfig's tools as they are.
    expect(tools[0].functionDeclarations[0]).toEqual({ name: "offerChoices" });
  });

  it("a Gemini 429 is RATE_LIMITED with the plain message", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const create = vi.fn().mockRejectedValue(new ApiError({ message: "quota for key AIza-secret", status: 429 }));
    const e = await errorOf(geminiTokenIssuer(fakeAi(create)).create(INPUT));
    expect(e.code).toBe("RATE_LIMITED");
    expect(e.message).toBe("Voice is busy right now. Please type instead.");
  });

  it("other errors are UPSTREAM; the upstream message is neither returned nor logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const create = vi.fn().mockRejectedValue(new ApiError({ message: "bad key AIza-secret", status: 400 }));
    const e = await errorOf(geminiTokenIssuer(fakeAi(create)).create(INPUT));
    expect(e.code).toBe("UPSTREAM");
    expect(e.message).not.toContain("AIza");
    expect(JSON.stringify(log.mock.calls)).not.toContain("AIza");
  });

  it("a 402 (prepaid credits used up) is UPSTREAM with the plain message, logged as a billing error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const create = vi.fn().mockRejectedValue(new ApiError({ message: "credits for AIza-secret", status: 402 }));
    const e = await errorOf(geminiTokenIssuer(fakeAi(create)).create(INPUT));
    expect(e).toMatchObject({ code: "UPSTREAM", message: "Voice is not available right now. Please type instead." });
    expect(log).toHaveBeenCalledWith("gemini billing error (402)");
    expect(JSON.stringify(log.mock.calls)).not.toContain("AIza");
  });

  it("without GEMINI_API_KEY the real client is UPSTREAM with the plain message, and nothing reaches the network", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("GEMINI_API_KEY", "");
    const net = vi.fn(() => Promise.reject(new Error("network is off in unit tests")));
    vi.stubGlobal("fetch", net);
    try {
      const e = await errorOf(geminiTokenIssuer().create(INPUT));
      expect(e).toMatchObject({ code: "UPSTREAM", message: "Voice is not available right now. Please type instead." });
      expect(net).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it("a reply without a token name is UPSTREAM", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const create = vi.fn().mockResolvedValue({});
    expect((await errorOf(geminiTokenIssuer(fakeAi(create)).create(INPUT))).code).toBe("UPSTREAM");
  });
});
