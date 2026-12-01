import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { command } from "../helpers";
import { TRANSFER_UNSPECIFIED } from "../../src/lib/kiosk/transfer";
import { PHONE, qaState, type Findings } from "./checks";

// VOICE_INPUT=open (ADR-014, docs/ARCHITECTURE.md "Speaker-aware listening"): the phone listens without a press. The
// QA config runs a second dev server with it on port 3201. The microphone is a stream these tests play clips into
// (the speaker-gate bench's synthetic customer, e2e/fixtures/open/), and Live is a fake that records what the phone
// sent, so the gate's turns, the dock's words and the `heard` a spoken confirm carries are checked without a model.

test.use({ baseURL: "http://localhost:3201", extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.160" } });

const SMALL = [
  { width: 360, height: 800 },
  { width: 320, height: 700 },
  { width: 390, height: 844 },
];
const clip = (name: string) => readFileSync(join(process.cwd(), "e2e/fixtures/open", `${name}.wav`)).toString("base64");

// A string, not a function: the page has no tsx helpers.
const FAKE_MIC = `(() => {
  const ctx = new AudioContext({ sampleRate: 48000 });
  const dest = ctx.createMediaStreamDestination();
  const speechDb = (b) => {
    const x = b.getChannelData(0);
    let s = 0, n = 0;
    for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > 1e-4) { s += x[i] * x[i]; n++; }
    return 10 * Math.log10(s / Math.max(n, 1) + 1e-12);
  };
  window.__say = async (data, db) => {
    const bin = atob(data);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const buf = await ctx.decodeAudioData(u.buffer);
    const g = ctx.createGain();
    g.gain.value = Math.pow(10, (db - speechDb(buf)) / 20);
    g.connect(dest);
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.connect(g);
    s.start();
    return new Promise((r) => (s.onended = () => r(true)));
  };
  // A short sound, not a line: white noise at db dBFS for ms.
  window.__burst = (ms, db) => {
    const buf = ctx.createBuffer(1, Math.round((ctx.sampleRate * ms) / 1000), ctx.sampleRate);
    const x = buf.getChannelData(0);
    const a = Math.pow(10, db / 20) * Math.sqrt(3);
    for (let i = 0; i < x.length; i++) x[i] = a * (Math.random() * 2 - 1);
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.connect(dest);
    s.start();
    return new Promise((r) => (s.onended = () => r(true)));
  };
  navigator.mediaDevices.getUserMedia = async () => { await ctx.resume(); return dest.stream; };
})()`;

const say = (page: Page, name: string, db = -26) =>
  page.evaluate(([c, d]) => (window as unknown as { __say(c: string, d: number): Promise<boolean> }).__say(c, d), [clip(name), db] as const);

/** The first turn, which anchors the customer's level. enrol-ko's later words sit 6-12 dB under its start, at the
 *  gate's depth, so by how the 40 ms frames fall it goes up as one turn or two (I-503); what follows needs only the
 *  anchor, so the record starts again as one turn. */
async function enrol(page: Page, live: Awaited<ReturnType<typeof fakeLive>>) {
  await say(page, "enrol-ko");
  await expect.poll(() => live.sent().at(-1), { timeout: 5000 }).toBe("end");
  live.restart();
}

const burst = (page: Page, ms: number, db: number) =>
  page.evaluate(([m, d]) => (window as unknown as { __burst(m: number, d: number): Promise<boolean> }).__burst(m, d), [ms, db] as const);

/** A fake Live that records "audio" and "end" from the phone and can answer: a reply, a transcript, a tool call. */
async function fakeLive(page: Page) {
  let socket: { send(m: string): void } | null = null;
  const sent: string[] = [];
  const note = (what: string) => {
    if (sent.at(-1) !== what) sent.push(what);
  };
  await page.route("**/audio/greeting/**", (route) => route.fulfill({ status: 404 }));
  await page.route("**/api/live-token", (route) =>
    route.fulfill({ json: { ok: true, token: "fake", model: "gemini-3.8-live", expiresAt: Date.now() + 180_000, voiceSeconds: 600 } }),
  );
  // A reply spoken (speak) and not yet ended: like Live, the first audio from the phone during it interrupts it
  // (serverContent.interrupted, about 0.2 s later, as Live's own voice activity detection does; run 1, 11-27).
  let replying = false;
  let callId = 0;
  await page.routeWebSocket(/generativelanguage\.googleapis\.com/, (ws) => {
    let setup = false;
    ws.onMessage((m) => {
      const text = String(m);
      if (!setup) {
        setup = true;
        socket = ws;
        return ws.send(JSON.stringify({ setupComplete: {} }));
      }
      if (text.includes("audioStreamEnd")) note("end");
      else if (text.includes("realtimeInput")) {
        note("audio");
        if (replying) {
          replying = false;
          setTimeout(() => ws.send(JSON.stringify({ serverContent: { interrupted: true } })), 200);
        }
      }
      // Asked to greet (no clip here): Live says it and ends its turn.
      else if (text.includes("Greeting from the phone")) {
        ws.send(JSON.stringify({ serverContent: { modelTurn: { parts: [{ text: "Hi!" }] } } }));
        ws.send(JSON.stringify({ serverContent: { turnComplete: true } }));
      }
    });
  });
  const send = (m: object) => socket!.send(JSON.stringify(m));
  return {
    sent: () => sent,
    /** The record as one finished turn (enrol). */
    restart: () => void sent.splice(0, sent.length, "audio", "end"),
    /** Live heard the words and answers in text, then ends its turn. */
    answer: (heard: string) => {
      send({ serverContent: { inputTranscription: { text: heard } } });
      send({ serverContent: { outputTranscription: { text: "Okay." }, modelTurn: { parts: [{ text: "Okay." }] } } });
      send({ serverContent: { turnComplete: true } });
      replying = false;
    },
    /** Live answers aloud: `ms` of a steady voice-like tone at -24 dBFS, 24 kHz PCM, in 1 s chunks; `words`, its
     *  transcript, comes with the first chunk. */
    speak: (ms: number, words?: string) => {
      replying = true;
      if (words) send({ serverContent: { outputTranscription: { text: words } } });
      for (let at = 0; at < ms; at += 1000) {
        const n = (24_000 * Math.min(1000, ms - at)) / 1000;
        const pcm = Buffer.alloc(n * 2);
        for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.round(32767 * Math.SQRT2 * 10 ** (-24 / 20) * Math.sin((2 * Math.PI * 180 * i) / 24_000)), i * 2);
        send({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: pcm.toString("base64") } }] } } });
      }
    },
    /** Live heard the words and calls a tool for them. */
    call: (heard: string, name: string, args: object = {}) => {
      send({ serverContent: { inputTranscription: { text: heard } } });
      send({ toolCall: { functionCalls: [{ id: `c${++callId}`, name, args }] } });
    },
  };
}

