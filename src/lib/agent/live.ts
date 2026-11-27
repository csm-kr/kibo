import { ApiError, Behavior, EndSensitivity, GoogleGenAI, Modality, type ToolListUnion } from "@google/genai";
import { z } from "zod";
import { getKiosk } from "@/lib/adapters/catalog";
import { CommandError } from "@/lib/commands/errors";
import { BEFORE_PAYING } from "@/lib/commands/machine";
import { sessionId } from "@/lib/commands/schemas";
import { LANGUAGES, SPEECH_LANGUAGES, type SpeechLanguage } from "@/lib/i18n/languages";
import { giveBackDailyBudget, takeDailyBudget } from "@/lib/limits/ip";
import { kstDay, type UsageStore } from "@/lib/limits/usage";
import { bumpSessionCounter, refundSessionCounter } from "@/lib/session/service";
import type { SessionStore } from "@/lib/store/types";
import type { KioskData, Locale } from "@/types/menu";
import type { CartLine, DineOption, SessionStatus } from "@/types/session";
import { buildInstructions } from "./instructions";
import { toolDeclarations } from "./tools";
import { confirmHold, voiceInput, type VoiceInput } from "@/lib/voice/input";

// Ephemeral Gemini Live tokens (ADR-003). The phone connects to Gemini directly; the token pins the model,
// instructions and tools, so the browser never sees GEMINI_API_KEY or the instructions.

/** `language`: an AI language other than the screens' locale (14-final:4); the relay's hello takes the same fields. */
export const liveTokenRequest = z.strictObject({ sessionId, locale: z.enum(["ko", "en"]), language: z.enum(SPEECH_LANGUAGES).optional() });

export interface LiveTokenIssuer {
  create(input: {
    model: string;
    system: string;
    tools: object[];
    languageCode: string;
    expireTime: string;
    newSessionExpireTime: string;
  }): Promise<{ name: string }>;
}

export interface LiveTokenDeps {
  store: SessionStore;
  usage: UsageStore;
  issuer: LiveTokenIssuer;
  now: () => number;
}

/** Every start and every reconnect needs a token, and a tap while connecting starts again, so /demo has room for
 *  a few (2 ran out after one stop and start, I-410). */
const SESSION_LIMIT = 6;
const DEMO_SESSION_LIMIT = 6;
export const liveTokenLimit = (demo: boolean) => (demo ? DEMO_SESSION_LIMIT : SESSION_LIMIT);
const DAILY_LIMIT = 200;
const VOICE_SECONDS = 600;
/** A real phone's 10 min: 3 min ran out mid-order on /demo (owner 10-18, I-421); the daily limit bounds the cost. */
const DEMO_VOICE_SECONDS = 600;
/** The phone connects right after it gets the token. */
const NEW_SESSION_MS = 60_000;
export const BUSY = "Voice is busy right now. Please type instead.";
export const VOICE_UNAVAILABLE = "Voice is not available right now. Please type instead.";
/** This order's own tokens are used up: said plainly, because "busy" read as the server failing (I-410). */
export const voiceUsedUp = () =>
  new CommandError("RATE_LIMITED", "Voice time for this order is up. Please type instead.", { limit: "session" });
/** End of speech after 1,000 ms of silence: short answers ("네") sometimes waited 3.5–8.9 s with the default
 *  (spikes/voice-compare/RESULTS.md); 700 ms cut the owner off between words (10-18, I-422), so slow speakers'
 *  pauses get a little more room. */
const SILENCE_MS = 1000;

/** The Gemini API key cannot serve voice (prepaid credits used up, HTTP 402, or no key). With
 *  GEMINI_LIVE_BACKEND=auto the phone then goes to the Vertex relay (src/lib/agent/liveBackend.ts). */
export class KeyUnavailableError extends CommandError {
  constructor() {
    super("UPSTREAM", VOICE_UNAVAILABLE);
  }
}

function tokenError(e: unknown): CommandError {
  if (e instanceof ApiError && e.status === 429) return new CommandError("RATE_LIMITED", BUSY);
  // Status or name only: the upstream message can echo the request. HTTP 402: the key's prepaid credits are used up.
  if (e instanceof ApiError && e.status === 402) {
    console.error("gemini billing error (402)");
    return new KeyUnavailableError();
  }
  console.error("live token error:", e instanceof ApiError ? `ApiError ${e.status}` : e instanceof Error ? e.name : typeof e);
  return new CommandError("UPSTREAM", VOICE_UNAVAILABLE);
}

/** The Live session config the token pins; scripts/measure-cost.ts connects with the same one. */
export function liveConnectConfig(system: string, tools: object[], languageCode: string) {
  return {
    responseModalities: [Modality.AUDIO],
    systemInstruction: system,
    tools: tools as ToolListUnion,
    // The phone shows what it heard and what the AI said. Without a language, short Korean answers
    // ("네") came back empty or in another language and menu names were misheard in noise (voice-compare).
    // Korean and English are hints on every picker: a judge spoke Korean with the picker on English (16-judge-r3-fixes:0).
    inputAudioTranscription: { languageCodes: [...new Set([languageCode, "ko-KR", "en-US"])] },
    outputAudioTranscription: {},
    realtimeInputConfig: {
      automaticActivityDetection: { endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH, silenceDurationMs: SILENCE_MS },
    },
  };
}

