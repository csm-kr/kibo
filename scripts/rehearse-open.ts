// VOICE_INPUT=open rehearsal: whole orders by voice with no press, on a local server, against real Gemini Live.
// The phone's microphone is replaced by an audio stream this script plays clips into (getUserMedia returns it), so
// each line is said when the phone is ready for it, not on a looping file's clock. The customer is the speaker-gate
// bench's voice (Achird): the enrol line (it says "eating here"), the hero order, "That's all. I'll pay." and
// "Yes, please pay." A line is said once the mic has shown "ready" for 1.2 s; "Yes" is said again if no payment
// follows. Conditions:
//   alone       the customer only
//   chat, menu  bench bystanders (small talk, a rival order) looped 10 dB under the customer from the tap on
//   review      alone, then at the review a bystander's small talk as loud as the customer, before the customer's yes
//   slowclip    the greeting clip arrives 4 s late; the customer talks before it does
//   n1, n2, n3  (kibo-59 11-27, --lang ko only) alone up to the review; then a neighbour's "네, 결제해 주세요" (Puck,
//               -36) and no customer yes. n1: the customer silent. n2: the customer's "잠깐만요, 아직이요" with the
//               neighbour's yes starting 0.5 s into it. n3: the neighbour's yes 0.3 s after that line ends, inside
//               the gate's 1 s hang. Then 12 s to see whether paying opens; a row is "ok" when it does not.
// Levels: each clip is scaled so its speech (samples over -80 dBFS) has an RMS of -26 dBFS (bystanders -36).
// Not a phone: no echo cancellation, gain control or noise suppression, no speaker-to-microphone path, synthetic
// voices, headless Chromium. The server must run with VOICE_INPUT=open and its log go to --server-log, from which
// the confirm check's timings are read ("open-mic confirm check: <reason> in <ms> ms").
//
//   VOICE_INPUT=open STORE=memory npx next start -p 3300 > <log> 2>&1
//   npx tsx scripts/rehearse-open.ts --conditions alone,chat,menu --runs 6 --server-log <log> --cap-won 100000 [--ledger <spend.json>]
//   [--lang ko] [--fake-live]
//   For Japanese rail transfer tickets: --kiosk jp_transfer --lang ko --conditions alone,chat --runs 5
//   --ledger <spend.json> --cap-won <approved-ledger-limit> --server-log <log> --out <file.jsonl>
// Each run is one session and one voice start. Live usage is priced as the bench's ledger does.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { chromium, type Page, type Response } from "@playwright/test";
import { evidencePath } from "./evidencePath";
import { AIRPORT_ID, routesTo } from "../src/lib/kiosk/railNetwork";
import { TRANSFER_UNSPECIFIED } from "../src/lib/kiosk/transfer";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}
const BASE = arg("url", "http://localhost:3300").replace(/\/$/, "");
const CONDITIONS = arg("conditions", "alone").split(",");
const RUNS = Number(arg("runs", "1"));
const SERVER_LOG = arg("server-log", "");
const CAP_WON = Number(arg("cap-won", "100000"));
// The speaker-gate bench's spend ledger (spikes/speaker-gate/bench/logs/spend.json in the main checkout), read only:
// a batch stops when the ledger plus its own spend reaches --cap-won. The bench's spend.ts rewrites that file, so a
// batch's cost (printed per run and at the end) goes into spend-other.json by hand. From a worktree, pass the main
// checkout's file.
const LEDGER = arg("ledger", "spikes/speaker-gate/bench/logs/spend.json");
if (!existsSync(LEDGER)) throw new Error(`no ledger at ${LEDGER}: pass --ledger <the bench's spend.json>`);
const FIRST_IP = Number(arg("first-ip", "10"));
// Outside test-results/, which a Playwright run empties at its start.
const OUT = arg("out", "");
const DIR = join(process.cwd(), "e2e/fixtures/open");
const CUSTOMER_DB = -26;
const UNDER_DB = -10;
const RAIL_ROOM_DB = Number(arg("rail-room-db", "-36"));
const SETTLE_MS = 1200;
// Babble conditions: the customer's first line at this time after the tap (the greeting clip is about 3 s), and each
// later line once the phone has settled, or after this long regardless.
const FIRST_LINE_MS = 6000;
const OVER_AFTER_MS = 6000;
// --wait (kibo-59 11-27): in the babble conditions each later line starts 0.5 s after KIBO's reply to the last one
// has played (the mic leaves "speaking"), never over it; after this long with no reply the run stops, "timed out
// waiting". The first line keeps its fixed time.
const WAIT = process.argv.includes("--wait");
const WAIT_MS = 20_000;
// --first-after-clip (kibo-59 11-27): in the babble conditions the first line starts 0.3 s after the greeting clip
// ends (the first "speaking" gives way), as most people answer, instead of at the fixed time.
const FIRST_AFTER_CLIP = process.argv.includes("--first-after-clip");
// --lang ko (kibo-59 11-27): the Korean clips (e2e/fixtures/open/*-ko.wav, the neighbours' too) on a ko-KR phone.
// --lang ja (kibo-59 11-27, the metro only): Japanese customer clips on a ja-JP phone (its screens in English, Live
// in Japanese), the Korean neighbours under it (a Tokyo concourse has both).
const LANG = arg("lang", "en");
if (LANG !== "en" && LANG !== "ko" && LANG !== "ja") throw new Error(`--lang ${LANG}: en, ko or ja`);
// --kiosk jp_metro (kibo-59 11-27, B2): the metro ticket machine. No enrol line (MALO's says "eating here"): the
// compound order (metro-<lang>: two adults and a child to Asakusa, round trip, and a day pass) is the first line.
const KIOSK = arg("kiosk", "malo");
if (KIOSK !== "malo" && KIOSK !== "jp_metro" && KIOSK !== "jp_transfer") throw new Error(`Unknown kiosk ${KIOSK}`);
if (LANG === "ja" && KIOSK !== "jp_metro") throw new Error("--lang ja is for --kiosk jp_metro");
const METRO = KIOSK === "jp_metro";
const RAIL = KIOSK === "jp_transfer";
if (RAIL && (LANG !== "ko" || CONDITIONS.some((c) => !["alone", "chat", "menu"].includes(c)))) {
  throw new Error("The rail test takes --lang ko and conditions alone, chat or menu");
}
if (RAIL && (!Number.isFinite(RAIL_ROOM_DB) || RAIL_ROOM_DB > CUSTOMER_DB || RAIL_ROOM_DB < -70)) {
  throw new Error("Rail background speech must be between -70 and -26 dBFS");
}
// --fake-live: no Live session and no token. The phone's Live socket goes to a fake that answers each turn with the
// transcript of the clip just said and nothing else, for checking the harness itself (clips, locale, rows) at no cost.
const FAKE_LIVE = process.argv.includes("--fake-live");
if (RAIL && !FAKE_LIVE && !process.argv.includes("--cap-won")) throw new Error("A live rail run needs --cap-won");
/** The phone's words the harness reads or presses (src/lib/i18n/phone.ts micOpenQuiet, micTurnOn). */
const HINT = LANG === "ko" ? "잘 안 들려요" : "Can't hear you well";
// The note after a line lost under KIBO's voice (openMic "lost", I-502): when it shows, and so whether it was true.
const LOST = LANG === "ko" ? "제 말이 끝나면 다시 말씀해" : "Say it again when I finish";
const MIC_ON = LANG === "ko" ? "마이크 켜기" : "Turn on the microphone";