async function openPhone(page: Page, request: import("@playwright/test").APIRequestContext, kioskId = "malo", port = 3201) {
  await page.addInitScript(FAKE_MIC);
  await page.addInitScript(() => localStorage.setItem("kibo.phone.largeText", "on"));
  const created = (await (await request.post("/api/session", { data: { kioskId } })).json()) as { sessionId: string; claimUrl: string };
  await page.goto(created.claimUrl.replace(/^https?:\/\/[^/]+/, `http://localhost:${port}`));
  const key = `kibo.phone.${created.sessionId}`;
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), key)).not.toBeNull();
  const deviceToken = (await page.evaluate((k) => localStorage.getItem(k), key)) ?? "";
  const phone = (type: string, args: object, extra: object = {}) =>
    command(request, deviceToken, { sessionId: created.sessionId, type, args, source: "voice", utteranceSeq: 1, ...extra });
  return { phone };
}

async function check(page: Page, info: TestInfo, state: string) {
  for (const vp of SMALL) {
    await page.setViewportSize(vp);
    const f: Findings = await qaState(page, info, PHONE, state, { reflow: true });
    expect.soft(f.h, `${state} ${vp.width}x${vp.height}: H failures`).toEqual([]);
  }
}

const mic = (page: Page) => page.locator("[data-voice-state]");

