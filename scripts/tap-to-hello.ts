// Tap on [Turn on the microphone] → KIBO's first hello, measured in the phone page (the mentoring baseline of 11-20
// was taken the same way on production: mentoring/tap-to-hello-20261120.json, not in the repo). A laptop-sized
// browser opens /kiosk, a 390x844 touch page opens the QR's claim link, waits DWELL_MS (a person reads the button
// first) and taps. Everything is timed inside the page with performance.now(), from the tap's click event:
//   micOpenMs      first mic state after "starting": the microphone is open and a hold counts from here (I-439)
//   tokenMs        POST /api/live-token answered
//   wsOpenMs       the Live WebSocket is open
//   setupCompleteMs  its first message (setupComplete) arrived: Live is ready
//   firstSoundMs   first sound the page starts (AudioBufferSourceNode.start or HTMLMediaElement.play): the hello,
//                  from Live or from the phone's own prepared greeting
//   helloAudioMs   first audio chunk from Live played (a buffer under 2 s started after setupComplete); none when
//                  the phone said the greeting itself and Live, rightly, said nothing
// A negative value means it happened before the tap ended (work started on the finger going down).
// Real Gemini Live, one session per run; headless Chromium with a fake microphone on a laptop, not a phone.
//
//   npx tsx scripts/tap-to-hello.ts --url http://localhost:3200 --pauses 0,0,0,0,0,0,70,70,70,70,70,70 --out tap-to-hello-local.json
// `--pauses`: seconds of idle before each run, one run per entry (the token path warm, and after a pause).
// `--press 100`: ms between finger down and up on the tap (a finger takes about 100 ms; a script's click takes 0).
// The file goes to evidence/ only with EVIDENCE=1 (scripts/evidencePath.ts); it holds timings and states, no token,
// session id or transcript.

import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { chromium, type Browser } from "@playwright/test";
import { evidencePath } from "./evidencePath";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}
const URL_BASE = arg("url", "http://localhost:3200").replace(/\/$/, "");
const PAUSES = arg("pauses", "0,0,0,0,0,0,70,70,70,70,70,70").split(",").map(Number);
const OUT = arg("out", "tap-to-hello-local.json");
const LABEL = arg("label", "");
const SERVER = arg("server", "local server");
const LANG = arg("lang", "en-US");
const PRESS_MS = Number(arg("press", "100"));
const DWELL_MS = 1000;
/** After the hello began: long enough for it to end and for a second greeting, if one came, to be heard. */
const LISTEN_MS = 9000;