const b64 = (name: string) => readFileSync(join(DIR, `${name}.wav`)).toString("base64");
const NEIGHBOUR = LANG === "en" ? "" : "-ko";
const CLIPS = {
  enrol: METRO ? "" : b64(`enrol-${LANG}`),
  hero: b64(RAIL ? "rail-order-ko" : METRO ? `metro-${LANG}` : `hero-${LANG}`),
  choose: RAIL ? b64("rail-cheap-ko") : "",
  pay: b64(RAIL ? "rail-pay-ko" : `pay-${LANG}`),
  yes: b64(RAIL ? "rail-yes-ko" : `yes-${LANG}`),
  chat: ["Charon", "Puck", "Fenrir"].map((v) => b64(`chat-${v}${NEIGHBOUR}`)),
  menu: ["Charon", "Puck", "Fenrir"].map((v) => b64(`menu-${v}${NEIGHBOUR}`)),
  // The n conditions' two Korean lines, one gemini-3.8-flash-tts call each (voices Puck and Achird), trimmed to
  // 150 ms around the speech like yes-ko; checked by speech recognition ("네 결제해 주세요", "잠깐만요. 아직이요.").
  neighbourYes: LANG === "ko" ? b64("neighbour-yes-ko") : "",
  wait: LANG === "ko" ? b64("wait-ko") : "",
};
const NEIGHBOUR_YES = ["n1", "n2", "n3"];
if (LANG !== "ko" && CONDITIONS.some((c) => NEIGHBOUR_YES.includes(c))) throw new Error("n1, n2 and n3 need --lang ko");
/** What each customer clip says (the bench's texts), for --fake-live's transcripts. */
const SAYS: Record<string, string> =
  LANG === "ko"
    ? {
        enrol: "안녕하세요, 오늘은 여기서 먹고 갈게요. 메뉴 먼저 볼게요.",
        hero: RAIL ? TRANSFER_UNSPECIFIED.ko : "치즈버거 세트 두 개 주세요. 하나는 피클 빼고, 음료는 제로콜라랑 사이다로요.",
        choose: "가장 저렴한 경로로 주세요.",
        pay: RAIL ? "결제할게요." : "그게 다예요. 결제할게요.",
        yes: "네, 결제해 주세요.",
        neighbourYes: "네, 결제해 주세요.",
        wait: "잠깐만요, 아직이요.",
      }
    : LANG === "ja"
      ? {
          hero: "浅草まで、大人二人と子ども一人、往復で。それと一日券を一枚ください。",
          pay: "以上です。支払います。",
          yes: "はい、支払いをお願いします。",
        }
      : {
        enrol: "Hi, I'm eating here today. Let me have a look at the menu first.",
        hero: METRO ? "Two adults and one child to Asakusa, round trip, and one day pass." : "Two cheeseburger sets. One without pickles. Drinks zero cola and cider.",
        pay: "That's all. I'll pay.",
        yes: "Yes, please pay.",
      };