test.describe("open microphone (VOICE_INPUT=open)", () => {
  test.use({ locale: "ko-KR", viewport: SMALL[0], isMobile: true, hasTouch: true });

  test("P2: listening without a press; the customer's words open a turn that goes up with its end, and the words under the mic never ask for a hold", async ({ page, request }, info) => {
    const live = await fakeLive(page);
    await openPhone(page, request);
    await page.getByRole("button", { name: "마이크 켜기" }).click();
    await expect(mic(page)).toHaveAttribute("data-voice-state", "ready");
    // No greeting line about holding the mic, and the pill says the phone already listens.
    await expect(page.getByText("듣고 있어요…", { exact: true })).toBeVisible();
    await expect(page.getByText("마이크 버튼을 누른 채로 말씀해 주세요.")).toHaveCount(0);
    // No press is needed, so nothing on screen asks for one (owner 11-27, I-481).
    await expect(mic(page)).toHaveAccessibleName(/바로 말씀하세요/);
    await expect(page.getByText("꾹 누르고 말하기")).toHaveCount(0);
    await check(page, info, "P2-open-listening-ko-large");

    const said = say(page, "enrol-ko");
    await expect(mic(page)).toHaveAttribute("data-voice-state", "listening");
    await expect(page.getByText("말씀 듣고 있어요…", { exact: true })).toBeVisible();
    await expect(mic(page)).toHaveAccessibleName(/바로 말씀하세요/);
    // The mic loses focus mid-sentence (or the dock re-renders): no finger was down, so the gate's turn goes on.
    await mic(page).dispatchEvent("focusout");
    await page.waitForTimeout(300);
    expect(live.sent()).toEqual(["audio"]);
    await expect(page.getByText("버튼을 누르고 있는 동안 말씀해 주세요.")).toHaveCount(0);
    await check(page, info, "P2-open-heard-ko-large");
    await expect(page.getByText("말씀 듣고 있어요…", { exact: true })).toBeVisible();
    await said;
    // About 1 s after the last word the gate closes: the turn's audio ends, with nothing pressed.
    await expect.poll(() => live.sent(), { timeout: 5000 }).toEqual(["audio", "end"]);
  });

  test("P2: a short tap on the listening mic says no press is needed, not to keep holding", async ({ page, request }, info) => {
    await fakeLive(page);
    await openPhone(page, request);
    await page.getByRole("button", { name: "마이크 켜기" }).click();
    await expect(mic(page)).toHaveAttribute("data-voice-state", "ready");
    await mic(page).click();
    await expect(page.getByText("누르지 않아도 돼요. 바로 말씀하세요.")).toBeVisible();
    await expect(page.getByText("버튼을 누르고 있는 동안 말씀해 주세요.")).toHaveCount(0);
    await check(page, info, "P2-open-short-tap-ko-large");
    // The next turn answers it, as for the other hints (QA Q1).
    await say(page, "enrol-ko");
    await expect(page.getByText("누르지 않아도 돼요. 바로 말씀하세요.")).toHaveCount(0);
  });

  test("P2: barge-in: the customer talking over KIBO's reply stops it and goes up; a neighbour 10 dB under does not (I-474)", async ({ page, request }, info) => {
    const live = await fakeLive(page);
    await openPhone(page, request);
    await page.getByRole("button", { name: "마이크 켜기" }).click();
    await expect(mic(page)).toHaveAttribute("data-voice-state", "ready");
    // The first turn anchors the customer's level.
    await enrol(page, live);
    const micHeight = (await mic(page).boundingBox())!.height;
    // KIBO answers for 8 s; a neighbour 10 dB under the customer talks over it: KIBO goes on.
    live.speak(8000, "치즈버거 세트 두 개 담았어요.");
    await expect(mic(page)).toHaveAttribute("data-voice-state", "speaking");
    // The words under the mic say what talking does now: a sentence stops KIBO, a short answer waits (I-485).
    await expect(page.getByText("말씀하시면 멈출게요", { exact: true })).toBeVisible();
    // One line, and the dock does not move when KIBO starts or stops (QA Q2).
    expect((await mic(page).boundingBox())!.height).toBe(micHeight);
    await check(page, info, "P2-open-speaking-cut-label-ko-large");
    await say(page, "chat-Charon", -36);
    await expect(mic(page)).toHaveAttribute("data-voice-state", "speaking");
    expect(live.sent()).toEqual(["audio", "end"]);
    // The customer talks over it: KIBO stops within about half a second of talk and the words go up.
    const said = say(page, "hero-ko");
    const from = Date.now();
    await expect(mic(page)).toHaveAttribute("data-voice-state", "listening", { timeout: 2000 });
    const cutMs = Date.now() - from;
    expect(cutMs).toBeLessThan(1500);
    await expect.poll(() => live.sent()).toEqual(["audio", "end", "audio"]);
    await expect(page.getByText("말씀 듣고 있어요…", { exact: true })).toBeVisible();
    // The reply it cut off does not read as said in full.
    await expect(page.getByText("치즈버거 세트 두 개 담았어요…")).toBeVisible();
    await expect(page.getByText("치즈버거 세트 두 개 담았어요.")).toHaveCount(0);
    await check(page, info, "P2-open-barge-in-ko-large");
    await said;
    await expect.poll(() => live.sent(), { timeout: 5000 }).toEqual(["audio", "end", "audio", "end"]);
  });

  test("P2: barge-in: a line said over a reply Live is still sending goes up as one turn, though Live interrupts its reply (I-474, run 1)", async ({ page, request }) => {
    const live = await fakeLive(page);
    await openPhone(page, request);
    await page.getByRole("button", { name: "마이크 켜기" }).click();
    await expect(mic(page)).toHaveAttribute("data-voice-state", "ready");
    await enrol(page, live);
    live.speak(8000);
    await expect(mic(page)).toHaveAttribute("data-voice-state", "speaking");
    await page.waitForTimeout(1500);
    // The hero order over the reply: KIBO is cut, Live interrupts its reply 0.2 s after the words reach it, and the
    // line goes on for about 5 s. One turn: audio from the onset, one end after the line's last word, none before.
    const states: string[] = [];
    const watch = setInterval(() => void mic(page).getAttribute("data-voice-state").then((s) => s && states.at(-1) !== s && states.push(s)).catch(() => {}), 50);
    const said = say(page, "hero-ko");
    await expect(mic(page)).toHaveAttribute("data-voice-state", "listening", { timeout: 2000 });
    // A chunk of the old reply that Live sent before its interrupted reached the phone: it must not play again.
    live.speak(1000);
    await said;
    const atLineEnd = [...live.sent()];
    await expect.poll(() => live.sent(), { timeout: 5000 }).toEqual(["audio", "end", "audio", "end"]);
    clearInterval(watch);
    expect(atLineEnd, "no end signal inside the line").toEqual(["audio", "end", "audio"]);
    // No "ready" between the cut and the line's end: the turn was never closed under the customer.
    expect(states, "the mic stays listening through the line").not.toContain("ready");
    expect(states.slice(states.indexOf("listening")), "the late chunk did not play").not.toContain("speaking");
  });

  test("P2: barge-in: a short sound over KIBO cuts it off and goes up at once, as a press would; nothing is held (I-474)", async ({ page, request }) => {
    const live = await fakeLive(page);
    await openPhone(page, request);
    await page.getByRole("button", { name: "마이크 켜기" }).click();
    await expect(mic(page)).toHaveAttribute("data-voice-state", "ready");
    await enrol(page, live);
    live.speak(8000);
    await expect(mic(page)).toHaveAttribute("data-voice-state", "speaking");
    await page.waitForTimeout(1500);
    // 0.45 s at the customer's level over KIBO, whose echo here is nil: not KIBO's echo, so the cut is the customer's.
    await burst(page, 450, -21);
    await expect(mic(page)).toHaveAttribute("data-barge-heard", "1", { timeout: 3000 });
    await expect.poll(() => live.sent(), { timeout: 3000 }).toEqual(["audio", "end", "audio"]);
    await expect.poll(() => live.sent(), { timeout: 5000 }).toEqual(["audio", "end", "audio", "end"]);
    await expect(mic(page)).not.toHaveAttribute("data-barge-echo", /[1-9]/);
    await expect(mic(page)).not.toHaveAttribute("data-barge-off", /.+/);
  });

  test("P2: barge-in: a cut held as KIBO's echo and dropped sends nothing, and the screen asks to say it again (I-474)", async ({ page, request }) => {
    const live = await fakeLive(page);
    await openPhone(page, request);
    await page.getByRole("button", { name: "마이크 켜기" }).click();
    await expect(mic(page)).toHaveAttribute("data-voice-state", "ready");
    await enrol(page, live);
    // KIBO speaks 2 s (the phone learns its echo), pauses, and goes on. A short sound the moment it goes on: that
    // playback stretch is nearly all the sound, so the cut looks like KIBO's own risen echo and is held; nothing
    // follows it, so it is dropped.
    live.speak(2000);
    await expect(mic(page)).toHaveAttribute("data-voice-state", "speaking");
    await page.waitForTimeout(2800);
    live.speak(8000);
    await burst(page, 450, -21);
    await expect(mic(page)).toHaveAttribute("data-barge-echo", "1", { timeout: 4000 });
    await expect(page.getByText("방금 말을 못 들었어요. 다시 말씀해 주세요.", { exact: true })).toBeVisible();
    // The pill agrees: the reply is cut off and the phone listens, so it does not say it is thinking (QA Q8).
    await expect(page.getByText("듣고 있어요…", { exact: true })).toBeVisible();
    await expect(page.getByText("생각하고 있어요…", { exact: true })).toHaveCount(0);
    await page.waitForTimeout(1000);
    expect(live.sent()).toEqual(["audio", "end"]);
    await expect(mic(page)).not.toHaveAttribute("data-barge-heard", /[1-9]/);
  });

  test("P2: barge-in: the gap inside a two-part reply (KIBO spoke, a tool call runs) hears the customer, and the rest of that reply is dropped (I-474)", async ({ page, request }) => {
    const live = await fakeLive(page);
    await openPhone(page, request);
    await page.getByRole("button", { name: "마이크 켜기" }).click();
    await expect(mic(page)).toHaveAttribute("data-voice-state", "ready");
    await enrol(page, live);
    // The first part of the reply plays and ends; the turn is not complete (a tool call would run now).
    live.speak(1500);
    await expect(mic(page)).toHaveAttribute("data-voice-state", "speaking");
    // Its audio ends (1.5 s and the 300 ms mute tail); the button keeps showing "speaking" until the turn completes,
    // but the phone hears again.
    await page.waitForTimeout(2300);
    const said = say(page, "hero-ko");
    await expect(mic(page)).toHaveAttribute("data-voice-state", "listening", { timeout: 2000 });
    await expect.poll(() => live.sent()).toEqual(["audio", "end", "audio"]);
    // The second part of that reply arrives late: it is not played over the customer.
    live.speak(1000);
    await page.waitForTimeout(500);
    await expect(mic(page)).toHaveAttribute("data-voice-state", "listening");
    await said;
  });

  test("P2 to P4: no barge-in over the reply that opens the order review, before the status has reached it (I-474)", async ({ page, request }, info) => {
    const live = await fakeLive(page);
    await openPhone(page, request);
    await page.getByRole("button", { name: "마이크 켜기" }).click();
    await expect(mic(page)).toHaveAttribute("data-voice-state", "ready");
    await enrol(page, live);
    // Live opens the review and reads it out; the customer talks over the readout.
    live.call("다 됐어요. 결제할게요.", "requestCheckout");
    // The reply is under way and the phone cannot hear: one moment, not an invitation to talk (I-492).
    await expect(mic(page)).toHaveAttribute("data-voice-state", "thinking");
    await expect(page.getByText("잠시만요", { exact: true })).toBeVisible();
    // Longer than the line (5.7 s) a second in, so none of it falls after the readout, where the gate hears as usual.
    live.speak(9000);
    await expect(mic(page)).toHaveAttribute("data-voice-state", "speaking");
    await expect(page.getByText("끝나면 말씀하세요", { exact: true })).toBeVisible();
    // A second into the readout: a line said as KIBO begins gets no note (openMic's lost step needs KIBO's frames before
    // it to tell it from risen echo, a known cost).
    await page.waitForTimeout(1000);
    await say(page, "hero-ko");
    const ended = Date.now();
    await expect(mic(page)).toHaveAttribute("data-voice-state", "speaking");
    expect(live.sent()).toEqual(["audio", "end"]);
    // Nothing went up, and the screen says so within about a second of the line's end (I-485).
    await expect(page.getByText("방금 말을 못 들었어요. 제 말이 끝나면 다시 말씀해 주세요.")).toBeVisible({ timeout: 1500 });
    expect(Date.now() - ended).toBeLessThan(1500);
    await check(page, info, "P2-open-lost-line-ko-large");
  });

  test("P3: speech under the customer's level for about 3 s shows the hint to talk closer, not to hold (I-480)", async ({ page, request }, info) => {
    const live = await fakeLive(page);
    await openPhone(page, request);
    await page.getByRole("button", { name: "마이크 켜기" }).click();
    await expect(mic(page)).toHaveAttribute("data-voice-state", "ready");
    await enrol(page, live);
    // Korean words: the phone follows the language the person speaks.
    live.answer("안녕하세요, 오늘은 여기서 먹고 갈게요.");
    // A voice 18 dB under the customer's (speech peaks run several dB over its mean): kept out, and after about 3 s of it the hint.
    await say(page, "hero-ko", -44);
    await expect(page.getByText("잘 안 들려요. 휴대폰 가까이에서 말씀해 주세요.")).toBeVisible();
    expect(live.sent()).toEqual(["audio", "end"]);
    await check(page, info, "P3-open-quiet-hint-ko-large");
  });

  test("P4: a spoken confirm carries what was heard: the customer's own words and Live's transcript", async ({ page, request }, info) => {
    const live = await fakeLive(page);
    const { phone } = await openPhone(page, request);
    await page.getByRole("button", { name: "마이크 켜기" }).click();
    await expect(mic(page)).toHaveAttribute("data-voice-state", "ready");
    // The first turn sets the customer's level; it is not yet "own" (nothing was anchored when it opened).
    await enrol(page, live);
    live.answer("안녕하세요, 오늘은 여기서 먹고 갈게요.");
    await phone("setDineOption", { option: "eat_in" }, { source: "button" });
    await phone("addToCart", { itemId: "cheese_burger", variant: "set", qty: 1, selections: { drink: ["zero_cola"] } });
    await phone("requestCheckout", {});
    await expect(page.locator("[data-phone-screen]")).toHaveAttribute("data-phone-screen", "confirm");
    await expect(mic(page)).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });
    // The pill says what voice does, as on P3 (QA Q3); the mic says it in one line (QA Q7).
    await expect(page.getByRole("status").filter({ hasText: "듣고 있어요…" })).toBeVisible();
    await expect(page.getByText("\"네\"라고 말씀하세요", { exact: true })).toBeVisible();
    await expect(page.getByText("\"네\"라고 말씀하셔도 돼요.")).toHaveCount(0);
    await check(page, info, "P4-open-confirm-ko-large");
    // The order is on screen first at the smallest size with larger text, not pushed down by KIBO's reply (QA Q7).
    await page.setViewportSize({ width: 320, height: 700 });
    await expect(page.locator("#phone-confirm-title")).toBeInViewport();
    await expect(page.getByText("치즈버거 세트").first()).toBeInViewport();

    await say(page, "yes-ko");
    await expect.poll(() => live.sent(), { timeout: 5000 }).toEqual(["audio", "end", "audio", "end"]);
    const confirm = page.waitForRequest((r) => r.url().endsWith("/api/command") && r.postDataJSON()?.type === "confirmCheckout");
    live.call("네.", "confirmCheckout");
    expect((await confirm).postDataJSON().heard).toMatchObject({ own: true, text: "네." });
  });
});

