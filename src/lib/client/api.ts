import type { AgentAction } from "@/lib/agent/actions";
import { HTTP_STATUS, type ErrorDetail } from "@/lib/commands/errors";
import type { CommandResult } from "@/lib/commands/machine";
import type { CommandType } from "@/lib/commands/schemas";
import type { ScreenErrorCode } from "@/lib/i18n/errors";
import type { SpeechLanguage } from "@/lib/i18n/languages";
import type { Locale } from "@/types/menu";
import type { CartLine, DineOption, SessionStatus, Source } from "@/types/session";

// Browser side of the API (docs/ARCHITECTURE.md "API"). Screens show errorCopy(code), never `message`.

export class ApiError extends Error {
  constructor(
    public code: ScreenErrorCode,
    message: string,
    public detail?: ErrorDetail,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface CreatedSession {
  sessionId: string;
  claimUrl: string;
  kioskToken: string;
  expiresAt: number;
  deviceToken?: string;
  /** 6 digits the phone can type on /app; absent on /demo sessions unless `pairPhone`. */
  pairCode?: string;
  /** With `pairCode`: the address to show beside it (SHORT_APP_URL, else "<host>/app"); never a link target. */
  pairUrl?: string;
}

export interface CommandReply {
  status: SessionStatus;
  cart: CartLine[];
  total: number;
  cartVersion: number;
  dineOption?: DineOption | null;
  result?: CommandResult;
  duplicate?: boolean;
  claimUrl?: string;
  /** reissueClaim: the new pairing code that replaces the old one. */
  pairCode?: string;
}

export interface PingReply {
  status: SessionStatus;
  expiresAt: number;
  serverTime: number;
}

/** A chat request may run several model calls (each cut at 40 s on the server); past this the phone gives up (I-250). */
export const CHAT_TIMEOUT_MS = 90_000;

async function post<T>(path: string, body: object, token?: string, timeoutMs?: number): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const ctrl = timeoutMs ? new AbortController() : undefined;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : undefined;
  let res: Response;
  try {
    res = await fetch(path, { method: "POST", headers, body: JSON.stringify(body), signal: ctrl?.signal });
  } catch {
    if (ctrl?.signal.aborted) throw new ApiError("NETWORK", "This is taking too long. Please try again.");
    throw new ApiError("NETWORK", "Connection problem. Please try again.");
  } finally {
    clearTimeout(timer);
  }
  let json: { ok?: boolean; error?: { code?: unknown; message?: unknown; detail?: ErrorDetail } };
  try {
    json = await res.json();
  } catch {
    // A proxy page or a cut-off body: an answer came, but not ours.
    throw new ApiError("INTERNAL", "Something went wrong. Please try again.");
  }
  if (json.ok === true) return json as T;
  const code = json.error?.code;
  if (typeof code !== "string" || !Object.hasOwn(HTTP_STATUS, code)) {
    throw new ApiError("INTERNAL", "Something went wrong. Please try again.");
  }
  const message = typeof json.error?.message === "string" ? json.error.message : "";
  throw new ApiError(code as ScreenErrorCode, message, json.error?.detail);
}

/** `pairPhone` (with `demo`): /demo [Start], a demo session the judge's own phone claims. */
export function createSession(kioskId: string, demo?: boolean, pairPhone?: boolean): Promise<CreatedSession> {
  return post("/api/session", demo ? { kioskId, demo, ...(pairPhone ? { pairPhone } : {}) } : { kioskId });
}

export function sendCommand(input: {
  sessionId: string;
  token: string;
  type: CommandType;
  args: object;
  source: Source;
  cartVersion?: number;
  utteranceSeq?: number;
  /** VOICE_INPUT=open, a spoken confirmCheckout: what the phone heard (src/lib/voice/heard.ts). */
  heard?: { own: boolean; text: string };
  /** Voice passes `<liveSessionId>:<functionCallId>`; everything else gets a fresh uuid. */
  commandId?: string;
}): Promise<CommandReply> {
  const { token, commandId, ...rest } = input;
  return post("/api/command", { ...rest, commandId: commandId ?? crypto.randomUUID() }, token);
}

export function ping(input: { sessionId: string; token: string; active: boolean; working?: boolean }): Promise<PingReply> {
  return post("/api/ping", { sessionId: input.sessionId, active: input.active, working: input.working }, input.token);
}

/** VOICE_TRACE=1 (test tags only): one line for the server's log; failures are ignored. */
export function traceVoice(input: { sessionId: string; token: string; event: string; text?: string }): void {
  // 3 s: a hung route must not hold the page's connections (kibo-59).
  post("/api/trace", { sessionId: input.sessionId, event: input.event, ...(input.text ? { text: input.text.slice(0, 4000) } : {}) }, input.token, 3000).catch(() => {});
}

export function claim(input: { sessionId: string; claimToken: string }): Promise<{ deviceToken: string; status: SessionStatus }> {
  return post("/api/session/claim", input);
}

/** /app's code field: the kiosk's 6-digit code instead of a QR claim token. */
export function pair(code: string): Promise<{ sessionId: string; deviceToken: string; status: SessionStatus }> {
  return post("/api/session/pair", { code });
}

/** A one-use Gemini Live token (ADR-003), or the Vertex relay's address when the key cannot serve voice (ADR-012). */
export type LiveTokenReply =
  | { mode: "direct"; token: string; model: string; expiresAt: number; voiceSeconds: number }
  | { mode: "relay"; url: string };

/** How voice starts; model, instructions and tools are pinned in the token or held by the relay, never sent here. */
/** `language` goes along only when it is not the screens' locale (an AI-only language, 14-final:4). */
export function liveToken(input: { sessionId: string; token: string; locale: Locale; language?: SpeechLanguage }): Promise<LiveTokenReply> {
  return post("/api/live-token", { sessionId: input.sessionId, locale: input.locale, ...aiLanguageField(input) }, input.token);
}

export function aiLanguageField(input: { locale: Locale; language?: SpeechLanguage }): { language?: SpeechLanguage } {
  return input.language && input.language !== input.locale ? { language: input.language } : {};
}

export interface ChatReply {
  reply: string;
  status: SessionStatus;
  cart: CartLine[];
  total: number;
  cartVersion: number;
  /** What the AI did in this request (ids and codes only), for /demo. */
  actions: AgentAction[];
  /** The order waits for the dine tap; the phone sends the message again after it (15-judge-fixes:1). */
  heldForDine?: boolean;
}

/** One user utterance to the text agent; `cartVersion` only when the confirm card is showing. */
export function chat(input: {
  sessionId: string;
  token: string;
  message: string;
  history: { role: "user" | "model"; text: string }[];
  utteranceSeq: number;
  cartVersion?: number;
  locale: Locale;
  language?: SpeechLanguage;
}): Promise<ChatReply> {
  const { token, language, ...rest } = input;
  return post(
    "/api/chat",
    { ...rest, ...aiLanguageField({ locale: rest.locale, language }), chatRequestId: crypto.randomUUID() },
    token,
    CHAT_TIMEOUT_MS,
  );
}