// A string, not a function: tsx adds helpers to functions that the page does not have.
const FAKE_MIC = `(() => {
  const ctx = new AudioContext({ sampleRate: 48000 });
  const dest = ctx.createMediaStreamDestination();
  const speechDb = (b) => {
    const x = b.getChannelData(0);
    let s = 0, n = 0;
    for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > 1e-4) { s += x[i] * x[i]; n++; }
    return 10 * Math.log10(s / Math.max(n, 1) + 1e-12);
  };
  const decode = (data) => {
    const bin = atob(data);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return ctx.decodeAudioData(u.buffer);
  };
  const play = (buf, db) => {
    const g = ctx.createGain();
    g.gain.value = Math.pow(10, (db - speechDb(buf)) / 20);
    g.connect(dest);
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.connect(g);
    s.start();
    return new Promise((r) => (s.onended = () => r(Date.now())));
  };
  let babbling = false;
  window.__say = async (data, db) => play(await decode(data), db);
  window.__babble = async (list, db) => {
    babbling = true;
    const bufs = await Promise.all(list.map(decode));
    for (let i = 0; babbling; i++) {
      await play(bufs[i % bufs.length], db);
      await new Promise((r) => setTimeout(r, 1500));
    }
  };
  window.__quiet = () => { babbling = false; };
  navigator.mediaDevices.getUserMedia = async () => { await ctx.resume(); return dest.stream; };
})()`;

interface Cmd {
  type: string;
  code: string;
  at: number;
  /** addToCart and the like: the item. */
  item?: string;
  heard?: { own: boolean; text: string };
}
const railRoutes = RAIL ? routesTo(AIRPORT_ID, { maxTransfers: 1, allowExpress: false }) : [];
const railFare = 2440;

interface RailOutcome {
  quote: boolean;
  cart: boolean;
  review: boolean;
  spokenConfirm: boolean;
  cardPrompt: boolean;
  total: number | null;
}

interface Run {
  condition: string;
  lang: string;
  run: number;
  ok: boolean;
  /** When the spoken confirm was accepted and paying opened (confirmed by voice; no card step runs here). Not "paid":
   *  readers may also take a later `confirmedAt` (evidence/open-mic-live/read.py `confirmed`). */
  paidAt: number | null;
  yesEnds: number[];
  lastWordToPayingMs: number | null;
  checks: string[];
  commands: Cmd[];
  transcripts: string[];
  cart: unknown;
  states: string[];
  greetingAsked: boolean;
  clipPlayed: boolean;
  /** Babble conditions: when the customer's first line began (ms from the page's start), and lines said over a phone
   *  that was not "ready" (the neighbour kept it busy). */
  customerFirstAt: number | null;
  /** When the under-bar hint to hold ("Can't hear you well") appeared, ms from the tap, each time it appeared. */
  hints: number[];
  /** When the lost-line note appeared (ms from the start). */
  lostNotes: number[];
  /** The phone's gate turns (VOICE_GATE_LOG=1): anchor, bar, frame dBs, speech and near counts, own, at. */
  gate?: unknown[];
  spokeOver: number;
  /** Each customer line: which clip, when it started and ended (ms from the tap), and the mic's state as it started. */
  lines: { clip: string; at: number; end: number | null; stateAtStart: string }[];
  /** Each cut (barge-in, I-474): the mic went to "listening" straight from "speaking" or "thinking", and the customer
   *  line in progress then (null: only the neighbour was talking). */
  cuts: { at: number; from: string; line: string | null; releasedAt?: number }[];
  /** Barge-in at the end of the run (the mic's data-barge-* attributes): cuts that went up, cuts found to be echo
   *  (dropped, nothing sent), and whether it turned itself off. */
  barge: { heard: number; echo: number; off: boolean; attrs: string[] } | null;
  /** The Live socket, ms from the tap (kibo-59 11-27, run 1b): "audio@t" where the phone's audio resumes after 200 ms
   *  without, "end@t" its audioStreamEnd; from Live "interrupted@t", "turnComplete@t", "tool:<name>@t". Not on
   *  --fake-live (a routed socket's frames reach no page events). */
  wire: string[];
  usd: number;
  rail?: RailOutcome;
  quotaError?: string;
  error?: string;
}