// kibo-59 11-27: a held yes at the review is the customer's whatever a neighbour does after it: after a real hold's
// release the gate stays shut until the reply begins (openMic.ts SHUT_AFTER_HOLD_MS). Gate stretches before the press
// stay in the utterance with their verdicts (REVIEW-1b: one Live activity cannot be split).
test.describe("P4: a held yes with the open microphone (VOICE_INPUT=open)", () => {
  test.use({ locale: "ko-KR", viewport: SMALL[0], isMobile: false, hasTouch: false, extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.217" } });

  async function toReview(page: Page, request: import("@playwright/test").APIRequestContext, port = 3201) {
    const live = await fakeLive(page);
    const { phone } = await openPhone(page, request, "malo", port);
    await page.getByRole("button", { name: "마이크 켜기" }).click();
    await expect(mic(page)).toHaveAttribute("data-voice-state", "ready");
    await enrol(page, live);
    live.answer("안녕하세요, 오늘은 여기서 먹고 갈게요.");
    await phone("setDineOption", { option: "eat_in" }, { source: "button" });
    await phone("addToCart", { itemId: "cheese_burger", variant: "set", qty: 1, selections: { drink: ["zero_cola"] } });
    await phone("requestCheckout", {});
    await expect(page.locator("[data-phone-screen]")).toHaveAttribute("data-phone-screen", "confirm");
    await expect(mic(page)).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });
    live.restart();
    // A spoken yes counts only 1.5 s after the review opened (machine.ts CONFIRM_WAIT_MS); KIBO's reply fills that.
    await page.waitForTimeout(1500);
    return live;
  }
  async function down(page: Page) {
    const box = (await mic(page).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(mic(page)).toHaveAttribute("data-voice-state", "listening");
  }
  /** Live calls confirmCheckout for the held turn: what the phone sends, and that the server took it. */
  async function confirmed(page: Page, live: Awaited<ReturnType<typeof fakeLive>>, heard: string) {
    const sent = page.waitForResponse((r) => r.url().endsWith("/api/command") && r.request().postDataJSON()?.type === "confirmCheckout");
    live.call(heard, "confirmCheckout");
    const res = await sent;
    expect(res.request().postDataJSON().heard).toMatchObject({ own: true, text: heard });
    expect(res.status()).toBe(200);
    await expect(page.locator("[data-phone-screen]")).toHaveAttribute("data-phone-screen", "pay", { timeout: 8000 });
  }

  test("hold the review's mic, say yes, release: own, and the confirm goes through (VOICE_TRACE off: nothing traced)", async ({ page, request }) => {
    // VOICE_TRACE is off on this server: nothing goes to /api/trace.
    const traced: string[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/api/trace")) traced.push(r.url());
    });
    const live = await toReview(page, request);
    await down(page);
    await say(page, "yes-ko");
    await page.mouse.up();
    await expect.poll(() => live.sent(), { timeout: 5000 }).toEqual(["audio", "end", "audio", "end"]);
    await confirmed(page, live, "네, 결제해 주세요.");
    expect(traced).toEqual([]);
  });

  test("a neighbour's babble that opened the gate just before the press stays in the utterance (not the customer's); one just after the release changes nothing", async ({ page, request }) => {
    const live = await toReview(page, request);
    // The neighbour at the customer's level opens the gate; the customer presses while it is open.
    // Left playing past the test's end, which rejects it.
    void say(page, "chat-Puck-ko", -26).catch(() => {});
    await expect.poll(() => live.sent().length, { timeout: 5000 }).toBeGreaterThan(2);
    await down(page);
    await say(page, "yes-ko");
    await page.mouse.up();
    await expect.poll(() => live.sent().at(-1), { timeout: 2000 }).toBe("end");
    const upTo = live.sent().length;
    // The neighbour talks on after the release, and starts again: the gate stays shut until the reply (here 2.5 s
    // later, inside SHUT_AFTER_HOLD_MS), so nothing more goes up.
    void say(page, "chat-Fenrir-ko", -26).catch(() => {});
    await page.waitForTimeout(2500);
    expect(live.sent().length).toBe(upTo);
    // One Live activity carries the neighbour's words from before the press (REVIEW-1b 5): the hold re-anchored the
    // gate, so the stretch it let in at the old level is not the customer's (I-471, as at 540a1f1).
    const confirm = page.waitForRequest((r) => r.url().endsWith("/api/command") && r.postDataJSON()?.type === "confirmCheckout");
    live.call("네, 결제해 주세요.", "confirmCheckout");
    expect((await confirm).postDataJSON().heard).toMatchObject({ own: false, held: false });
  });

  test("a tap, or a hold with no words, does not shut the gate: the customer's yes right after it goes up (REVIEW-1b 1, 3)", async ({ page, request }) => {
    const live = await toReview(page, request);
    for (const ms of [120, 700]) {
      await down(page);
      await page.waitForTimeout(ms);
      await page.mouse.up();
      await expect(mic(page)).not.toHaveAttribute("data-voice-state", "listening");
      const before = live.sent().length;
      await page.waitForTimeout(300);
      await say(page, "yes-ko");
      await expect.poll(() => live.sent().length, { timeout: 5000 }).toBeGreaterThan(before);
      await expect.poll(() => live.sent().at(-1), { timeout: 5000 }).toBe("end");
      live.answer("");
      await expect(mic(page)).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });
    }
  });

  test("a spoken yes refused as not the customer's: the review says to hold and say yes until the customer's next act; a voice opening the gate leaves it (REVIEW-1b 8)", async ({ page, request }, info) => {
    const live = await toReview(page, request);
    // The server's refusal of a voice that is not the customer's (machine.ts CONFIRM_AGAIN), as it answers it.
    await page.route("**/api/command", async (route) => {
      if (route.request().postDataJSON()?.type !== "confirmCheckout") return route.fallback();
      await route.fulfill({ status: 409, json: { ok: false, error: { code: "CONFLICT", message: "That did not sound like a yes from the customer. Ask once whether to pay now." } } });
    });
    await say(page, "yes-ko");
    await expect.poll(() => live.sent().at(-1), { timeout: 5000 }).toBe("end");
    live.call("네, 결제해 주세요.", "confirmCheckout");
    await expect(page.getByText("한 번 더 확인할게요. 버튼을 누른 채 '네'라고 말씀해 주세요.")).toBeVisible();
    // The note is body text (text-xl, 1.25 rem), not a 1 rem secondary line (Q13); this page runs with larger text.
    // Only at the 320px reflow width is it one step smaller, so the review fits (checked by the H checks below).
    const note = page.getByText("한 번 더 확인할게요. 버튼을 누른 채 '네'라고 말씀해 주세요.");
    expect(await note.evaluate((el) => parseFloat(getComputedStyle(el).fontSize) / parseFloat(getComputedStyle(document.documentElement).fontSize))).toBe(1.25);
    // KIBO asks once more and ends its turn; the mic is ready again.
    live.answer("");
    await expect(mic(page)).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });
    await expect(page.getByText("누른 채 \"네\"", { exact: true })).toBeVisible();
    await expect(page.locator("[data-phone-screen]")).toHaveAttribute("data-phone-screen", "confirm");
    await check(page, info, "P4-open-confirm-again-ko-large");
    // Someone talks without a press (the gate opens): the notice and the words stay.
    await say(page, "yes-ko");
    await expect.poll(() => live.sent().at(-1), { timeout: 5000 }).toBe("end");
    await expect(page.getByText("한 번 더 확인할게요. 버튼을 누른 채 '네'라고 말씀해 주세요.")).toBeVisible();
    live.answer("");
    await expect(mic(page)).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });
    await expect(page.getByText("누른 채 \"네\"", { exact: true })).toBeVisible();
    // The customer holds the mic: their act answers it.
    await down(page);
    await expect(page.getByText("한 번 더 확인할게요. 버튼을 누른 채 '네'라고 말씀해 주세요.")).toHaveCount(0);
    await page.mouse.up();
    await expect(page.getByText("\"네\"라고 말씀하세요", { exact: true })).toBeVisible();
  });

  test("the limit of a press, on record: a neighbour's yes while the customer holds and says nothing is own, by construction (the finger is the consent)", async ({ page, request }) => {
    const live = await toReview(page, request);
    await down(page);
    await say(page, "neighbour-yes-ko", -36);
    await page.mouse.up();
    await expect.poll(() => live.sent(), { timeout: 5000 }).toEqual(["audio", "end", "audio", "end"]);
    await confirmed(page, live, "네, 결제해 주세요.");
  });

  // VOICE_CONFIRM=hold (off by default; kibo-59 11-27): at the review only a yes said during a press confirms. The
  // third QA server (port 3202) runs with it on.
  test.describe("VOICE_CONFIRM=hold", () => {
    test.use({ baseURL: "http://localhost:3202" });

    test("the review asks for a held yes from the start; a neighbour's loud yes with the gate open and no press is refused, and the notice shows", async ({ page, request }, info) => {
      // VOICE_TRACE=1 on this server: the phone's voice events go to /api/trace, and the server takes them.
      const traced: { event: string; text?: string; status: Promise<number> }[] = [];
      page.on("request", (r) => {
        if (r.url().endsWith("/api/trace")) traced.push({ ...r.postDataJSON(), status: r.response().then((x) => x?.status() ?? 0) });
      });
      const live = await toReview(page, request, 3202);
      await expect(page.getByText("누른 채 \"네\"", { exact: true })).toBeVisible();
      await check(page, info, "P4-open-confirm-hold-ko-large");
      await say(page, "neighbour-yes-ko", -26);
      await expect.poll(() => live.sent().at(-1), { timeout: 5000 }).toBe("end");
      const sent = page.waitForResponse((r) => r.url().endsWith("/api/command") && r.request().postDataJSON()?.type === "confirmCheckout");
      live.call("네, 결제해 주세요.", "confirmCheckout");
      const res = await sent;
      expect(res.request().postDataJSON().heard).toMatchObject({ own: true, held: false });
      expect(res.status()).toBe(409);
      expect((await res.json()).error.message).toBe("That did not sound like a yes from the customer. Ask once whether to pay now.");
      await expect(page.getByText("한 번 더 확인할게요. 버튼을 누른 채 '네'라고 말씀해 주세요.")).toBeVisible();
      await expect(page.locator("[data-phone-screen]")).toHaveAttribute("data-phone-screen", "confirm");
      await expect.poll(() => traced.map((t) => t.event)).toEqual(expect.arrayContaining(["gate", "user", "notice", "kibo"]));
      expect(traced.find((t) => t.event === "kibo")?.text).toMatch(/^(done|cut by (press|barge|live)) "/);
      // The neighbour's yes at the review: the last gate turn to open.
      expect(traced.findLast((t) => t.event === "gate" && t.text?.startsWith("open"))?.text).toMatch(/^open own=true level=-\d/);
      expect(traced.some((t) => t.event === "gate" && /^close own=true anchor=/.test(t.text ?? ""))).toBe(true);
      expect(traced.find((t) => t.event === "notice" && t.text === "confirmAgain")).toBeTruthy();
      expect(traced.some((t) => t.event === "user" && t.text?.includes("네"))).toBe(true);
      expect(new Set(await Promise.all(traced.map((t) => t.status)))).toEqual(new Set([200]));
    });

    test("the customer's held yes reaches the pay screen", async ({ page, request }) => {
      const traced: string[] = [];
      page.on("request", (r) => {
        if (r.url().endsWith("/api/trace")) traced.push(`${r.postDataJSON().event} ${r.postDataJSON().text ?? ""}`.trim());
      });
      const live = await toReview(page, request, 3202);
      await down(page);
      await say(page, "yes-ko");
      await page.mouse.up();
      await expect.poll(() => live.sent(), { timeout: 5000 }).toEqual(["audio", "end", "audio", "end"]);
      await confirmed(page, live, "네, 결제해 주세요.");
      expect(traced).toEqual(expect.arrayContaining(["press", "release real=true"]));
    });
  });
});