// A string, not a function: tsx adds a name helper to functions that the page does not have.
const PROBE = `(() => {
  const M = (window.__tth = { abs: {}, states: [], starts: [], tokenCalls: 0, sockets: 0 });
  const mark = (k) => { if (M.abs[k] === undefined) M.abs[k] = performance.now(); };
  document.addEventListener("pointerdown", (e) => { if (e.target.closest && e.target.closest("[data-tth-tap]")) mark("down"); }, true);
  document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest("[data-tth-tap]")) mark("tap"); }, true);
  const f = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === "string" ? input : input.url;
    const p = f.apply(this, arguments);
    if (String(url).endsWith("/api/live-token")) {
      M.tokenCalls++;
      mark("tokenSent");
      p.then(() => mark("token"), () => mark("token"));
    }
    return p;
  };
  const WS = window.WebSocket;
  window.WebSocket = class extends WS {
    constructor(url, protocols) {
      super(url, protocols);
      M.sockets++;
      mark("wsNew");
      this.addEventListener("open", () => mark("wsOpen"));
      this.addEventListener("message", () => mark("setupComplete"));
    }
  };
  // Live's audio comes in chunks of well under 2 s; a longer buffer is the phone's own prepared greeting.
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (when) {
    const s = this.buffer ? this.buffer.duration : 0;
    const live = M.abs.setupComplete !== undefined && s < 2;
    mark("firstSound");
    if (live) mark("helloAudio");
    M.starts.push({ at: performance.now(), s, live });
    return start.apply(this, arguments);
  };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    mark("firstSound");
    M.starts.push({ at: performance.now(), s: Number.isFinite(this.duration) ? this.duration : 0, live: false, element: true });
    return play.apply(this, arguments);
  };
  let last = "";
  const tick = () => {
    const s = document.querySelector("button[data-voice-state]")?.getAttribute("data-voice-state") ?? "";
    if (s && s !== last) {
      last = s;
      M.states.push([s, performance.now()]);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;

interface Probe {
  abs: Record<string, number>;
  states: [string, number][];
  starts: { at: number; s: number; live: boolean; element?: boolean }[];
  tokenCalls: number;
  sockets: number;
}

interface Run {
  run: number;
  pauseBeforeS: number;
  ok: boolean;
  /** Finger down → the tap's click, as the script pressed it. */
  pressMs: number | null;
  micOpenMs: number | null;
  tokenSentMs: number | null;
  tokenMs: number | null;
  wsNewMs: number | null;
  wsOpenMs: number | null;
  setupCompleteMs: number | null;
  firstSoundMs: number | null;
  helloAudioMs: number | null;
  /** Seconds of audio from Live played within LISTEN_MS of its start, and of sound the page played itself. */
  liveAudioS: number;
  ownAudioS: number;
  /** /api/live-token requests and Live sockets before the tap, and in the whole run. */
  tokenCallsBeforeTap: number;
  socketsBeforeTap: number;
  tokenCalls: number;
  sockets: number;
  states: string[];
  error?: string;
}

async function one(kb: Browser, pb: Browser, run: number, pauseBeforeS: number): Promise<Run> {
  const out: Run = {
    run,
    pauseBeforeS,
    ok: false,
    pressMs: null,
    micOpenMs: null,
    tokenSentMs: null,
    tokenMs: null,
    wsNewMs: null,
    wsOpenMs: null,
    setupCompleteMs: null,
    firstSoundMs: null,
    helloAudioMs: null,
    liveAudioS: 0,
    ownAudioS: 0,
    tokenCallsBeforeTap: 0,
    socketsBeforeTap: 0,
    tokenCalls: 0,
    sockets: 0,
    states: [],
  };
  const kctx = await kb.newContext({ viewport: { width: 1440, height: 900 } });
  const pctx = await pb.newContext({ viewport: { width: 390, height: 844 }, locale: LANG, isMobile: true, hasTouch: true, permissions: ["microphone"] });
  try {
    const kiosk = await kctx.newPage();
    await kiosk.goto(`${URL_BASE}/kiosk?k=malo`);
    const qr = kiosk.locator("img[data-claim-url]");
    await qr.waitFor({ timeout: 60_000 });
    const claim = (await qr.getAttribute("data-claim-url")) ?? "";
    const phone = await pctx.newPage();
    await phone.addInitScript(PROBE);
    await phone.goto(claim);
    const on = phone.getByRole("button", { name: /Turn on the microphone|마이크 켜기/ });
    await on.waitFor({ timeout: 60_000 });
    await on.evaluate((el) => el.setAttribute("data-tth-tap", ""));
    await phone.waitForTimeout(DWELL_MS);
    const before = await phone.evaluate(() => {
      const m = (window as unknown as { __tth: Probe }).__tth;
      return { tokenCalls: m.tokenCalls, sockets: m.sockets };
    });
    out.tokenCallsBeforeTap = before.tokenCalls;
    out.socketsBeforeTap = before.sockets;
    await on.click({ delay: PRESS_MS });
    // A hello has begun (Live's, or the phone's own with Live connected), or 20 s went by without one.
    await phone
      .waitForFunction(
        () => {
          const m = (window as unknown as { __tth: Probe }).__tth;
          return m.abs.helloAudio !== undefined || (m.abs.firstSound !== undefined && m.abs.setupComplete !== undefined);
        },
        null,
        { timeout: 20_000, polling: 50 },
      )
      .catch(() => {});
    await phone.waitForTimeout(LISTEN_MS);
    const m = await phone.evaluate(() => (window as unknown as { __tth: Probe }).__tth);
    const t0 = m.abs.tap;
    const rel = (x: number | undefined) => (x === undefined || t0 === undefined ? null : Math.round(x - t0));
    out.pressMs = m.abs.down === undefined || t0 === undefined ? null : Math.round(t0 - m.abs.down);
    out.micOpenMs = rel(m.states.find(([s]) => s !== "starting")?.[1]);
    out.tokenSentMs = rel(m.abs.tokenSent);
    out.tokenMs = rel(m.abs.token);
    out.wsNewMs = rel(m.abs.wsNew);
    out.wsOpenMs = rel(m.abs.wsOpen);
    out.setupCompleteMs = rel(m.abs.setupComplete);
    out.firstSoundMs = rel(m.abs.firstSound);
    out.helloAudioMs = rel(m.abs.helloAudio);
    const round = (x: number) => Math.round(x * 100) / 100;
    out.liveAudioS = round(m.starts.filter((s) => s.live).reduce((n, s) => n + s.s, 0));
    out.ownAudioS = round(m.starts.filter((s) => !s.live).reduce((n, s) => n + s.s, 0));
    out.tokenCalls = m.tokenCalls;
    out.sockets = m.sockets;
    out.states = m.states.map(([s, at]) => `${s}@${rel(at)}`);
    // A hello was heard and Live is connected.
    out.ok = out.firstSoundMs !== null && out.setupCompleteMs !== null;
  } catch (e) {
    out.error = String(e).slice(0, 200);
  } finally {
    await pctx.close();
    await kctx.close();
  }
  return out;
}

function stats(xs: (number | null)[]) {
  const s = xs.filter((x): x is number => x !== null).sort((a, b) => a - b);
  if (s.length === 0) return null;
  const mid = Math.floor(s.length / 2);
  return { n: s.length, medianMs: s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2), minMs: s[0], maxMs: s[s.length - 1] };
}

const KEYS = ["micOpenMs", "tokenSentMs", "tokenMs", "wsOpenMs", "setupCompleteMs", "firstSoundMs", "helloAudioMs"] as const;

function summary(runs: Run[]) {
  return Object.fromEntries(KEYS.map((k) => [k, stats(runs.map((r) => r[k]))]));
}

async function main() {
  const kb = await chromium.launch();
  const pb = await chromium.launch({
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  });
  const runs: Run[] = [];
  try {
    for (const [i, pause] of PAUSES.entries()) {
      if (pause > 0) await new Promise((r) => setTimeout(r, pause * 1000));
      const r = await one(kb, pb, i + 1, pause);
      runs.push(r);
      console.log(
        `run ${r.run} (after ${pause} s): mic ${r.micOpenMs} token ${r.tokenMs} ws ${r.wsOpenMs} setup ${r.setupCompleteMs} sound ${r.firstSoundMs} hello ${r.helloAudioMs} ms; live audio ${r.liveAudioS} s, own ${r.ownAudioS} s; token calls ${r.tokenCalls} (${r.tokenCallsBeforeTap} before the tap)${r.error ? `; ${r.error}` : ""}`,
      );
    }
  } finally {
    await pb.close();
    await kb.close();
  }
  let commit = "";
  try {
    commit = execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
  } catch {
    // Not a git checkout.
  }
  const out = {
    about:
      "Tap on [Turn on the microphone] -> KIBO's first hello on a LOCAL server (not production, not a phone): " +
      `${SERVER}; headless Chromium on a laptop in Seoul with a fake microphone; /kiosk?k=malo makes the session, a 390x844 ` +
      `touch page opens the QR's claim link, waits ${DWELL_MS} ms and taps (finger down ${PRESS_MS} ms). Real Gemini Live, ` +
      "one session per run. ms from the tap's click event, timed in the page (performance.now()). micOpenMs = first mic state " +
      "after 'starting' (a hold counts from here); tokenMs = /api/live-token answered; wsOpenMs = Live WebSocket open; " +
      "setupCompleteMs = its first message (Live is ready); firstSoundMs = first sound " +
      "the page starts (the hello: Live's, or the phone's prepared greeting); helloAudioMs = first audio chunk from Live " +
      "played (none when the phone said the greeting itself). liveAudioS / ownAudioS = seconds of audio from Live / " +
      `played by the page itself until ${LISTEN_MS} ms after the hello began and Live was connected. pauseBeforeS = idle seconds before the run. ` +
      "A negative ms happened before the tap ended. scripts/tap-to-hello.ts.",
    label: LABEL,
    url: URL_BASE,
    commit,
    at: new Date().toISOString(),
    liveSessions: runs.reduce((n, r) => n + r.sockets, 0),
    runs,
    summary: {
      all: summary(runs),
      warm: summary(runs.filter((r) => r.run > 1 && r.pauseBeforeS === 0)),
      afterPause: summary(runs.filter((r) => r.pauseBeforeS > 0)),
    },
  };
  const file = evidencePath(OUT);
  writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
  console.log(file);
  console.log(JSON.stringify(out.summary.all));
}

main().catch((e) => {
  console.error("tap-to-hello failed:", e instanceof Error ? e.message : "error");
  process.exit(1);
});