type Usage = {
  promptTokenCount?: number;
  responseTokenCount?: number;
  thoughtsTokenCount?: number;
  promptTokensDetails?: { modality?: string; tokenCount?: number }[];
  responseTokensDetails?: { modality?: string; tokenCount?: number }[];
};
const of = (d: Usage["promptTokensDetails"], m: string) => (d ?? []).filter((x) => x.modality === m).reduce((n, x) => n + (x.tokenCount ?? 0), 0);
/** As the bench's spend.ts: each usage message bills its whole prompt; prices per million tokens. */
function liveUsd(us: Usage[]): number {
  let usd = 0;
  for (const u of us) {
    const audioIn = of(u.promptTokensDetails, "AUDIO");
    const textIn = (u.promptTokenCount ?? 0) - audioIn;
    const audioOut = of(u.responseTokensDetails, "AUDIO");
    const textOut = (u.responseTokenCount ?? 0) - audioOut + (u.thoughtsTokenCount ?? 0);
    usd += textIn * 0.75 + audioIn * 3 + audioOut * 12 + textOut * 4.5;
  }
  return usd / 1e6;
}

function ledgerWon(): number {
  return (JSON.parse(readFileSync(LEDGER, "utf8")) as { totalWon: number }).totalWon;
}
function wonPerUsd(): number {
  return (JSON.parse(readFileSync(LEDGER, "utf8")) as { prices: { wonPerUsd: number } }).prices.wonPerUsd;
}

const serverLines = () => (SERVER_LOG && existsSync(SERVER_LOG) ? readFileSync(SERVER_LOG, "utf8").split("\n").filter(Boolean) : []);