// B2 (kibo-59 11-27): the metro ticket machine (jp_metro) with the open microphone and barge-in, as MALO above; its
// hold-to-talk screens are in assistant.qa.spec.ts ("the metro ticket machine on the phone").
test.describe("the metro ticket machine with the open microphone (VOICE_INPUT=open, barge-in on)", () => {
  test.use({ locale: "ko-KR", viewport: SMALL[0], isMobile: true, hasTouch: true, extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.216" } });
  // 2 x 360 + 180 + 940 = 1,840 yen (data/kiosks/jp_metro.json).
  const HERO_LINES = [
    { itemId: "asakusa", variant: "single", qty: 2, selections: { ticket: ["adult_round"] } },
    { itemId: "asakusa", variant: "single", qty: 1, selections: { ticket: ["child_round"] } },
    { itemId: "day_pass", variant: "single", qty: 1, selections: { passenger: ["adult"] } },
  ];

  test("P2 to P4: listening without a press, a cut over KIBO's reply, the tickets in yen, and a spoken yes that carries what was heard", async ({ page, request }, info) => {
    const live = await fakeLive(page);
    const { phone } = await openPhone(page, request, "jp_metro");
    await page.getByRole("button", { name: "마이크 켜기" }).click();
    await expect(mic(page)).toHaveAttribute("data-voice-state", "ready");
    await expect(page.getByText("듣고 있어요…", { exact: true })).toBeVisible();
    await expect(mic(page)).toHaveAccessibleName(/바로 말씀하세요/);
    await check(page, info, "P2-open-listening-metro-ko-large");
    await enrol(page, live);

    // KIBO answers; the customer talks over it: KIBO stops and the words go up.
    live.speak(8000, "아사쿠사 왕복 승차권을 담았어요.");
    await expect(mic(page)).toHaveAttribute("data-voice-state", "speaking");
    await expect(page.getByText("말씀하시면 멈출게요", { exact: true })).toBeVisible();
    // Barge-in first learns how loud KIBO's echo is (COUPLING_MIN_FRAMES of its voice); until then no voice cuts in.
    await page.waitForTimeout(1500);
    const said = say(page, "hero-ko");
    await expect(mic(page)).toHaveAttribute("data-voice-state", "listening", { timeout: 2000 });
    await expect.poll(() => live.sent()).toEqual(["audio", "end", "audio"]);
    await expect(page.getByText("아사쿠사 왕복 승차권을 담았어요…")).toBeVisible();
    await check(page, info, "P2-open-barge-in-metro-ko-large");
    await said;
    await expect.poll(() => live.sent(), { timeout: 5000 }).toEqual(["audio", "end", "audio", "end"]);
    live.answer("담았어요.");

    for (const line of HERO_LINES) await phone("addToCart", line, { utteranceSeq: 2 });
    await expect(page.locator("body")).toContainText("1,840");
    await phone("requestCheckout", {}, { utteranceSeq: 2 });
    await expect(page.locator("[data-phone-screen]")).toHaveAttribute("data-phone-screen", "confirm");
    await expect(mic(page)).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });
    await expect(page.getByText("\"네\"라고 말씀하세요", { exact: true })).toBeVisible();
    await check(page, info, "P4-open-confirm-metro-ko-large");
    expect(await page.locator("body").innerText()).not.toMatch(/₩|원\b/);
    // Fresh at the smallest size: the title is on screen, not scrolled under the app bar (QA Q7, as MALO's P4).
    await page.setViewportSize({ width: 320, height: 700 });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect(page.locator("#phone-confirm-title")).toBeInViewport({ ratio: 0.99 });

    await say(page, "yes-ko");
    await expect.poll(() => live.sent(), { timeout: 5000 }).toEqual(["audio", "end", "audio", "end", "audio", "end"]);
    const confirm = page.waitForRequest((r) => r.url().endsWith("/api/command") && r.postDataJSON()?.type === "confirmCheckout");
    live.call("네.", "confirmCheckout");
    expect((await confirm).postDataJSON().heard).toMatchObject({ own: true, text: "네." });
  });
});