/**
 * The direct path only: offerChoices does not hold the response, so the phone can answer it SILENT once the AI has
 * spoken, and its answer starts no second response that repeats the question (src/lib/voice/offerScheduling.ts,
 * I-423). Whether Vertex AI Live accepts `behavior` is unverified, so the relay keeps liveConfig's blocking calls.
 */
function nonBlockingOffers(tools: object[]): object[] {
  return (tools as { functionDeclarations?: { name?: string }[] }[]).map((t) =>
    t.functionDeclarations
      ? { ...t, functionDeclarations: t.functionDeclarations.map((d) => (d.name === "offerChoices" ? { ...d, behavior: Behavior.NON_BLOCKING } : d)) }
      : t,
  );
}

/** `ai` is injectable for tests; production builds the client on first use, so a missing key is an UPSTREAM error. */
export function geminiTokenIssuer(ai?: Pick<GoogleGenAI, "authTokens">): LiveTokenIssuer {
  return {
    async create({ model, system, tools, languageCode, expireTime, newSessionExpireTime }) {
      // Without a key the SDK would still send a request; refuse before building the client.
      if (!ai && !process.env.GEMINI_API_KEY) {
        console.error("live token error: GEMINI_API_KEY is not set");
        throw new KeyUnavailableError();
      }
      let token;
      try {
        // Ephemeral tokens exist only in v1alpha.
        ai ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { apiVersion: "v1alpha" } });
        token = await ai.authTokens.create({
          config: {
            uses: 1,
            expireTime,
            newSessionExpireTime,
            // With constraints and no lockAdditionalFields, the browser cannot change any LiveConnectConfig field.
            liveConnectConstraints: { model, config: liveConnectConfig(system, nonBlockingOffers(tools), languageCode) },
            httpOptions: { apiVersion: "v1alpha" },
          },
        });
      } catch (e) {
        throw tokenError(e);
      }
      if (!token.name) throw tokenError(new Error("no token name"));
      return { name: token.name };
    },
  };
}

export function liveConfig(
  kiosk: KioskData,
  opts: { cart: CartLine[]; status: SessionStatus; dineOption: DineOption | null; locale: Locale; language?: SpeechLanguage; voiceInput?: VoiceInput; confirmHold?: boolean },
): { model: string; system: string; tools: object[]; languageCode: string } {
  return {
    model: process.env.GEMINI_LIVE_MODEL ?? "gemini-3.8-live",
    // The current cart is in the instructions, marked already applied, so a reconnect does not add it again.
    system: buildInstructions(kiosk, opts),
    tools: [{ functionDeclarations: toolDeclarations(kiosk) }],
    languageCode: LANGUAGES[opts.language ?? opts.locale].liveCode,
  };
}

export async function issueLiveToken(
  deps: LiveTokenDeps,
  input: { sessionId: string; bearer: string | null; locale: Locale; language?: SpeechLanguage; ip: string },
): Promise<{ token: string; model: string; expiresAt: number; voiceSeconds: number }> {
  const { store, usage, issuer, now } = deps;
  const known = await store.get(input.sessionId);
  if (!known) throw new CommandError("NOT_FOUND", "This order could not be found.");
  // Checks the device token, expiry and state, then counts the token in sessionSecrets.
  const { allowed, session } = await bumpSessionCounter(
    store,
    {
      sessionId: input.sessionId,
      bearer: input.bearer,
      field: "liveTokenCount",
      limit: liveTokenLimit(known.demo),
      states: BEFORE_PAYING,
    },
    now(),
  );
  if (!allowed) throw voiceUsedUp();

  // Only a delivered token counts (I-150): every count taken below is given back if no token comes out.
  const day = kstDay(now());
  const giveBack: (() => unknown)[] = [() => refundSessionCounter(store, { sessionId: input.sessionId, field: "liveTokenCount" })];
  try {
    // One address may use only a small share of the day's budget (I-148).
    if (!takeDailyBudget(input.ip, "voice", now())) throw new CommandError("RATE_LIMITED", BUSY);
    giveBack.push(() => giveBackDailyBudget(input.ip, "voice", now()));
    if (!(await usage.bump(day, "voiceSessions", DAILY_LIMIT))) throw new CommandError("RATE_LIMITED", BUSY);
    giveBack.push(() => usage.refund(day, "voiceSessions"));

    const voiceSeconds = session.demo ? DEMO_VOICE_SECONDS : VOICE_SECONDS;
    const t = now();
    const expiresAt = t + voiceSeconds * 1000;
    const config = liveConfig(getKiosk(session.kioskId), {
      cart: session.cart,
      status: session.status,
      dineOption: session.dineOption,
      locale: input.locale,
      language: input.language,
      voiceInput: voiceInput(),
      confirmHold: confirmHold(),
    });
    const { name } = await issuer.create({
      ...config,
      expireTime: new Date(expiresAt).toISOString(),
      newSessionExpireTime: new Date(t + NEW_SESSION_MS).toISOString(),
    });
    return { token: name, model: config.model, expiresAt, voiceSeconds };
  } catch (e) {
    // A failed give-back only leaves the count spent, as before; the caller still gets the original error.
    await Promise.allSettled(giveBack.map(async (f) => f()));
    throw e;
  }
}