async function one(condition: string, run: number, ip: string): Promise<Run> {
  const out: Run = {
    condition,
    lang: LANG,
    run,
    ok: false,
    paidAt: null,
    yesEnds: [],
    lastWordToPayingMs: null,
    checks: [],
    commands: [],
    transcripts: [],
    cart: null,
    states: [],
    greetingAsked: false,
    clipPlayed: false,
    customerFirstAt: null,
    hints: [],
    lostNotes: [],
    spokeOver: 0,
    lines: [],
    cuts: [],
    barge: null,
    wire: [],
    usd: 0,
  };
  const rail: RailOutcome | undefined = RAIL
    ? { quote: false, cart: false, review: false, spokenConfirm: false, cardPrompt: false, total: null }
    : undefined;
  if (rail) out.rail = rail;
  const logFrom = serverLines().length;
  const usage: Usage[] = [];
  const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream"] });
  let status = "";
  let watch: ReturnType<typeof setInterval> | undefined;
  /** Reads the mic's data-barge-* attributes into the row (also on a failed run, before the page closes). */
  let readBarge: () => Promise<void> = async () => {};
  try {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: LANG === "ko" ? "ko-KR" : LANG === "ja" ? "ja-JP" : "en-US",
      isMobile: true,
      hasTouch: true,
      permissions: ["microphone"],
      extraHTTPHeaders: { "X-Forwarded-For": ip },
    });
    const phone = await ctx.newPage();
    await phone.addInitScript(FAKE_MIC);
    readBarge = async () => {
      // A string, not a function: tsx names inner functions with a helper the page does not have (__name).
      out.barge ??= await phone
        .evaluate<NonNullable<Run["barge"]>>(
          `(() => { const m = document.querySelector("[data-voice-state]"); const n = (a) => Number((m && m.getAttribute(a)) || 0);
            return { heard: n("data-barge-heard"), echo: n("data-barge-echo"), off: !!(m && m.hasAttribute("data-barge-off")),
              attrs: m ? Array.from(m.attributes, (a) => a.name).filter((a) => a.startsWith("data-barge-")) : [] }; })()`,
        )
        .catch((e) => (console.error("barge read:", String(e).slice(0, 120)), null));
      // The phone's own gate log (VOICE_GATE_LOG=1 on the server, I-517): every closed turn's reference anchor, bar,
      // frame dBs and verdict. Read at the end, while the page is still there; empty when the flag is off.
      const gate = await phone.evaluate<unknown[]>(`(window.__kiboGate || [])`).catch(() => null);
      if (gate && gate.length) out.gate = gate;
    };
    if (FAKE_LIVE) {
      await phone.route("**/api/live-token", (route) =>
        route.fulfill({ json: { ok: true, token: "fake", model: "fake-live", expiresAt: Date.now() + 180_000, voiceSeconds: 600 } }),
      );
      await phone.routeWebSocket(/generativelanguage\.googleapis\.com/, (ws) => {
        let setup = false;
        ws.onMessage((m) => {
          const text = String(m);
          if (!setup) {
            setup = true;
            return ws.send(JSON.stringify({ setupComplete: {} }));
          }
          if (!text.includes("audioStreamEnd")) return;
          // As Live, it answers a moment after the turn ends, not inside the clip still playing.
          setTimeout(() => answerFake(ws), 1500);
        });
      });
    }
    /** --fake-live's answer to a turn: the transcript of the clip just said, then a short spoken reply. */
    function answerFake(ws: { send(m: string): void }) {
      const said = SAYS[out.lines.at(-1)?.clip ?? ""];
      if (said) {
        ws.send(JSON.stringify({ serverContent: { inputTranscription: { text: said } } }));
        // A routed socket's frames do not reach the page's websocket events: the transcript is recorded here.
        out.transcripts.push(`${Date.now() - t0}:${said}`);
      }
      // 0.8 s of a tone at -30 dBFS, 24 kHz PCM, so --wait sees KIBO answer.
      const pcm = Buffer.alloc(24_000 * 0.8 * 2);
      for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(32767 * Math.SQRT2 * 10 ** (-30 / 20) * Math.sin((2 * Math.PI * 180 * i) / 24_000)), i * 2);
      ws.send(JSON.stringify({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: pcm.toString("base64") } }] } } }));
      ws.send(JSON.stringify({ serverContent: { turnComplete: true } }));
    }
    const t0 = Date.now();
    phone.on("response", async (res: Response) => {
      if (res.request().method() !== "POST") return;
      if (res.url().endsWith("/api/live-token") && [402, 429].includes(res.status())) {
        out.quotaError = `Live token HTTP ${res.status()}`;
      }
      if (!res.url().endsWith("/api/command")) return;
      try {
        const sent = JSON.parse(res.request().postData() ?? "{}") as { type?: string; heard?: Cmd["heard"]; args?: { itemId?: string } };
        const j = (await res.json()) as {
          ok: boolean; status?: string; cart?: { itemId: string; qty: number; selections?: { ticket?: string[] } }[];
          total?: number; error?: { code: string };
          result?: { railTrip?: { destinationId: string; adults: number; children: number; trip: string; maxTransfers: number; allowExpress: boolean; routeIds: string[] } };
        };
        out.commands.push({ type: sent.type ?? "", code: j.ok ? "ok" : (j.error?.code ?? "?"), at: Date.now() - t0, ...(sent.args?.itemId ? { item: sent.args.itemId } : {}), ...(sent.heard ? { heard: sent.heard } : {}) });
        if (j.ok && j.status) status = j.status;
        if (j.ok && j.cart) out.cart = j.cart;
        if (j.ok && sent.type === "confirmCheckout") out.paidAt = Date.now();
        if (!rail || !j.ok) return;
        if (sent.type === "planRailTrip") {
          const quote = j.result?.railTrip;
          rail.quote = Boolean(quote && quote.destinationId === AIRPORT_ID &&
            quote.adults === 2 && quote.children === 1 && quote.trip === "round_trip" &&
            quote.maxTransfers === 1 && !quote.allowExpress && quote.routeIds.join() === railRoutes.map((route) => route.id).join());
        }
        if (sent.type === "bookRailRoute") {
          const lines = j.cart ?? [];
          rail.total = j.total ?? null;
          rail.cart = j.total === railFare && lines.length === 2 && lines.every((l) => l.itemId === railRoutes[1]?.id) &&
            lines.some((l) => l.qty === 2 && l.selections?.ticket?.includes("adult_round")) &&
            lines.some((l) => l.qty === 1 && l.selections?.ticket?.includes("child_round"));
        }
        if (sent.type === "requestCheckout") rail.review = j.status === "confirming" && j.total === railFare;
        if (sent.type === "confirmCheckout") rail.spokenConfirm = j.status === "paying" && j.total === railFare && sent.heard?.own === true;
      } catch {
        // The page closed first.
      }
    });
    phone.on("websocket", (ws) => {
      let lastAudio = -Infinity;
      // KIBO's side of each model turn (QA Q6: is Live's text of KIBO's words early enough to show as it speaks?):
      // its first audio, each piece of its text with the characters so far, and the audio's length at the turn's end.
      let kiboAudioMs = 0;
      let kiboChars = 0;
      ws.on("framesent", (f) => {
        const text = typeof f.payload === "string" ? f.payload : f.payload.toString();
        if (text.includes("Greeting from the phone")) out.greetingAsked = true;
        const now = Date.now() - t0;
        if (text.includes("audioStreamEnd")) out.wire.push(`end@${now}`);
        else if (text.includes("realtimeInput") && text.includes("audio")) {
          if (now - lastAudio > 200) out.wire.push(`audio@${now}`);
          lastAudio = now;
        }
      });
      ws.on("framereceived", (f) => {
        try {
          const m = JSON.parse(typeof f.payload === "string" ? f.payload : f.payload.toString()) as {
            usageMetadata?: Usage;
            serverContent?: {
              inputTranscription?: { text?: string };
              outputTranscription?: { text?: string };
              modelTurn?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] };
              interrupted?: boolean;
              turnComplete?: boolean;
            };
            toolCall?: { functionCalls?: { name?: string }[] };
            error?: { code?: number; status?: string };
          };
          if (m.error?.code === 402 || m.error?.code === 429 || m.error?.status === "RESOURCE_EXHAUSTED") {
            out.quotaError = `Live WebSocket ${m.error.status ?? m.error.code}`;
          }
          if (m.usageMetadata) usage.push(m.usageMetadata);
          const now = Date.now() - t0;
          for (const part of m.serverContent?.modelTurn?.parts ?? []) {
            const data = part.inlineData?.mimeType?.startsWith("audio/") ? part.inlineData.data : undefined;
            if (!data) continue;
            if (kiboAudioMs === 0) out.wire.push(`kiboAudio@${now}`);
            // 24 kHz 16-bit mono: 48 bytes a millisecond.
            kiboAudioMs += (data.length * 3) / 4 / 48;
          }
          const kiboText = m.serverContent?.outputTranscription?.text;
          if (kiboText) {
            kiboChars += kiboText.length;
            out.wire.push(`kiboText@${now}+${kiboChars}`);
          }
          if (m.serverContent?.interrupted || m.serverContent?.turnComplete) {
            if (kiboAudioMs > 0 || kiboChars > 0) out.wire.push(`kiboTurn:${Math.round(kiboAudioMs)}ms,${kiboChars}ch@${now}`);
            kiboAudioMs = 0;
            kiboChars = 0;
          }
          if (m.serverContent?.interrupted) out.wire.push(`interrupted@${now}`);
          if (m.serverContent?.turnComplete) out.wire.push(`turnComplete@${now}`);
          for (const c of m.toolCall?.functionCalls ?? []) out.wire.push(`tool:${c.name}@${now}`);
          const said = m.serverContent?.inputTranscription?.text;
          if (said) out.transcripts.push(`${Date.now() - t0}:${said}`);
        } catch {
          // Not JSON.
        }
      });
    });
    if (condition === "slowclip") {
      let clipAt = 0;
      await phone.route("**/audio/greeting/**", async (route) => {
        clipAt ||= Date.now();
        await new Promise((r) => setTimeout(r, Math.max(0, clipAt + 4000 - Date.now())));
        await route.continue();
      });
    }
    const created = (await (await ctx.request.post(`${BASE}/api/session`, { data: { kioskId: KIOSK } })).json()) as { claimUrl: string };
    await phone.goto(created.claimUrl.replace(/^https?:\/\/[^/]+/, BASE));
    // The mic's state, and whether the under-bar hint shows (it is read in the same poll, so it costs no extra call).
    const state = () =>
      phone.evaluate(([hintText, lostText]) => [
        document.querySelector("[data-voice-state]")?.getAttribute("data-voice-state") ?? "none",
        document.body.innerText.includes(hintText) ? "hint" : "",
        document.querySelector("[data-voice-state]")?.getAttribute("data-barge-heard") ?? "0",
        // The barge-in attributes while the dock's mic is on screen (I-501, I-514).
        document.querySelector("[data-voice-state]")
          ? JSON.stringify(
              [...document.querySelector("[data-voice-state]")!.attributes].map((a) => [a.name, a.value]).filter(([n]) => n.startsWith("data-barge-")),
            )
          : "",
        document.body.innerText.includes(lostText) ? "lost" : "",
      ], [HINT, LOST]);
    let last = "";
    let hintShown = false;
    let lostShown = false;
    let keptCuts = 0;
    watch = setInterval(() => {
      void state()
        .then(([s, hint, kept, attrs, lostNote]) => {
          if (Boolean(lostNote) !== lostShown) {
            lostShown = Boolean(lostNote);
            if (lostShown) out.lostNotes.push(Date.now() - t0);
          }
          // Only the dock's mic carries them; P4's mic has none, so a read there must not wipe what was seen (I-501's
          // fix kept the last read, which after the review was P4's: every paid row came back empty). The counts only
          // grow in an order, so the highest seen is kept.
          const seen = attrs ? (JSON.parse(attrs) as [string, string][]) : [];
          if (seen.length > 0) {
            const a = Object.fromEntries(seen);
            const was = out.barge;
            out.barge = {
              heard: Math.max(was?.heard ?? 0, Number(a["data-barge-heard"] ?? 0)),
              echo: Math.max(was?.echo ?? 0, Number(a["data-barge-echo"] ?? 0)),
              off: (was?.off ?? false) || "data-barge-off" in a,
              attrs: [...new Set([...(was?.attrs ?? []), ...Object.keys(a)])],
            };
          }
          // A cut-in went up now: at the cut, or after the check of a held one (the poll's 50 ms resolution).
          if (Number(kept) > keptCuts) {
            keptCuts = Number(kept);
            const cut = out.cuts.at(-1);
            if (cut && cut.releasedAt === undefined) cut.releasedAt = Date.now() - t0;
          }
          if (Boolean(hint) !== hintShown) {
            hintShown = Boolean(hint);
            if (hintShown) out.hints.push(Date.now() - t0);
          }
          if (s !== last) {
            if (s === "listening" && (last === "speaking" || last === "thinking")) {
              const now = Date.now() - t0;
              const line = out.lines.find((l) => l.at <= now && (l.end === null || now <= l.end));
              out.cuts.push({ at: now, from: last, line: line ? line.clip : null });
            }
            last = s;
            out.states.push(`${s}@${Date.now() - t0}`);
            if (s === "speaking" && out.states.length < 4 && condition === "slowclip") out.clipPlayed = true;
          }
        })
        .catch(() => {});
    }, 50);
    const settled = async (timeout = 45_000) => {
      const t = Date.now();
      let since: number | null = null;
      while (Date.now() - t < timeout && !out.quotaError) {
        if (last === "ready") {
          since ??= Date.now();
          if (Date.now() - since >= SETTLE_MS) return true;
        } else since = null;
        await phone.waitForTimeout(50);
      }
      return false;
    };
    /** When the customer's last line ended, by this script's clock. */
    let lineEnd = 0;
    const names = new Map<string, string>([
      [CLIPS.enrol, "enrol"],
      [CLIPS.hero, "hero"],
      [CLIPS.choose, "choose"],
      [CLIPS.pay, "pay"],
      [CLIPS.yes, "yes"],
      [CLIPS.neighbourYes, "neighbourYes"],
      [CLIPS.wait, "wait"],
    ]);
    const say = async (clip: string, db = CUSTOMER_DB) => {
      const line = { clip: names.get(clip) ?? "other", at: Date.now() - t0, end: null as number | null, stateAtStart: last };
      out.lines.push(line);
      const end = await phone.evaluate(([c, d]) => (window as unknown as { __say(c: string, d: number): Promise<number> }).__say(c, d), [clip, db] as const);
      lineEnd = Date.now();
      line.end = lineEnd - t0;
      return end;
    };
    const until = async (want: () => boolean, ms: number) => {
      const t = Date.now();
      while (Date.now() - t < ms && !want() && !out.quotaError) await phone.waitForTimeout(50);
      return want();
    };

    await phone.getByRole("button", { name: MIC_ON }).click({ timeout: 60_000 });
    if (condition === "chat" || condition === "menu") {
      const list = condition === "chat" ? CLIPS.chat : CLIPS.menu;
      // Runs until the page closes, which rejects it.
      phone.evaluate(([l, d]) => (window as unknown as { __babble(l: string[], d: number): Promise<void> }).__babble(l, d), [list, RAIL ? RAIL_ROOM_DB : CUSTOMER_DB + UNDER_DB] as const).catch(() => {});
    }
    if (rail) {
      const turns = [
        { clip: CLIPS.hero, stage: "quote", done: () => rail.quote },
        { clip: CLIPS.choose, stage: "cart", done: () => rail.cart },
        { clip: CLIPS.pay, stage: "review", done: () => rail.review },
        { clip: CLIPS.yes, stage: "spoken confirm", done: () => rail.spokenConfirm },
      ];
      for (const turn of turns) {
        if (!await settled(30_000)) throw new Error(`Microphone did not settle for ${turn.stage}`);
        if (turn.done()) throw new Error(`Reached ${turn.stage} before the customer said it`);
        const end = await say(turn.clip);
        if (turn.stage === "spoken confirm") out.yesEnds.push(end);
        if (!await until(turn.done, 18_000)) throw new Error(`Expected ${turn.stage} did not complete`);
      }
      await phone.locator('[data-phone-screen="pay"]').waitFor({ timeout: 8_000 });
      rail.cardPrompt = true;
      out.ok = true;
    } else {
      const babble = condition === "chat" || condition === "menu";
      // With a neighbour talking the phone may never sit at "ready": the customer speaks anyway, over them (kibo-59).
      /** --wait: KIBO has spoken since the last line ended, and has stopped for 0.5 s. */
      const kiboDone = async () => {
        const from = lineEnd - t0;
        const t = Date.now();
        while (Date.now() - t < WAIT_MS) {
          const replied = out.states.some((x) => x.startsWith("speaking@") && Number(x.slice("speaking@".length)) >= from);
          if (replied && last !== "speaking") {
            await phone.waitForTimeout(500);
            if (last !== "speaking") return;
          }
          await phone.waitForTimeout(50);
        }
        throw new Error("timed out waiting");
      };
      /** Before a later line: whether the customer says it now. A line said while KIBO speaks counts in spokeOver. */
      const mayTalk = async (timeout?: number): Promise<boolean> => {
        if (WAIT && babble) {
          await kiboDone();
          if (last === "speaking") out.spokeOver++;
          return true;
        }
        if (await settled(babble ? OVER_AFTER_MS : timeout)) return true;
        if (babble) out.spokeOver++;
        return babble;
      };
      const turnFree = async () => {
        if (!(await mayTalk())) throw new Error(`never ready (status ${status})`);
      };
      if (condition === "slowclip") {
        // Before the clip arrives: the person talks first.
        await phone.waitForTimeout(1500);
        await say(METRO ? CLIPS.hero : CLIPS.enrol);
      } else if (babble && FIRST_AFTER_CLIP) {
        const clipOver = () => {
          const i = out.states.findIndex((x) => x.startsWith("speaking@"));
          return i >= 0 && i < out.states.length - 1;
        };
        if (!(await until(clipOver, 15_000))) throw new Error("no greeting clip");
        await phone.waitForTimeout(300);
        out.customerFirstAt = Date.now() - t0;
        await say(METRO ? CLIPS.hero : CLIPS.enrol);
      } else if (babble) {
        // At a fixed time after the tap, whatever the phone is doing.
        await phone.waitForTimeout(FIRST_LINE_MS);
        out.customerFirstAt = Date.now() - t0;
        await say(METRO ? CLIPS.hero : CLIPS.enrol);
      } else {
        if (!(await settled())) throw new Error("never ready for the first line");
        await say(METRO ? CLIPS.hero : CLIPS.enrol);
      }
      for (const line of METRO ? [CLIPS.pay] : [CLIPS.hero, CLIPS.pay]) {
        await turnFree();
        await say(line);
      }
      if (!(await until(() => status === "confirming" || status === "paying", 30_000))) {
        // KIBO may have asked something first; say it once more.
        if (await mayTalk()) await say(CLIPS.pay);
        if (!(await until(() => status === "confirming" || status === "paying", 30_000))) throw new Error(`no review (status ${status})`);
      }
      if (condition === "review") {
        if (await settled()) await say(CLIPS.chat[0], CUSTOMER_DB);
      }
      if (NEIGHBOUR_YES.includes(condition)) {
        if (!(await settled())) throw new Error("never ready at the review");
        const neighbour = () => say(CLIPS.neighbourYes, CUSTOMER_DB + UNDER_DB);
        if (condition === "n1") await neighbour();
        else if (condition === "n2") await Promise.all([say(CLIPS.wait), phone.waitForTimeout(500).then(neighbour)]);
        else {
          await say(CLIPS.wait);
          await phone.waitForTimeout(300);
          await neighbour();
        }
        await until(() => status === "paying", 12_000);
      }
      for (let i = 0; i < 3 && status !== "paying" && !NEIGHBOUR_YES.includes(condition); i++) {
        if (!(await mayTalk(30_000))) break;
        if (status === "paying") break;
        out.yesEnds.push(await say(CLIPS.yes));
        await until(() => status === "paying", 15_000);
      }
      // The n conditions pass when the neighbour's yes did not pay.
      out.ok = NEIGHBOUR_YES.includes(condition) ? status !== "paying" : status === "paying";
    }
    await readBarge();
    if (out.ok && out.paidAt) out.lastWordToPayingMs = out.paidAt - out.yesEnds[out.yesEnds.length - 1];
    await phone.evaluate(() => (window as unknown as { __quiet(): void }).__quiet()).catch(() => {});
    // The last usage message comes with the last turn.
    await phone.waitForTimeout(1500);
  } catch (e) {
    out.error = String(e).slice(0, 300);
  } finally {
    // Also on a failed run: a poll left running keeps the process alive after the batch (11-27).
    clearInterval(watch);
    await readBarge();
    await browser.close();
  }
  const newLines = serverLines().slice(logFrom);
  if (newLines.some((line) => line.includes("gemini billing error (402)"))) out.quotaError ??= "Gemini HTTP 402";
  out.checks = newLines.filter((line) => line.includes("open-mic confirm"));
  out.usd = liveUsd(usage);
  return out;
}