for (const room of ["quiet", "nearby chatter"] as const) {
  test(`the rail trip reaches the card prompt through spoken checkout in ${room}`, async ({ page, request }) => {
    const live = await fakeLive(page);
    await openPhone(page, request, "jp_transfer");
    const start = page.getByRole("button", { name: /Turn on the microphone|마이크 켜기/ });
    await start.click();

    async function turn(clipName: string, words: string, type: string, args: object = {}, status = 200) {
      await expect(mic(page)).toHaveAttribute("data-voice-state", "ready");
      const endsBefore = live.sent().filter((entry) => entry === "end").length;
      const speech = say(page, clipName, -26);
      if (room === "nearby chatter") {
        await Promise.all([speech, say(page, "chat-Fenrir-ko", -36)]);
      } else {
        await speech;
      }
      await expect.poll(() => live.sent().filter((entry) => entry === "end").length, { timeout: 6000 }).toBeGreaterThan(endsBefore);
      const sent = page.waitForResponse((r) => r.url().endsWith("/api/command") && r.request().postDataJSON()?.type === type);
      live.call(words, type, args);
      const result = await sent;
      expect(result.status(), type).toBe(status);
      if (type === "confirmCheckout") {
        expect(result.request().postDataJSON().heard).toMatchObject({ own: true, text: words });
      }
      live.answer(words);
      return result.json();
    }

    // The real audio drives the microphone and gate. The fake Live supplies the transcript and tools.
    const quote = await turn("rail-order-ko", TRANSFER_UNSPECIFIED.ko, "planRailTrip", {
      destination: "시라나미 공항", adults: 2, children: 1, trip: "round_trip", maxTransfers: 1, allowExpress: false,
    });
    expect(quote.cart).toEqual([]);
    expect(quote.result.railTrip.routeIds).toHaveLength(3);
    const chosen = await turn("rail-cheap-ko", "가장 저렴한 경로로 주세요.", "bookRailRoute", {
      routeId: quote.result.railTrip.routeIds[1], quoteAt: quote.result.railTrip.at,
    });
    expect(chosen.cart.map((line: { qty: number }) => line.qty)).toEqual([2, 1]);
    expect(chosen.total).toBe(2440);
    await turn("rail-pay-ko", "결제할게요.", "requestCheckout");
    await expect(page.locator("[data-phone-screen]")).toHaveAttribute("data-phone-screen", "confirm");
    if (room === "nearby chatter") {
      const mixed = await turn("rail-yes-ko", "네, 결제해 주세요. 점심은 뭐 먹을까?", "confirmCheckout", {}, 409);
      expect(mixed.error.code).toBe("CONFLICT");
      await expect(page.locator("[data-phone-screen]")).toHaveAttribute("data-phone-screen", "confirm");
    }
    await turn("rail-yes-ko", "네, 결제해 주세요.", "confirmCheckout");
    await expect(page.locator("[data-phone-screen]")).toHaveAttribute("data-phone-screen", "pay");
  });
}