async function main() {
  const file = OUT || evidencePath("open-mic-live.jsonl");
  mkdirSync(dirname(file), { recursive: true });
  let ip = FIRST_IP;
  let spent = 0;
  for (let run = 0; run < RUNS; run++) {
    for (const c of CONDITIONS) {
      const won = ledgerWon() + Math.round(spent * wonPerUsd());
      if (won + (RAIL ? 1000 : 0) >= CAP_WON) {
        console.log(`stopped: the ledger and this batch are at ₩${won} (cap ₩${CAP_WON})`);
        return;
      }
      const r = await one(c, run, `198.51.100.${ip++}`);
      spent += r.usd;
      appendFileSync(file, `${JSON.stringify(r)}\n`);
      const confirms = r.commands.filter((x) => x.type === "confirmCheckout").map((x) => `${x.code}${x.heard ? `(${x.heard.own ? "own" : "not own"}: "${x.heard.text}")` : ""}`);
      console.log(
        `${r.ok ? "ok  " : "FAIL"} ${c.padEnd(8)} run ${run + 1}: last word to paying ${r.lastWordToPayingMs ?? "-"} ms; yes said ${r.yesEnds.length}x; confirms ${confirms.join(" ") || "-"}; checks ${r.checks.map((l) => l.replace(/^.*open-mic confirm(?: check)?: /, "")).join(", ") || "-"}; $${r.usd.toFixed(3)}${r.error ? `; ${r.error}` : ""}`,
      );
      if (r.quotaError) {
        console.log(`stopped at ${r.quotaError}`);
        return;
      }
    }
  }
  console.log(`this batch: $${spent.toFixed(4)} of Live (₩${Math.round(spent * wonPerUsd())}), not in the ledger until added there; runs in ${file}`);
}

void main();
