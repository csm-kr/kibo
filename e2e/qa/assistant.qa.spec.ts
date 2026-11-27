import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";
import { pt } from "@/lib/i18n/phone";
import { claim, command, expectPhoneEdgeFaded, hintsCut, lastLineWords, phoneEdge, warmPhone } from "../helpers";
import { PHONE, qaState, type Findings } from "./checks";

// UI QA of the phone screens (docs/UX.md screen map P2–P7, PX) at the phone viewports in docs/UI_QA.md, each with
// the 320px reflow check. States are reached through the real UI and the API (kiosk token from a session created
// here, device token from the phone's own claim), never by calling the model or mocking components.

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 360, height: 800 },
  { width: 430, height: 932 },
  // Reflow width (WCAG 1.4.10): every check, not only the horizontal-scroll one.
  { width: 320, height: 700 },
];

const STRICT = process.env.QA_ALL === "1";

// Its own address: this spec creates many sessions, and on the shared one it hit the 10 a minute limit (R-005, I-068).
test.use({ viewport: VIEWPORTS[0], locale: "en-US", isMobile: true, hasTouch: true, extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.56" } });

test.beforeAll(async ({ browser, request }) => {
  await warmPhone(browser, request);
});

async function check(page: Page, info: TestInfo, state: string, viewports = VIEWPORTS, each?: () => Promise<void>) {
  for (const vp of viewports) {
    await page.setViewportSize(vp);
    await each?.();
    const f: Findings = await qaState(page, info, PHONE, state, { reflow: true });
    expect.soft(f.h, `${state} ${vp.width}x${vp.height}: H failures`).toEqual([]);
    if (STRICT) expect.soft(f.t, `${state} ${vp.width}x${vp.height}: T misses`).toEqual([]);
  }
  await page.setViewportSize(VIEWPORTS[0]);
}

const screenOf = (page: Page) => page.locator("[data-phone-screen]");

/** The cart summary as seen: its text without the screen-reader-only words, and how many lines it takes (#1 9). */
const summaryLook = (page: Page) =>
  page.locator("[data-cart-summary]").evaluate((el) => {
    const tops = new Set<number>();
    let text = "";
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      // Screen-reader-only words sit in a 1px box (sr-only, also from a container query).
      if ((n.parentElement?.getBoundingClientRect().width ?? 0) <= 2) continue;
      text += n.textContent;
      const range = document.createRange();
      range.selectNodeContents(n);
      if (n.textContent?.trim()) for (const r of range.getClientRects()) if (r.width > 0) tops.add(Math.round(r.top));
    }
    return { text: text.trim(), lines: tops.size };
  });

/** A kiosk session from the API and the phone opened on its claim URL. */
async function openPhone(page: Page, request: APIRequestContext, kioskId = "malo") {
  const res = await request.post("/api/session", { data: { kioskId } });
  const created = (await res.json()) as { sessionId: string; claimUrl: string; kioskToken: string };
  await page.goto(created.claimUrl);
  const key = `kibo.phone.${created.sessionId}`;
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), key)).not.toBeNull();
  const deviceToken = (await page.evaluate((k) => localStorage.getItem(k), key)) ?? "";
  const phone = (type: string, args: object, extra: { source?: string; utteranceSeq?: number; cartVersion?: number } = {}) =>
    command(request, deviceToken, { sessionId: created.sessionId, type, args, source: "voice", ...extra });
  const kiosk = (type: string) => command(request, created.kioskToken, { sessionId: created.sessionId, type, source: "touch" });
  return { ...created, deviceToken, phone, kiosk };
}

const cheeseSet = (drink: string, extra: Record<string, string[]> = {}) => ({
  itemId: "cheese_burger",
  variant: "set",
  qty: 1,
  selections: { drink: [drink], ...extra },
});

test("phone path: claim link to order number", async ({ page, request }, info) => {
  const s = await openPhone(page, request);
  // The claim link lands on P1, with the 3 steps in one line (owner 10-17): no intro screen before it.
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "mic");
  await expect(page.getByText("Talk or type your order, and the kiosk fills itself in. You pay at the kiosk.")).toBeVisible();
  // At 320x700 too, the microphone stays on the first screen.
  for (const vp of VIEWPORTS) {
    await page.setViewportSize(vp);
    await expect(page.getByRole("button", { name: "Turn on the microphone" }), `${vp.width}x${vp.height}`).toBeInViewport({ ratio: 1 });
  }
  await page.setViewportSize(VIEWPORTS[0]);
  await check(page, info, "P1-mic-hint");

  await page.getByRole("button", { name: "Type instead" }).click();
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "dine");
  await expect(page.getByRole("textbox", { name: "Type your order" })).toBeFocused();
  // Typing instead of talking: the AI's greeting is the first bubble, as voice would say it, and on P2 it asks the
  // dine question as the kiosk does (owner 10-18, I-420).
  await expect(page.getByText("Hi! Eat here or take out?")).toBeVisible();
  await check(page, info, "P2-dine");

  await page.getByRole("button", { name: "Eat here" }).click();
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");
  await expect(page.getByText("Nothing in your order yet.")).toBeVisible();
  await check(page, info, "P3-empty");

  await s.phone("addToCart", cheeseSet("zero_cola", { ingredients: ["no_pickles"] }), { utteranceSeq: 1 });
  await s.phone("addToCart", cheeseSet("cider"), { utteranceSeq: 1 });
  await expect(page.getByRole("region", { name: "Your order" }).locator("li")).toHaveCount(2);
  await check(page, info, "P3-two-lines");

  await s.phone("offerChoices", {
    templateId: "pick_item",
    choices: [
      { kind: "item", id: "bulgogi_burger" },
      { kind: "item", id: "double_cheese_burger" },
      { kind: "item", id: "classic_burger" },
    ],
  });
  await expect(page.getByRole("heading", { name: "Which one would you like?" })).toBeVisible();
  await check(page, info, "P3-choices");

  // The dessert offer: prices from menu data and a [No thanks] (14-final:1).
  await s.phone("offerChoices", { templateId: "upsell", choices: [{ kind: "item", id: "soft_cone" }, { kind: "item", id: "apple_pie" }] });
  await expect(page.getByRole("button", { name: "No thanks" })).toBeVisible();
  await check(page, info, "P3-upsell");

  // /api/chat answers with its real rate-limit reply here, so the check never reaches the model.
  await page.route("**/api/chat", (route) =>
    route.fulfill({
      status: 429,
      json: { ok: false, error: { code: "RATE_LIMITED", message: "Too many requests." } },
    }),
  );
  await page.getByRole("button", { name: "Make both fries large." }).click();
  await expect(page.getByText(/^Too many requests\. Please try again in a moment\./)).toBeVisible();
  await check(page, info, "P3-error");
  await page.unroute("**/api/chat");

  const checkout = await s.phone("requestCheckout", {}, { utteranceSeq: 2 });
  await expect(page.getByRole("heading", { name: "Please check your order" })).toBeVisible();
  expect(checkout.status).toBe("confirming");
  // The text field opened on P1 ([Type instead]) stays open for the order (UX C3); close it for P4's own look.
  await expect(page.getByRole("textbox", { name: "Type your order" })).toBeVisible();
  await page.getByRole("button", { name: "Hide keyboard", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Type your order" })).toHaveCount(0);
  // The total and the whole [Yes, pay now] at every phone size, 320×700 included (I-134, R-009).
  await check(page, info, "P4-confirm", VIEWPORTS, async () => {
    await expect(page.getByRole("button", { name: "Yes, pay now" })).toBeInViewport({ ratio: 1 });
    await expect(page.getByText("Total", { exact: true })).toBeInViewport({ ratio: 1 });
  });

  // [Type] brings the text input forward on P4 for a typed "yes".
  await page.getByRole("button", { name: "Type", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Type your order" })).toBeFocused();
  await check(page, info, "P4-confirm-typing", [VIEWPORTS[0], VIEWPORTS[3]], async () => {
    await expect(page.getByRole("button", { name: "Yes, pay now" })).toBeInViewport({ ratio: 1 });
  });

  await page.getByRole("button", { name: "Yes, pay now" }).click();
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "pay");
  await check(page, info, "P5-pay");
  // kibo-fd's tidy table row 5: "Insert your card into the / kiosk" left one word alone at 360.
  await page.setViewportSize(VIEWPORTS[1]);
  expect(await lastLineWords(page.getByRole("heading", { name: "Insert your card into the kiosk" }))).not.toHaveLength(1);

  await s.kiosk("cardAction");
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "done");
  await check(page, info, "P6-done");
});

test("P-lang: the language picker, then the phone with the AI in Japanese (14-final:4)", async ({ page, request }, info) => {
  const s = await openPhone(page, request);
  await page.getByRole("button", { name: "Type instead" }).click();
  await page.getByRole("button", { name: "Eat here" }).click();
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");

  await page.getByRole("button", { name: "Language and text size: English" }).click();
  const picker = page.getByRole("dialog", { name: "Language and text size" });
  await expect(picker.getByRole("button", { name: /^English/ })).toBeFocused();
  await check(page, info, "P-lang-picker");

  await picker.getByRole("button", { name: /^日本語/ }).click();
  await expect(picker).toHaveCount(0);
  await expect(page.locator("[data-ai-language]")).toHaveAttribute("data-ai-language", "ja");
  // The screens stay English; the cart shows the kiosk's Korean name with the English one under it.
  await s.phone("addToCart", cheeseSet("zero_cola"), { utteranceSeq: 1 });
  const order = page.getByRole("region", { name: "Your order" });
  await expect(order.getByText("치즈버거 세트", { exact: true })).toBeVisible();
  await expect(order.getByText("Cheeseburger set", { exact: true })).toBeVisible();
  await check(page, info, "P3-ja", [VIEWPORTS[0], VIEWPORTS[3]]);

  await s.phone("requestCheckout", {}, { utteranceSeq: 2 });
  await page.getByRole("button", { name: "Hide keyboard", exact: true }).click();
  await check(page, info, "P4-confirm-ja", [VIEWPORTS[0], VIEWPORTS[3]], async () => {
    await expect(page.getByRole("button", { name: "はい、支払います" })).toBeInViewport({ ratio: 1 });
  });
  await page.getByRole("button", { name: "はい、支払います" }).click();
  await expect(page.getByRole("heading", { name: "キオスクにカードを入れてください" })).toBeVisible();
  await check(page, info, "P5-pay-ja", [VIEWPORTS[0]]);
});

/**
 * The phone's prepared greeting cannot be had (src/lib/voice/greetingClip.ts): voice starts as it did before 11-26,
 * with Live asked to say the greeting. The fake Lives below start this way unless told otherwise, so their tests
 * keep covering that path; "the first hello" covers the clip.
 */
const noGreetingClip = (page: Page) => page.route("**/audio/greeting/**", (route) => route.fulfill({ status: 404 }));

/**
 * Stands in for Gemini Live with no network: the token route answers, and the socket answers the setup message
 * with setupComplete, which is all "Listening…" needs. Returns a function that releases the held token reply.
 */
async function fakeLive(page: Page) {
  await noGreetingClip(page);
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/api/live-token", async (route) => {
    await held;
    await route.fulfill({
      json: { ok: true, token: "fake", model: "gemini-3.8-live", expiresAt: Date.now() + 180_000, voiceSeconds: 600 },
    });
  });
  await page.routeWebSocket(/generativelanguage\.googleapis\.com/, (ws) => {
    let setup = false;
    ws.onMessage(() => {
      if (setup) return;
      setup = true;
      ws.send(JSON.stringify({ setupComplete: {} }));
    });
  });
  return release;
}

const micButton = (page: Page) => page.locator("[data-voice-state]");

/** The mic button: ≥ 88px tall with its state in words (docs/UI_QA.md "Phone targets"), and a ≥ 2px focus ring. */
async function checkMicButton(page: Page, label: RegExp) {
  const mic = micButton(page);
  await expect(mic).toHaveAccessibleName(label);
  expect((await mic.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(88);
  // Reach it by keyboard, so :focus-visible applies as it would for a keyboard user.
  await mic.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(mic).toBeFocused();
  const outline = await mic.evaluate((el) => parseFloat(getComputedStyle(el).outlineWidth));
  expect(outline).toBeGreaterThanOrEqual(2);
}

const pulseRunning = (page: Page) =>
  page.evaluate(() => document.getAnimations().some((a) => a instanceof CSSAnimation && a.animationName === "kibo-listen" && a.playState === "running"));

/** Puts the pointer on the mic and holds it down. */
async function holdMic(page: Page) {
  const box = (await micButton(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
}

test("P1 to P3 by voice: connecting, ready, listening only while the mic is held", async ({ page, request }, info) => {
  const release = await fakeLive(page);
  await openPhone(page, request);
  await page.getByRole("button", { name: "Turn on the microphone" }).click();
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "dine");
  await expect(micButton(page)).toHaveAttribute("data-voice-state", "connecting");
  await checkMicButton(page, /Connecting…/);
  await check(page, info, "P2-mic-connecting");

  release();
  // "Thinking" while the AI's greeting is on its way; this fake Live never sends one, so the mic goes on to waiting.
  await expect(micButton(page)).toHaveAttribute("data-voice-state", "thinking");
  await page.getByRole("button", { name: "Eat here" }).click();
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");
  await expect(micButton(page)).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });
  // Connected, the mic waits for a hold: its words say so, and nothing pulses.
  await checkMicButton(page, /Hold to talk/);
  expect(await pulseRunning(page)).toBe(false);
  await check(page, info, "P3-mic-ready");

  // Hold to talk (I-431): listening only while the mic is held.
  await holdMic(page);
  await expect(micButton(page)).toHaveAttribute("data-voice-state", "listening");
  await expect(micButton(page)).toHaveAccessibleName(/Listening….*Release to send/);
  // The pulse runs only while listening, and not at all with reduced motion (checks.ts makes that an H rule too).
  expect(await pulseRunning(page)).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await pulseRunning(page)).toBe(false);
  await page.emulateMedia({ reducedMotion: null });
  await check(page, info, "P3-listening");
  // The check's tab walk took the focus away, which lets go of the mic like lifting the finger.
  await page.mouse.up();
  await expect(micButton(page)).not.toHaveAttribute("data-voice-state", "listening");
  await expect(micButton(page)).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });

  // Letting go sends what was said: "Thinking…" until the AI answers.
  await holdMic(page);
  await expect(micButton(page)).toHaveAttribute("data-voice-state", "listening");
  await page.waitForTimeout(600);
  await page.mouse.up();
  await expect(micButton(page)).toHaveAttribute("data-voice-state", "thinking");
  expect(await pulseRunning(page)).toBe(false);
  // This fake Live never answers: the mic goes back to waiting instead of staying on "Thinking…".
  await expect(micButton(page)).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });

  // A tap is not a hold: one line says what to do.
  await micButton(page).click();
  await expect(page.getByText("Keep holding the button while you talk.")).toBeVisible();
  await expect(micButton(page)).toHaveAttribute("data-voice-state", "ready");
  await check(page, info, "P3-mic-tap-hint");

  // By keyboard: Space held down talks.
  await micButton(page).focus();
  await page.keyboard.down("Space");
  await expect(micButton(page)).toHaveAttribute("data-voice-state", "listening");
  await expect(page.getByText("Keep holding the button while you talk.")).toHaveCount(0);
  await page.waitForTimeout(500);
  await page.keyboard.up("Space");
  await expect(micButton(page)).not.toHaveAttribute("data-voice-state", "listening");
});

test.describe("with a finger", () => {
  test.use({ hasTouch: true });

  test("P3: a long press holds the mic until the finger lifts", async ({ page, request }) => {
    const release = await fakeLive(page);
    await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).tap();
    release();
    await page.getByRole("button", { name: "Eat here" }).tap();
    await expect(micButton(page)).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });

    const box = (await micButton(page).boundingBox())!;
    const point = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await expect(micButton(page)).toHaveAttribute("data-voice-state", "listening");
    // Longer than the browser's long-press: no menu, no text selection, and the hold goes on.
    await page.waitForTimeout(1200);
    await expect(micButton(page)).toHaveAttribute("data-voice-state", "listening");
    expect(await page.evaluate(() => String(getSelection()))).toBe("");
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    // The lift sends what was said and is not a tap: "Thinking…", no hint.
    await expect(micButton(page)).toHaveAttribute("data-voice-state", "thinking");
    await expect(page.getByText("Keep holding the button while you talk.")).toHaveCount(0);
  });
});

// R-019: the mic's words in each state (tap to start, hold to talk, release to send), in English and every AI-only
// language, at the narrowest phone with larger text.
test("P3: the mic's words fit at 320 wide with larger text in every language", async ({ browser, request }, info) => {
  // One session for all the languages: each new session counts against the address's limit.
  const ctx = await browser.newContext({
    viewport: { width: 320, height: 700 },
    locale: "en-US",
    isMobile: true,
    hasTouch: true,
    extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.61" },
  });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem("kibo.phone.largeText", "on"));
  (await fakeLive(page))();
  await openPhone(page, request);
  await page.getByRole("button", { name: "Type instead" }).click();
  await page.getByRole("button", { name: "Eat here" }).click();
  const mic = micButton(page);
  const bad: string[] = [];
  for (const lang of ["en", "ja", "zh", "es", "vi", "fr", "th", "id"]) {
    await page.evaluate((l) => (l === "en" ? localStorage.removeItem("kibo.phone.aiLang") : localStorage.setItem("kibo.phone.aiLang", l)), lang);
    await page.reload();
    await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");
    await expect(mic).toHaveAttribute("data-voice-state", "off");
    const hide = page.getByRole("button", { name: "Hide keyboard", exact: true });
    if (await hide.isVisible()) await hide.click();
    const measure = async (state: string) => {
      const m = await mic.evaluate((el) => {
        const label = el.lastElementChild!.lastElementChild!;
        const range = document.createRange();
        range.selectNodeContents(label);
        const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
        return {
          text: label.textContent,
          lang: label.getAttribute("lang"),
          lines,
          pageFits: document.documentElement.scrollWidth <= window.innerWidth,
          sidesFit: [...el.parentElement!.children].every((c) => c.scrollWidth <= c.clientWidth + 1),
        };
      });
      if ((m.lang ?? "en") !== lang || m.lines > 2 || !m.pageFits || !m.sidesFit) bad.push(`${lang} ${state}: ${JSON.stringify(m)}`);
      await page.screenshot({ path: info.outputPath(`mic-${lang}-${state}.png`) });
    };
    await measure("off");
    await mic.click();
    await expect(mic).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });
    await measure("ready");
    await holdMic(page);
    await expect(mic).toHaveAttribute("data-voice-state", "listening");
    await measure("listening");
    await page.mouse.up();
  }
  expect(bad).toEqual([]);
  await ctx.close();
});

test("P3: voice gives way to text when it is busy", async ({ page, request }, info) => {
  await page.route("**/api/live-token", (route) =>
    route.fulfill({
      status: 429,
      json: { ok: false, error: { code: "RATE_LIMITED", message: "Voice is busy right now. Please type instead." } },
    }),
  );
  await openPhone(page, request);
  await page.getByRole("button", { name: "Type instead" }).click();
  await page.getByRole("button", { name: "Eat here" }).click();
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");

  await micButton(page).click();
  await expect(page.getByText("Voice is busy right now. Please type instead.")).toBeVisible();
  await expect(micButton(page)).toHaveAttribute("data-voice-state", "error");
  const input = page.getByRole("textbox", { name: "Type your order" });
  await expect(input).toBeFocused();
  await expect(input).toBeEnabled();
  await check(page, info, "P3-voice-fallback");
});

/** A fake Live the test can speak through: `say()` plays 3 s of (silent) AI voice, `done()` ends the AI's turn. */
async function talkingLive(page: Page) {
  let socket: { send(m: string): void; close(): void } | null = null;
  let ends = 0;
  await page.route("**/api/live-token", (route) =>
    route.fulfill({ json: { ok: true, token: "fake", model: "gemini-3.8-live", expiresAt: Date.now() + 180_000, voiceSeconds: 600 } }),
  );
  await page.routeWebSocket(/generativelanguage\.googleapis\.com/, (ws) => {
    let setup = false;
    ws.onMessage((m) => {
      if (String(m).includes("audioStreamEnd")) ends++;
      if (setup) return;
      setup = true;
      socket = ws;
      ws.send(JSON.stringify({ setupComplete: {} }));
    });
  });
  const voice = Buffer.alloc(3 * 24000 * 2).toString("base64");
  return {
    /** How often the phone told Live that a hold's audio ended. */
    ends: () => ends,
    drop: () => socket!.close(),
    say: () => socket!.send(JSON.stringify({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: voice } }] } } })),
    done: () => socket!.send(JSON.stringify({ serverContent: { turnComplete: true } })),
  };
}

// R-035: every state here must end without the model's help or on the next thing it sends.
test("P3 and P4: the mic pressed while the AI speaks, and the AI answering while the mic is held", async ({ page, request }) => {
  const live = await talkingLive(page);
  const s = await openPhone(page, request);
  await page.getByRole("button", { name: "Type instead" }).click();
  await page.getByRole("button", { name: "Eat here" }).click();
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");
  const mic = micButton(page);
  await mic.click();
  await expect(mic).toHaveAttribute("data-voice-state", "ready");

  // While ordering, a press stops the AI at once (the person comes first) ...
  live.say();
  await expect(mic).toHaveAttribute("data-voice-state", "speaking");
  await holdMic(page);
  await expect(mic).toHaveAttribute("data-voice-state", "listening");
  await page.waitForTimeout(600);
  await page.mouse.up();
  // ... and after the release the cut-off reply is still under way: "Thinking…", never a stuck "Listening…".
  await expect(mic).toHaveAttribute("data-voice-state", "thinking");
  live.done();
  await expect(mic).toHaveAttribute("data-voice-state", "ready");

  // The AI answers while the mic is still held (it heard a pause): the hold is over and the answer plays.
  await holdMic(page);
  await expect(mic).toHaveAttribute("data-voice-state", "listening");
  live.say();
  await expect(mic).toHaveAttribute("data-voice-state", "speaking");
  await page.mouse.up();
  await expect(mic).toHaveAttribute("data-voice-state", "speaking");
  await expect(page.getByText("Keep holding the button while you talk.")).toHaveCount(0);
  live.done();
  await expect(mic).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });

  // A second hold begun before the first one's answer: when the answer starts, the hold ends and Live is told so,
  // or the half sentence would stay open.
  await holdMic(page);
  await page.waitForTimeout(600);
  await page.mouse.up();
  await expect(mic).toHaveAttribute("data-voice-state", "thinking");
  const before = live.ends();
  await holdMic(page);
  await expect(mic).toHaveAttribute("data-voice-state", "listening");
  await page.waitForTimeout(300);
  live.say();
  await expect(mic).toHaveAttribute("data-voice-state", "speaking");
  await expect.poll(() => live.ends()).toBe(before + 1);
  await page.mouse.up();
  live.done();
  await expect(mic).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });

  // On the order review a press does not stop the AI: the hold starts to send when it has finished.
  await s.phone("addToCart", cheeseSet("cola"), { utteranceSeq: 1 });
  expect((await s.phone("requestCheckout", {}, { utteranceSeq: 2 })).status).toBe("confirming");
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "confirm");
  await expect(mic).toHaveAccessibleName(/Hold to talk/);
  live.say();
  await expect(mic).toHaveAttribute("data-voice-state", "speaking");
  await holdMic(page);
  await page.waitForTimeout(600);
  await expect(mic).toHaveAttribute("data-voice-state", "speaking");
  live.done();
  await expect(mic).toHaveAttribute("data-voice-state", "listening", { timeout: 8000 });
  await page.mouse.up();
  await expect(mic).not.toHaveAttribute("data-voice-state", "listening");
});

test("P3: the connection drops while the mic is held: the hold ends with a hint, letting go does not turn voice off", async ({ page, request }) => {
  const live = await talkingLive(page);
  await openPhone(page, request);
  await page.getByRole("button", { name: "Type instead" }).click();
  await page.getByRole("button", { name: "Eat here" }).click();
  const mic = micButton(page);
  await mic.click();
  await expect(mic).toHaveAttribute("data-voice-state", "ready");

  await holdMic(page);
  await expect(mic).toHaveAttribute("data-voice-state", "listening");
  live.drop();
  await expect(mic).toHaveAttribute("data-voice-state", "reconnecting");
  await expect(mic).toHaveAccessibleName(/Reconnecting….*Hold to talk/);
  // Part of the sentence went up on the lost connection, so the rest is not sent: the screen asks for it again.
  await expect(page.getByText("I missed that. Hold the button and say it again.")).toBeVisible();
  // The lift is the end of a hold, not a tap that cancels.
  await page.mouse.up();
  await expect(mic).not.toHaveAttribute("data-voice-state", "off");
  await expect(mic).toHaveAttribute("data-voice-state", "ready", { timeout: 15_000 });

  // A press while it reconnects listens at once: what is said waits for the connection (I-439).
  live.drop();
  await expect(mic).toHaveAttribute("data-voice-state", "reconnecting");
  await holdMic(page);
  await expect(mic).toHaveAttribute("data-voice-state", "listening");
  await expect(page.getByText("I missed that. Hold the button and say it again.")).toHaveCount(0);
  await page.waitForTimeout(600);
  await page.mouse.up();
  await expect(mic).not.toHaveAttribute("data-voice-state", "off");
  // The sentence goes up with its end signal once the connection is back.
  await expect.poll(() => live.ends(), { timeout: 15_000 }).toBe(1);
});

/**
 * A fake Live that keeps what the phone sent, in order: "greeting" (Live is asked to greet), "said" (Live is told
 * what the phone's own greeting said), "audio" (a run of microphone frames) and "end" (the end of a hold's audio).
 * The token waits for `open()`, so the phone stays on "Connecting…" until then. `clip`: the phone's prepared
 * greeting is there.
 */
async function recordingLive(page: Page, opts: { clip?: boolean | "slow"; failFirstToken?: boolean } = {}) {
  if (!opts.clip) await noGreetingClip(page);
  // "slow": every clip request waits for `clipArrives()`, as on a slow network, from the page's own preload on.
  let clipArrives = () => {};
  const clipHeld = new Promise<void>((r) => (clipArrives = r));
  if (opts.clip === "slow")
    await page.route("**/audio/greeting/**", async (route) => {
      await clipHeld;
      await route.continue();
    });
  const greetings: string[] = [];
  let socket: { send(m: string): void; close(): void } | null = null;
  let open = () => {};
  const held = new Promise<void>((r) => (open = r));
  const sent: string[] = [];
  let frames = 0;
  let tokens = 0;
  let closed = 0;
  let connected = false;
  const note = (what: string) => {
    if (sent.at(-1) !== what) sent.push(what);
  };
  await page.route("**/api/live-token", async (route) => {
    tokens++;
    // "failFirstToken": the first voice start fails upstream after a moment, with the clip already playing.
    if (opts.failFirstToken && tokens === 1) {
      await new Promise((r) => setTimeout(r, 1000));
      return route.fulfill({ status: 502, json: { ok: false, error: { code: "UPSTREAM", message: "The assistant is not available right now." } } });
    }
    await held;
    await route.fulfill({ json: { ok: true, token: "fake", model: "gemini-3.8-live", expiresAt: Date.now() + 180_000, voiceSeconds: 600 } });
  });
  await page.routeWebSocket(/generativelanguage\.googleapis\.com/, (ws) => {
    let setup = false;
    ws.onClose(() => void closed++);
    ws.onMessage((m) => {
      const text = String(m);
      if (!setup) {
        setup = true;
        socket = ws;
        connected = true;
        return ws.send(JSON.stringify({ setupComplete: {} }));
      }
      if (text.includes("audioStreamEnd")) note("end");
      else if (text.includes("realtimeInput")) {
        frames++;
        note("audio");
      } else if (text.includes("Greeting from the phone")) {
        note("greeting");
        greetings.push(text);
      }
      else if (text.includes('"role":"model"')) note("said");
    });
  });
  const voice = Buffer.alloc(3 * 24000 * 2).toString("base64");
  return {
    open: () => open(),
    clipArrives: () => clipArrives(),
    /** What Live was asked to greet with, as sent. */
    greetings: () => greetings,
    /** Live drops the connection (a retry: the phone reconnects). */
    drop: () => socket!.close(),
    sent: () => sent,
    frames: () => frames,
    /** Requests for a voice start, and connections the phone closed. */
    tokens: () => tokens,
    closed: () => closed,
    /** Live has answered the setup: the connection is open. */
    connected: () => connected,
    say: () => socket!.send(JSON.stringify({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: voice } }] } } })),
    interrupted: () => socket!.send(JSON.stringify({ serverContent: { interrupted: true } })),
  };
}

// 11-26: tap on the mic to the first hello took a median 3.8 s on production (mentoring, 11-20). The phone now says
// the greeting itself from a prepared clip while Live connects, and the connection starts with the tap.
test.describe("the first hello", () => {
  // Its own address for the per-IP session limit (R-005).
  test.use({ extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.143" } });

  test("P2: the phone says the greeting at once, before the connection; Live is told and not asked; a page view asks for no voice start", async ({ page, request }, info) => {
    const live = await recordingLive(page, { clip: true });
    const clip = page.waitForResponse((r) => r.url().endsWith("/audio/greeting/greetingDine-en.mp3") && r.ok());
    await openPhone(page, request);
    // The page is open: the clip is ready, and nothing that counts as a voice start was asked for (I-442, I-148).
    await clip;
    await page.waitForTimeout(1000);
    expect(live.tokens()).toBe(0);

    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    const mic = micButton(page);
    // No connection yet (the token is held), and the greeting is already heard.
    await expect(mic).toHaveAttribute("data-voice-state", "speaking");
    await expect(mic).toHaveAccessibleName(/Speaking….*Hold to talk/);
    expect(live.tokens()).toBe(1);
    expect(live.sent()).toEqual([]);
    await check(page, info, "P2-mic-greeting", [VIEWPORTS[0]]);

    live.open();
    // Live learns what was said, as its own turn; it is never asked to greet, so the line is not heard twice.
    await expect.poll(() => live.sent()).toEqual(["said"]);
    // When the clip has ended the mic waits for a hold; nothing waits for an answer from Live ("Thinking…").
    await expect(mic).toHaveAttribute("data-voice-state", "ready", { timeout: 10_000 });
    expect(live.sent()).toEqual(["said"]);
    // The line is in the conversation once, as Live's own greeting would be.
    await page.getByRole("button", { name: "Eat here" }).click();
    await expect(page.getByText("Hi! Eat here or take out? Hold the mic button while you talk.")).toHaveCount(1);
  });

  test("P2: a hold cuts the phone's greeting off: the sentence waits and goes up after what the phone said", async ({ page, request }) => {
    const live = await recordingLive(page, { clip: true });
    await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    const mic = micButton(page);
    await expect(mic).toHaveAttribute("data-voice-state", "speaking");
    await holdMic(page);
    // The person comes first: the greeting stops, the mic listens.
    await expect(mic).toHaveAttribute("data-voice-state", "listening");
    await page.waitForTimeout(1000);
    await page.mouse.up();
    await expect(mic).toHaveAttribute("data-voice-state", "connecting");
    expect(live.sent()).toEqual([]);

    live.open();
    await expect.poll(() => live.sent()).toEqual(["said", "audio", "end"]);
    await expect(mic).toHaveAttribute("data-voice-state", "thinking");
    await expect(mic).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });
  });

  test("P2: a hold during the phone's greeting with Live already connected: the greeting stops, the words go up, and Live's answer is heard", async ({ page, request }) => {
    const live = await recordingLive(page, { clip: true });
    live.open();
    await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    const mic = micButton(page);
    await expect(mic).toHaveAttribute("data-voice-state", "speaking");
    // Connected under the greeting, which still plays (3.8 s).
    await expect.poll(() => live.sent()).toEqual(["said"]);
    await expect(mic).toHaveAttribute("data-voice-state", "speaking");
    await holdMic(page);
    // The person comes first: the greeting stops and what is said goes up at once, not muted as under the AI's voice.
    await expect(mic).toHaveAttribute("data-voice-state", "listening");
    await expect.poll(() => live.sent()).toEqual(["said", "audio"]);
    await page.waitForTimeout(1000);
    await page.mouse.up();
    await expect.poll(() => live.sent()).toEqual(["said", "audio", "end"]);
    await expect(mic).toHaveAttribute("data-voice-state", "thinking");
    // Live's answer to those words is played: nothing took the cut-off greeting for a reply of Live's to drop.
    live.say();
    await expect(mic).toHaveAttribute("data-voice-state", "speaking");
  });

  test("P2: the connection opens before the microphone does: Live hears nothing until the microphone is open, then what the phone said, and never greets", async ({ page, request }) => {
    const live = await recordingLive(page, { clip: true });
    live.open();
    // The microphone was allowed on an earlier visit and takes a while to open, as on a phone.
    await page.addInitScript(() => {
      const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (c) => {
        await new Promise((r) => setTimeout(r, 3000));
        return open(c);
      };
      Object.defineProperty(navigator, "permissions", { value: { query: async () => ({ state: "granted" }) } });
    });
    await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    const mic = micButton(page);
    // The tap asked for its one voice start and the connection is open, under the greeting; no hold counts yet.
    await expect.poll(() => live.connected()).toBe(true);
    expect(live.tokens()).toBe(1);
    await expect(mic).toHaveAttribute("data-voice-state", "starting");
    await page.waitForTimeout(500);
    expect(live.sent()).toEqual([]);
    // The microphone opens: Live is told what the phone said, once, and is never asked to greet.
    await expect.poll(() => live.sent(), { timeout: 10_000 }).toEqual(["said"]);
    await expect(mic).toHaveAttribute("data-voice-state", "ready", { timeout: 10_000 });
    expect(live.sent()).toEqual(["said"]);
  });

  test("P1: the browser asks about the microphone and the person refuses: voice ends and no voice start was spent", async ({ page, request }) => {
    const live = await recordingLive(page, { clip: true });
    live.open();
    // The browser asks, and the person says no after a while.
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        await new Promise((r) => setTimeout(r, 1500));
        throw new DOMException("denied", "NotAllowedError");
      };
      Object.defineProperty(navigator, "permissions", { value: { query: async () => ({ state: "prompt" }) } });
    });
    await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    await expect(page.getByText("The microphone isn't available. Please type instead.")).toBeVisible();
    await page.waitForTimeout(500);
    // Until the browser's question is answered nothing is asked of the server: a refusal costs none of the order's
    // 6 voice starts or the address's 24 a day (I-148), and the phone has said nothing.
    expect(live.tokens()).toBe(0);
    expect(live.closed()).toBe(0);
    expect(live.sent()).toEqual([]);
    await expect(page.getByText("Hi! Eat here or take out? Hold the mic button while you talk.")).toHaveCount(0);
  });

  test("P1: the microphone was allowed before but cannot be opened: voice ends, and the connection the tap began is closed", async ({ page, request }) => {
    const live = await recordingLive(page, { clip: true });
    live.open();
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        await new Promise((r) => setTimeout(r, 1500));
        throw new DOMException("in use", "NotReadableError");
      };
      Object.defineProperty(navigator, "permissions", { value: { query: async () => ({ state: "granted" }) } });
    });
    await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    await expect(page.getByText("The microphone isn't available. Please type instead.")).toBeVisible();
    // The tap asked for its one voice start, since the browser would not ask; the connection does not stay open,
    // and Live was told nothing.
    expect(live.tokens()).toBe(1);
    await expect.poll(() => live.closed()).toBe(1);
    expect(live.sent()).toEqual([]);
  });
});

// The review of the first hello (11-27): a clip that comes late, a retry under it, and a tap that answers it.
test.describe("the first hello, late or cut short", () => {
  // Its own address for the per-IP session limit (R-005).
  test.use({ extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.144" } });

  /** Counts stopped audio sources on the page: the phone's clip cut off shows here. */
  const countStops = (page: Page) =>
    page.addInitScript(() => {
      const w = window as unknown as { __stops: number };
      w.__stops = 0;
      const stop = AudioBufferSourceNode.prototype.stop;
      AudioBufferSourceNode.prototype.stop = function (this: AudioBufferSourceNode, when?: number) {
        w.__stops++;
        return stop.call(this, when);
      };
    });
  const stops = (page: Page) => page.evaluate(() => (window as unknown as { __stops: number }).__stops);
  const DINE_LINE = "Hi! Eat here or take out? Hold the mic button while you talk.";

  test("P2: a slow clip that arrives under a hold is not played, and Live is not asked to greet: only the words go up", async ({ page, request }) => {
    const live = await recordingLive(page, { clip: "slow" });
    live.open();
    await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    const mic = micButton(page);
    await expect.poll(() => live.connected()).toBe(true);
    await expect(mic).not.toHaveAttribute("data-voice-state", "starting");
    await holdMic(page);
    await expect(mic).toHaveAttribute("data-voice-state", "listening");
    live.clipArrives();
    await page.waitForTimeout(1000);
    await page.mouse.up();
    await expect.poll(() => live.sent()).toEqual(["audio", "end"]);
    await page.waitForTimeout(1500);
    expect(live.sent()).toEqual(["audio", "end"]);
    await expect(mic).not.toHaveAttribute("data-voice-state", "speaking");
    await expect(page.getByText(DINE_LINE)).toHaveCount(0);
  });

  test("P2: a slow clip that arrives after the person spoke is not played after their words, and Live is not asked to greet", async ({ page, request }) => {
    const live = await recordingLive(page, { clip: "slow" });
    live.open();
    await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    const mic = micButton(page);
    await expect.poll(() => live.connected()).toBe(true);
    await expect(mic).not.toHaveAttribute("data-voice-state", "starting");
    await holdMic(page);
    await page.waitForTimeout(1000);
    await page.mouse.up();
    await expect.poll(() => live.sent()).toEqual(["audio", "end"]);
    live.clipArrives();
    await page.waitForTimeout(1500);
    expect(live.sent()).toEqual(["audio", "end"]);
    await expect(mic).not.toHaveAttribute("data-voice-state", "speaking");
    await expect(page.getByText(DINE_LINE)).toHaveCount(0);
  });

  test("P2: a dine option tapped while the clip is still on its way: the dine question's clip is not played, and Live greets with the line for the new screen", async ({ page, request }) => {
    const live = await recordingLive(page, { clip: "slow" });
    live.open();
    await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    await expect.poll(() => live.connected()).toBe(true);
    await page.getByRole("button", { name: "Eat here" }).click();
    await expect(screenOf(page)).not.toHaveAttribute("data-phone-screen", "dine");
    live.clipArrives();
    await expect.poll(() => live.sent()).toContain("greeting");
    expect(live.sent()).not.toContain("said");
    expect(live.greetings().join(" ")).toContain("Hi! What would you like?");
    expect(live.greetings().join(" ")).not.toContain("Eat here or take out?");
  });

  test("P2: Live's connection is retried while the phone's clip plays: the clip goes on to its end", async ({ page, request }) => {
    await countStops(page);
    const live = await recordingLive(page, { clip: true });
    live.open();
    await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    const mic = micButton(page);
    await expect(mic).toHaveAttribute("data-voice-state", "speaking");
    await expect.poll(() => live.sent()).toEqual(["said"]);
    live.drop();
    await expect.poll(() => live.tokens()).toBe(2);
    expect(await stops(page)).toBe(0);
    await expect(mic).toHaveAttribute("data-voice-state", "speaking");
    await expect(mic).toHaveAttribute("data-voice-state", "ready", { timeout: 10_000 });
    expect(await stops(page)).toBe(0);
  });

  test("P2: the first voice start fails while the clip plays: the next one says the greeting again, shown once, and Live is told", async ({ page, request }) => {
    const live = await recordingLive(page, { clip: true, failFirstToken: true });
    live.open();
    await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    const mic = micButton(page);
    await expect(mic).toHaveAttribute("data-voice-state", "speaking");
    await expect(mic).toHaveAttribute("data-voice-state", "error", { timeout: 5000 });
    await expect(page.getByText(DINE_LINE)).toHaveCount(1);
    await mic.click();
    await expect(mic).toHaveAttribute("data-voice-state", "speaking");
    await expect.poll(() => live.sent()).toEqual(["said"]);
    await expect(page.getByText(DINE_LINE)).toHaveCount(1);
  });

  test("P2: once a token said the relay (Vertex, another voice), a later voice start lets Live greet instead of the phone's clip", async ({ page, request }) => {
    const sent: string[] = [];
    let sockets = 0;
    let current: { close(o: { code: number }): Promise<void> } | null = null;
    await page.route("**/api/live-token", (route) => route.fulfill({ json: { ok: true, mode: "relay", url: "ws://relay.test/live" } }));
    await page.routeWebSocket(/relay\.test/, (ws) => {
      sockets++;
      current = ws;
      const n = sockets;
      let ready = false;
      ws.onMessage((m) => {
        const text = String(m);
        if (!ready) {
          ready = true;
          return ws.send(JSON.stringify({ relay: { model: "gemini-live", expiresAt: Date.now() + 180_000, voiceSeconds: 600 } }));
        }
        if (text.includes("Greeting from the phone")) sent.push(`${n}:greeting`);
        else if (text.includes('"role":"model"')) sent.push(`${n}:said`);
      });
    });
    await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    const mic = micButton(page);
    // The first start cannot know: the clip plays at the tap, before the token says where voice goes.
    await expect(mic).toHaveAttribute("data-voice-state", "speaking");
    await expect.poll(() => sent).toEqual(["1:said"]);
    // The relay ends this voice start (busy).
    await current!.close({ code: 4429 });
    await expect(mic).toHaveAttribute("data-voice-state", "error");
    await mic.click();
    await expect.poll(() => sent).toEqual(["1:said", "2:greeting"]);
    await expect(mic).not.toHaveAttribute("data-voice-state", "speaking");
  });

  test("P2: a dine option tapped while the clip plays answers it: the clip stops", async ({ page, request }) => {
    await countStops(page);
    const live = await recordingLive(page, { clip: true });
    live.open();
    await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    const mic = micButton(page);
    await expect(mic).toHaveAttribute("data-voice-state", "speaking");
    await page.getByRole("button", { name: "Eat here" }).click();
    await expect.poll(() => stops(page)).toBe(1);
    await expect(mic).not.toHaveAttribute("data-voice-state", "speaking");
  });
});

// I-439 (owner 11-22: "the first press does not take my voice"): a hold begun while voice still connected was lost.
test.describe("the first press", () => {
  // Its own address for the per-IP session limit (R-005).
  test.use({ extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.142" } });

  test("P2: the mic held while voice connects: what is said waits, goes up when the connection opens, and no greeting follows", async ({ page, request }) => {
    const live = await recordingLive(page);
    // The microphone takes a while to open, as on a phone.
    await page.addInitScript(() => {
      const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (c) => {
        await new Promise((r) => setTimeout(r, 1500));
        return open(c);
      };
    });
    await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    const mic = micButton(page);
    // Until the microphone is open a hold could not be kept: the mic says to wait, and a press neither counts nor
    // turns voice off.
    await expect(mic).toHaveAttribute("data-voice-state", "starting");
    await expect(mic).toHaveAccessibleName(/Connecting….*One moment/);
    await mic.click();
    await expect(mic).toHaveAttribute("data-voice-state", "starting");
    // The microphone is open: the mic says to hold, connection or not.
    await expect(mic).toHaveAttribute("data-voice-state", "connecting");
    await expect(mic).toHaveAccessibleName(/Connecting….*Hold to talk/);
    await holdMic(page);
    await expect(mic).toHaveAttribute("data-voice-state", "listening");
    await expect(mic).toHaveAccessibleName(/Listening….*Release to send/);
    await page.waitForTimeout(1000);
    expect(live.sent()).toEqual([]);

    live.open();
    // Still held: the waiting frames go up, then the live ones, and the greeting is never sent.
    await expect.poll(() => live.frames()).toBeGreaterThan(25);
    await expect(mic).toHaveAttribute("data-voice-state", "listening");
    await page.mouse.up();
    await expect.poll(() => live.sent().at(-1)).toBe("end");
    expect(live.sent()).toEqual(["audio", "end"]);
    await expect(mic).toHaveAttribute("data-voice-state", "thinking");
    // This fake Live never answers.
    await expect(mic).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });
  });

  test("P2: said and let go before the connection opens: the sentence goes up whole with its end; a tap sends nothing", async ({ page, request }) => {
    const live = await recordingLive(page);
    await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    const mic = micButton(page);
    await expect(mic).toHaveAttribute("data-voice-state", "connecting");

    // A tap while it connects neither cancels voice nor leaves anything to send.
    await mic.click();
    await expect(page.getByText("Keep holding the button while you talk.")).toBeVisible();
    await expect(mic).toHaveAttribute("data-voice-state", "connecting");

    await holdMic(page);
    await expect(mic).toHaveAttribute("data-voice-state", "listening");
    await page.waitForTimeout(1000);
    await page.mouse.up();
    await expect(mic).toHaveAttribute("data-voice-state", "connecting");
    expect(live.sent()).toEqual([]);

    live.open();
    await expect.poll(() => live.sent()).toEqual(["audio", "end"]);
    // About a second of 40 ms frames, and none of the tap's.
    expect(live.frames()).toBeGreaterThan(15);
    expect(live.frames()).toBeLessThan(40);
    await expect(mic).toHaveAttribute("data-voice-state", "thinking");
    await expect(mic).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });
  });

  test("P2: a hold begun before the greeting is heard: the greeting gives way, the hold goes on", async ({ page, request }) => {
    const live = await recordingLive(page);
    live.open();
    await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    const mic = micButton(page);
    // Connected, the greeting sent and not yet answered.
    await expect(mic).toHaveAttribute("data-voice-state", "thinking");
    await expect.poll(() => live.sent()).toEqual(["greeting"]);
    await holdMic(page);
    await expect(mic).toHaveAttribute("data-voice-state", "listening");

    // The greeting's voice arrives while the person talks: it is not played and the hold is not ended.
    live.say();
    await page.waitForTimeout(500);
    await expect(mic).toHaveAttribute("data-voice-state", "listening");
    // Live hears the person and cuts its greeting off.
    live.interrupted();
    await expect(mic).toHaveAttribute("data-voice-state", "listening");
    await page.mouse.up();
    await expect.poll(() => live.sent()).toEqual(["greeting", "audio", "end"]);
    await expect(mic).toHaveAttribute("data-voice-state", "thinking");
  });

  // On Cloud Run the dine option takes a few hundred ms to come back, so a hold begun right after the tap on
  // [Eat here] starts on the dine screen and the cart screen opens under the finger (rehearsal on kibo-00043-kub).
  test("P2 to P3: the screen changes from the dine question to the cart under a held mic: the hold goes on", async ({ page, request }) => {
    const live = await recordingLive(page);
    live.open();
    const { phone } = await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    const mic = micButton(page);
    await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "dine");
    await expect(mic).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });
    await holdMic(page);
    await expect(mic).toHaveAttribute("data-voice-state", "listening");

    await phone("setDineOption", { option: "eat_in" }, { source: "button" });
    await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");
    const before = live.frames();
    await page.waitForTimeout(600);
    await expect(mic).toHaveAttribute("data-voice-state", "listening");
    expect(live.frames()).toBeGreaterThan(before + 5);
    expect(live.sent()).toEqual(["greeting", "audio"]);
    await page.mouse.up();
    await expect.poll(() => live.sent()).toEqual(["greeting", "audio", "end"]);
  });

  // The other screen change under a finger: the review opens. Its mic is another button (the confirm bar), so the
  // hold ends there with its end signal, and a spoken "yes" needs a new hold after the card appeared (I-441 review).
  test("P3 to P4: the review opens under a held mic: the hold ends and its audio is closed", async ({ page, request }) => {
    const live = await recordingLive(page);
    live.open();
    const { phone } = await openPhone(page, request);
    await page.getByRole("button", { name: "Turn on the microphone" }).click();
    await phone("setDineOption", { option: "eat_in" }, { source: "button" });
    await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");
    const mic = micButton(page);
    await expect(mic).toHaveAttribute("data-voice-state", "ready", { timeout: 8000 });
    await phone("addToCart", cheeseSet("zero_cola"), { utteranceSeq: 1 });
    await holdMic(page);
    await expect(mic).toHaveAttribute("data-voice-state", "listening");
    // The hold has sent audio, so there is a stream to close (kibo-fd 11-28: a review that opened before the first
    // frame left nothing to end, and this failed 5 to 8 times in 15; a hold with no audio rightly sends no end).
    await expect.poll(() => live.sent()).toContain("audio");

    await phone("requestCheckout", {}, { utteranceSeq: 1 });
    await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "confirm");
    await expect.poll(() => live.sent().at(-1)).toBe("end");
    await expect(micButton(page)).not.toHaveAttribute("data-voice-state", "listening");
    await page.mouse.up();
  });
});

test("P3: noise hint, voice reconnecting, then text after the retries fail", async ({ page, request }, info) => {
  // A fake Live socket the test can talk through and drop; the first token comes at once, later ones wait.
  let socket: { send(m: string): void; close(): void } | null = null;
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  let tokens = 0;
  await page.route("**/api/live-token", async (route) => {
    tokens++;
    if (tokens === 1) {
      return route.fulfill({
        json: { ok: true, token: "fake", model: "gemini-3.8-live", expiresAt: Date.now() + 180_000, voiceSeconds: 600 },
      });
    }
    await held;
    await route.fulfill({ status: 500, json: { ok: false, error: { code: "INTERNAL", message: "Something went wrong." } } });
  });
  await page.routeWebSocket(/generativelanguage\.googleapis\.com/, (ws) => {
    let setup = false;
    ws.onMessage(() => {
      if (setup) return;
      setup = true;
      socket = ws;
      ws.send(JSON.stringify({ setupComplete: {} }));
    });
  });

  await openPhone(page, request);
  await page.getByRole("button", { name: "Type instead" }).click();
  await page.getByRole("button", { name: "Eat here" }).click();
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");
  await micButton(page).click();
  await expect(micButton(page)).toHaveAttribute("data-voice-state", "ready");

  // UX "Noise": two heard turns in a row that run no tool.
  for (let i = 0; i < 2; i++) {
    socket!.send(JSON.stringify({ serverContent: { inputTranscription: { text: "mm hmm" } } }));
    socket!.send(JSON.stringify({ serverContent: { outputTranscription: { text: "Sorry, could you say that again?" } } }));
    socket!.send(JSON.stringify({ serverContent: { turnComplete: true } }));
  }
  await expect(page.getByText("Having trouble? Try typing or tapping a button.")).toBeVisible();
  await check(page, info, "P3-voice-noise");

  // PX: the Live socket drops; the phone fetches a new token and says so on the mic button.
  socket!.close();
  await expect(micButton(page)).toHaveAttribute("data-voice-state", "reconnecting");
  await checkMicButton(page, /Reconnecting…/);
  await check(page, info, "P3-voice-reconnecting");

  // Two failed retries: text takes over with a plain reason and the input focused.
  release();
  await expect(page.getByText("Voice isn't working right now. Please type instead.")).toBeVisible();
  await expect(micButton(page)).toHaveAttribute("data-voice-state", "error");
  await expect(page.getByRole("textbox", { name: "Type your order" })).toBeFocused();
  await check(page, info, "P3-voice-failed");
});

test("PX: the session stream drops, and the same phone continues after a reload", async ({ page, request, baseURL }, info) => {
  const s = await openPhone(page, request);
  await page.getByRole("button", { name: "Type instead" }).click();
  await page.getByRole("button", { name: "Eat here" }).click();
  await s.phone("addToCart", cheeseSet("cider"), { utteranceSeq: 1 });
  await expect(page.getByRole("region", { name: "Your order" }).locator("li")).toHaveCount(1);

  // From now on the stream sends one snapshot and ends, with a long retry, so EventSource stays "connecting".
  await page.route("**/api/session/*/events", async (route) => {
    const ctrl = new AbortController();
    const res = await fetch(new URL(new URL(route.request().url()).pathname, baseURL), { signal: ctrl.signal });
    const reader = res.body!.getReader();
    let text = "";
    while (!text.includes("\n\n")) text += new TextDecoder().decode((await reader.read()).value);
    ctrl.abort();
    await route.fulfill({ contentType: "text/event-stream", body: `retry: 3600000\n${text.slice(0, text.indexOf("\n\n") + 2)}` });
  });
  // "Phone screen off / disconnected": reopening on the same phone keeps the token, the screen and the cart.
  await page.reload();
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");
  await expect(page.getByRole("region", { name: "Your order" }).locator("li")).toHaveCount(1);
  await expect(page.getByRole("status").filter({ hasText: "Reconnecting…" })).toBeVisible();
  await check(page, info, "PX-reconnecting", [VIEWPORTS[0], VIEWPORTS[3]]);
});

test("P1 in an in-app browser: copy the link or order here by typing", async ({ browser, request }, info) => {
  const ctx = await browser.newContext({
    viewport: VIEWPORTS[0],
    locale: "en-US",
    isMobile: true,
    hasTouch: true,
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.8.0",
  });
  const page = await ctx.newPage();
  const res = await request.post("/api/session", { data: { kioskId: "malo" } });
  const { claimUrl } = (await res.json()) as { claimUrl: string };
  await page.goto(claimUrl);
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "inapp");
  // The claim waits, so the link the user copies still connects in Safari or Chrome.
  expect(page.url()).toContain("#t=");
  await check(page, info, "P1-in-app");

  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Copied|Couldn't copy/ })).toBeVisible();
  await page.getByRole("button", { name: "Order here by typing" }).click();
  // The user already chose typing, so no microphone hint; the banner stays.
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "dine");
  await expect(page.getByRole("note")).toHaveText(/Microphones often don't work in this app/);
  await check(page, info, "P2-in-app-banner", [VIEWPORTS[0], VIEWPORTS[3]]);
  await ctx.close();
});

test("P3 in Korean with larger text: the dock while typing, and the cart summary when the card is out of view (14-final:1)", async ({
  browser,
  request,
}, info) => {
  const ctx = await browser.newContext({ viewport: VIEWPORTS[1], locale: "ko-KR", isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem("kibo.phone.largeText", "on"));
  const res = await request.post("/api/session", { data: { kioskId: "malo" } });
  const created = (await res.json()) as { sessionId: string; claimUrl: string };
  await page.goto(created.claimUrl);
  const key = `kibo.phone.${created.sessionId}`;
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), key)).not.toBeNull();
  const deviceToken = (await page.evaluate((k) => localStorage.getItem(k), key)) ?? "";
  const phone = (type: string, args: object) =>
    command(request, deviceToken, { sessionId: created.sessionId, type, args, source: "voice", utteranceSeq: 1 });
  await page.getByRole("button", { name: "글자로 입력할게요" }).click();
  // P2 in Korean: the greeting asks the kiosk's dine question too (owner 10-18, I-420).
  await expect(page.getByText("안녕하세요! 드시고 가세요, 포장하세요?")).toBeVisible();
  await check(page, info, "P2-dine-ko-large", [VIEWPORTS[1], VIEWPORTS[3]]);
  await page.getByRole("button", { name: "매장에서 먹기" }).click();
  await expect(page.locator("[data-phone-screen]")).toHaveAttribute("data-phone-screen", "talk");
  await phone("addToCart", { itemId: "bulgogi_burger", variant: "set", qty: 1, selections: { drink: ["zero_cola"] } });

  // The keyboard is up: the mic is 56px; the screenshot keeps the field's focus on purpose.
  const input = page.getByRole("textbox", { name: "주문을 글자로 입력" });
  await input.focus();
  await expect(page.locator("[data-voice-state]")).toHaveAttribute("data-compact", "true");
  await check(page, info, "P3-typing-ko-large", [VIEWPORTS[1], VIEWPORTS[3]], () => input.focus());

  // A long cart scrolled back to the top: the card's total is out of view, and the one-line summary above the dock
  // keeps it in view. (Choices hide the summary since 15-judge-fixes:2, so the cart itself pushes the total down.)
  for (const itemId of ["cheese_burger", "double_cheese_burger", "classic_burger", "fries_m"]) {
    await phone("addToCart", { itemId, variant: "single", qty: 1, selections: {} });
  }
  await expect(page.getByRole("region", { name: "내 주문" }).locator("li")).toHaveCount(5);
  await page.locator("[data-phone-scroll]").evaluate((el) => el.scrollTo({ top: 0 }));
  await expect(page.locator("[data-cart-summary]")).toBeVisible();
  await check(page, info, "P3-cart-summary-ko-large", [VIEWPORTS[1], VIEWPORTS[3]], async () => {
    await page.locator("[data-phone-scroll]").evaluate((el) => el.scrollTo({ top: 0 }));
    // One line, count and total only; screen readers still hear "내 주문" (#1 9).
    await expect(page.locator("[data-cart-summary]")).toBeVisible();
    expect(await summaryLook(page)).toMatchObject({ text: expect.stringMatching(/^5개 · [\d,]+원$/), lines: 1 });
    await expect(page.locator("[data-cart-summary]")).toHaveAccessibleName(/^내 주문 5개 · [\d,]+원$/);
  });
  await ctx.close();
});

test("P3 at 360×800 with larger text: the AI's reply and its choices stay above the dock (15-judge-fixes:2)", async ({
  browser,
  request,
}, info) => {
  const ctx = await browser.newContext({ viewport: VIEWPORTS[1], locale: "en-US", isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem("kibo.phone.largeText", "on"));
  const res = await request.post("/api/session", { data: { kioskId: "malo" } });
  const created = (await res.json()) as { sessionId: string; claimUrl: string };
  await page.goto(created.claimUrl);
  const key = `kibo.phone.${created.sessionId}`;
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), key)).not.toBeNull();
  const deviceToken = (await page.evaluate((k) => localStorage.getItem(k), key)) ?? "";
  await page.getByRole("button", { name: "Type instead" }).click();
  await page.getByRole("button", { name: "Eat here" }).click();
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");

  // The judge's order (no model): the route adds the set and offers dessert, as the agent would, then replies.
  await page.route("**/api/chat", async (route) => {
    const ai = (type: string, args: object) =>
      command(request, deviceToken, { sessionId: created.sessionId, type, args, source: "text", utteranceSeq: 1 });
    await ai("addToCart", { itemId: "bulgogi_burger", variant: "set", qty: 1, selections: { side: ["fries_l"], drink: ["cider"] } });
    await ai("offerChoices", { templateId: "upsell", choices: [{ kind: "item", id: "soft_cone" }, { kind: "item", id: "apple_pie" }] });
    // As with the real model, the choices reach the phone before the reply (I-270).
    await new Promise((r) => setTimeout(r, 500));
    await route.fulfill({
      json: {
        ok: true,
        // One word longer than before, so the reply and its choices no longer fit together at 360×800 with larger
        // text: the last choice was left half under the dock (I-270).
        reply: "Added one Bulgogi burger set with Fries (L) and Cider. Would you like a dessert too?",
        status: "ordering",
        cart: [],
        total: 0,
        cartVersion: 0,
        actions: [],
      },
    });
  });
  await page.getByRole("textbox", { name: "Type your order" }).fill("A bulgogi burger set with large fries and a cider");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("button", { name: "No thanks" })).toBeVisible();

  // The last choice and the reply's start are whole on screen, not under the dock, and no summary covers them.
  const shown = async () => {
    await expect(page.getByRole("button", { name: "No thanks" })).toBeInViewport({ ratio: 1 });
    await expect(page.locator('[data-bubble="model"]').last()).toBeInViewport();
    await expect(page.locator("[data-cart-summary]")).toHaveCount(0);
  };
  await shown();
  await check(page, info, "P3-reply-choices-large", [VIEWPORTS[1]], shown);
  await ctx.close();
});

test("P3 at 360×800 and 320×700 with larger text: the cart summary is one line, the count and total (#1 9)", async ({
  browser,
  request,
}, info) => {
  const ctx = await browser.newContext({
    viewport: VIEWPORTS[1],
    locale: "en-US",
    isMobile: true,
    hasTouch: true,
    extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.86" },
  });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem("kibo.phone.largeText", "on"));
  const s = await openPhone(page, request);
  await page.getByRole("button", { name: "Type instead" }).click();
  await page.getByRole("button", { name: "Eat here" }).click();
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");

  // The hero order (no model): the route adds the two sets, then replies; the reply pushes the card below the dock.
  await page.route("**/api/chat", async (route) => {
    await s.phone("addToCart", cheeseSet("zero_cola", { ingredients: ["no_pickles"] }), { source: "text", utteranceSeq: 1 });
    await s.phone("addToCart", cheeseSet("cider"), { source: "text", utteranceSeq: 1 });
    await route.fulfill({
      json: {
        ok: true,
        reply: "Added one Cheeseburger set with Zero cola and no pickles, and one Cheeseburger set with Cider. Would you like anything else?",
        status: "ordering",
        cart: [],
        total: 0,
        cartVersion: 2,
        actions: [],
      },
    });
  });
  await page.getByRole("textbox", { name: "Type your order" }).fill("Two cheeseburger sets. One without pickles; drinks zero cola and cider.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator('[data-bubble="model"]')).toBeVisible();
  await page.getByRole("button", { name: "Hide keyboard", exact: true }).click();

  // It wrapped to two lines right under the card's own header (audit P3-two-lines-L-360x800). Back to the messages
  // at each size, as after the reply: the previous size's checks leave the list elsewhere.
  const summary = page.locator("[data-cart-summary]");
  await check(page, info, "P3-cart-summary-large", [VIEWPORTS[1], VIEWPORTS[3]], async () => {
    await page.locator("[data-phone-scroll]").evaluate((el) => el.scrollTo({ top: 0 }));
    await expect(summary).toBeVisible();
    expect(await summaryLook(page)).toEqual({ text: "2 items · ₩13,800", lines: 1 });
    await expect(summary).toHaveAccessibleName("Your order 2 items · ₩13,800");
    const scroll = await page.locator("[data-phone-scroll]").boundingBox();
    expect((await summary.boundingBox())!.y).toBeGreaterThanOrEqual(scroll!.y + scroll!.height);
    // The card runs on under the edge: a fade says so (#1 2-phone).
    await expectPhoneEdgeFaded(page, `P3 ${(await page.viewportSize())!.width}`);
  });
  // At the end nothing is left below, and no fade lies over the total.
  await page.locator("[data-phone-scroll]").evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await expect.poll(async () => (await phoneEdge(page)).shown, { message: "no fade at the end" }).toBe(false);

  // Normal text: the whole label where it fits (390 wide); at 360 wide the pill is too narrow for it, so the count and
  // total stay on one line and the title goes to screen readers.
  await page.getByRole("button", { name: "Language and text size: English" }).click();
  await page.getByRole("dialog", { name: "Language and text size" }).getByRole("switch", { name: "Larger text" }).click();
  await page.getByRole("dialog", { name: "Language and text size" }).getByRole("button", { name: "Close" }).click();
  for (const [vp, text] of [
    [VIEWPORTS[0], "Your order 2 items · ₩13,800"],
    [VIEWPORTS[1], "2 items · ₩13,800"],
  ] as const) {
    await page.setViewportSize(vp);
    await page.locator("[data-phone-scroll]").evaluate((el) => el.scrollTo({ top: 0 }));
    await expect(summary).toBeVisible();
    expect(await summaryLook(page), `${vp.width}x${vp.height}`).toEqual({ text, lines: 1 });
    await expect(summary).toHaveAccessibleName("Your order 2 items · ₩13,800");
  }
  await ctx.close();
});

// Every kiosk's text-field hint (MALO, the airport rail ticket machine, the learned pizza kiosk), in both languages.
// The metro ticket machine (jp_metro) on the phone: the compound order (adults and a child, round trip, a day pass)
// as a mixed cart, place names from its data, prices in yen, and the kiosk's card
// button named as its Japanese screen writes it. English at every phone size; Korean with larger text down to 320 wide (R-019).
test.describe("the metro ticket machine on the phone", () => {
  // Its own address: four more sessions (R-005).
  test.use({ extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.215" } });

  // 2 x 360 + 180 + 940 = 1,840 yen (data/kiosks/jp_metro.json).
  const HERO_LINES = [
    { itemId: "asakusa", variant: "single", qty: 2, selections: { ticket: ["adult_round"] } },
    { itemId: "asakusa", variant: "single", qty: 1, selections: { ticket: ["child_round"] } },
    { itemId: "day_pass", variant: "single", qty: 1, selections: { passenger: ["adult"] } },
  ];
  // The longest names the machine sells, as buttons.
  const stations = { templateId: "pick_item", choices: ["sangenjaya", "kichijoji", "ochanomizu"].map((id) => ({ kind: "item", id })) };

  test("P3 to P6 in English: a mixed cart in yen, place choices, the Japanese card button", async ({ page, request }, info) => {
    const s = await openPhone(page, request, "jp_metro");
    await page.getByRole("button", { name: "Type instead" }).click();
    // No dine question on a ticket machine.
    await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");
    await expect(page.getByRole("button", { name: "Two adults and one child to Asakusa, round trip, and one day pass." })).toBeVisible();
    await check(page, info, "P3-metro-empty");

    for (const line of HERO_LINES) await s.phone("addToCart", line, { utteranceSeq: 1 });
    const cart = page.getByRole("region", { name: "Your tickets" });
    await expect(cart.locator("li")).toHaveCount(3);
    await expect(cart.getByRole("heading")).toHaveText("Your tickets · 4");
    await expect(cart).toContainText("¥1,840");
    await check(page, info, "P3-metro-tickets");

    await s.phone("offerChoices", stations);
    await expect(page.getByRole("heading", { name: "Which ticket would you like?" })).toBeVisible();
    await expect(page.locator("[data-choices]")).toContainText("¥480");
    await check(page, info, "P3-metro-choices");

    await s.phone("requestCheckout", {}, { utteranceSeq: 2 });
    await expect(page.getByRole("heading", { name: "Please check your tickets" })).toBeVisible();
    await page.getByRole("button", { name: "Hide keyboard", exact: true }).click();
    await check(page, info, "P4-metro-confirm", VIEWPORTS, async () => {
      await expect(page.getByRole("button", { name: "Yes, pay now" })).toBeInViewport({ ratio: 1 });
      await expect(page.getByText("Total", { exact: true })).toBeInViewport({ ratio: 1 });
    });

    await page.getByRole("button", { name: "Yes, pay now" }).click();
    await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "pay");
    await expect(screenOf(page)).toContainText("カード");
    await check(page, info, "P5-metro-pay");

    await s.kiosk("cardAction");
    await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "done");
    await check(page, info, "P6-metro-done");
    expect(await page.locator("body").innerText()).not.toMatch(/₩|\bwon\b/i);
  });

  // kibo-fd's tidy table row 3: in an AI-only language the names showed in Korean (아사쿠사) on the Japanese machine.
  test("in 日本語 the cart and the review name each ticket as the machine's own screen does", async ({ browser }, info) => {
    const ctx = await browser.newContext({ viewport: VIEWPORTS[0], locale: "en-US", isMobile: true, hasTouch: true, extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.220" } });
    const page = await ctx.newPage();
    await page.addInitScript(() => localStorage.setItem("kibo.phone.aiLang", "ja"));
    const s = await openPhone(page, ctx.request, "jp_metro");
    await page.getByRole("button", { name: "Type instead" }).click();
    await expect(page.locator("[data-ai-language]")).toHaveAttribute("data-ai-language", "ja");
    for (const line of HERO_LINES) await s.phone("addToCart", line, { utteranceSeq: 1 });
    const names = () => page.locator("[data-line-id] [lang]");
    await expect(names()).toHaveText(["浅草", "浅草", "1日乗車券"]);
    for (const el of await names().all()) await expect(el).toHaveAttribute("lang", "ja");
    await expect(page.locator("body")).not.toContainText("아사쿠사");
    await s.phone("requestCheckout", {}, { utteranceSeq: 2 });
    await page.getByRole("button", { name: "Hide keyboard", exact: true }).click();
    await expect(names()).toHaveText(["浅草", "浅草", "1日乗車券"]);
    await expect(page.locator("body")).not.toContainText("1일 승차권");
    // Row 4: the hint under the pay button kept "言っ / て" apart; the shorter line breaks nowhere inside a word.
    await expect(page.getByText("「はい」でもOKです。")).toBeVisible();
    await check(page, info, "P4-metro-confirm-ja", [VIEWPORTS[0]]);
    await ctx.close();
  });

  // kibo-fd's row 23: with larger text at 360 and 390 the ja hint broke as 「はい」で / もOKです。
  test("in 日本語 with larger text the pay button's title and yes hint keep タップして and でも whole", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: VIEWPORTS[1], locale: "en-US", isMobile: true, hasTouch: true, extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.221" } });
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      localStorage.setItem("kibo.phone.aiLang", "ja");
      localStorage.setItem("kibo.phone.largeText", "on");
    });
    const s = await openPhone(page, ctx.request, "jp_metro");
    await page.getByRole("button", { name: "Type instead" }).click();
    for (const line of HERO_LINES) await s.phone("addToCart", line, { utteranceSeq: 1 });
    await s.phone("requestCheckout", {}, { utteranceSeq: 2 });
    await page.getByRole("button", { name: "Hide keyboard", exact: true }).click();
    // kibo-fd on 272a464: the pill's title above it broke as タップし / て開始 at 360.
    const parts = [
      { el: page.getByText("「はい」でもOKです。"), words: "でも" },
      { el: page.getByText("タップして開始", { exact: true }), words: "タップして" },
    ];
    for (const vp of [VIEWPORTS[1], VIEWPORTS[0]]) {
      await page.setViewportSize(vp);
      for (const { el, words } of parts) {
        const lines = await el.evaluate((node, words) => {
          const text = node.firstChild!;
          const at = (text.textContent ?? "").indexOf(words);
          const range = document.createRange();
          range.setStart(text, at);
          range.setEnd(text, at + words.length);
          return new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
        }, words);
        expect(lines, `${words} at ${vp.width}`).toBe(1);
      }
    }
    await ctx.close();
  });

  // I-448: on the first metro a five-syllable Korean name broke inside the word at 320 wide with larger text.
  test("the longest Korean place names stay whole in the cart at 320 wide with larger text", async ({ browser }, info) => {
    const ctx = await browser.newContext({ viewport: VIEWPORTS[3], locale: "ko-KR", isMobile: true, hasTouch: true, extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.215" } });
    const page = await ctx.newPage();
    await page.addInitScript(() => localStorage.setItem("kibo.phone.largeText", "on"));
    const s = await openPhone(page, ctx.request, "jp_metro");
    await page.getByRole("button", { name: pt("typeInstead", "ko") }).click();
    await s.phone("addToCart", { itemId: "ikebukuro", variant: "single", qty: 10, selections: { ticket: ["adult_round"] } }, { utteranceSeq: 1 });
    await s.phone("addToCart", { itemId: "jiyugaoka", variant: "single", qty: 1, selections: { ticket: ["child_oneway"] } }, { utteranceSeq: 1 });
    await s.phone("requestCheckout", {}, { utteranceSeq: 2 });
    await expect(page.getByRole("heading", { name: pt("confirmTitle", "ko", "ticket") })).toBeVisible();
    await page.getByRole("button", { name: pt("closeTyping", "ko"), exact: true }).click();
    await check(page, info, "P4-metro-long-names-ko-large", [VIEWPORTS[3]], async () => {
      for (const name of ["이케부쿠로", "지유가오카"]) {
        const lines = await page.getByText(name, { exact: true }).first().evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return range.getClientRects().length;
        });
        expect(lines, name).toBe(1);
      }
    });
    await ctx.close();
  });

  // Larger text at 360 and 320 wide, in both phone languages (R-019): the mixed cart, the choices, the confirm card
  // and the number.
  for (const lang of [
    { id: "ko", locale: "ko-KR", hero: "아사쿠사까지 어른 둘, 아이 하나 왕복이요. 그리고 1일권도 한 장 주세요.", count: "4장", total: "1,840엔", choice: "480엔", suffix: "-ko-large" },
    { id: "en", locale: "en-US", hero: "Two adults and one child to Asakusa, round trip, and one day pass.", count: "Your tickets · 4", total: "¥1,840", choice: "¥480", suffix: "-en-large" },
  ] as const) {
  test(`P3 to P6 in ${lang.id === "ko" ? "Korean" : "English"} with larger text, at 360 and 320 wide: yen, never won`, async ({ browser }, info) => {
    const ctx = await browser.newContext({
      viewport: VIEWPORTS[1],
      locale: lang.locale,
      isMobile: true,
      hasTouch: true,
      extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.215" },
    });
    const page = await ctx.newPage();
    await page.addInitScript(() => localStorage.setItem("kibo.phone.largeText", "on"));
    const s = await openPhone(page, ctx.request, "jp_metro");
    const sizes = [VIEWPORTS[1], VIEWPORTS[3]];
    await page.getByRole("button", { name: pt("typeInstead", lang.id) }).click();
    await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");
    await expect(page.getByRole("button", { name: lang.hero })).toBeVisible();
    await check(page, info, `P3-metro-empty${lang.suffix}`, sizes);

    for (const line of HERO_LINES) await s.phone("addToCart", line, { utteranceSeq: 1 });
    const cart = page.getByRole("region", { name: pt("cartTitle", lang.id, "ticket") });
    await expect(cart.locator("li")).toHaveCount(3);
    await expect(cart.getByRole("heading")).toContainText(lang.count);
    await expect(cart).toContainText(lang.total);
    // I-448: a name breaks between words only, never inside one, even at 320 wide with larger text.
    await check(page, info, `P3-metro-tickets${lang.suffix}`, sizes, async () => {
      for (const name of await cart.locator("li p.font-semibold").all()) {
        const box = await name.evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return { lines: range.getClientRects().length, words: (el.textContent ?? "").trim().split(/\s+/).length };
        });
        expect(box.lines, await name.innerText()).toBeLessThanOrEqual(box.words);
      }
      // kibo-fd's tidy table row 12: Undo stays on the title's row (it dropped to its own row at ko 320 large).
      const title = (await cart.getByRole("heading").boundingBox())!;
      const undo = (await cart.getByRole("button", { name: pt("undo", lang.id) }).boundingBox())!;
      expect(undo.y).toBeLessThan(title.y + title.height / 2);
      // …and the title itself stays one line; only the count may wrap under it.
      const titleLines = await cart.getByRole("heading").evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el.firstChild!);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
      });
      expect(titleLines).toBe(1);
    });

    await s.phone("offerChoices", stations);
    await expect(page.locator("[data-choices]")).toContainText(lang.choice);
    await check(page, info, `P3-metro-choices${lang.suffix}`, sizes);

    await s.phone("requestCheckout", {}, { utteranceSeq: 2 });
    await expect(page.getByRole("heading", { name: pt("confirmTitle", lang.id, "ticket") })).toBeVisible();
    await page.getByRole("button", { name: pt("closeTyping", lang.id), exact: true }).click();
    await check(page, info, `P4-metro-confirm${lang.suffix}`, sizes, async () => {
      await expect(page.getByRole("button", { name: pt("payNow", lang.id) })).toBeInViewport({ ratio: 1 });
    });

    await page.getByRole("button", { name: pt("payNow", lang.id) }).click();
    await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "pay");
    await check(page, info, `P5-metro-pay${lang.suffix}`, sizes);

    await s.kiosk("cardAction");
    await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "done");
    // I-448: the three digits of the number stay on one line at 320 wide with larger text.
    await check(page, info, `P6-metro-done${lang.suffix}`, sizes, async () => {
      const number = page.locator("[data-phone-screen] p.font-display");
      const box = await number.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return { lines: range.getClientRects().length, overflow: el.scrollWidth - el.clientWidth };
      });
      expect(box).toEqual({ lines: 1, overflow: 0 });
    });
    // A Korean price in won is digits then 원; "직원" (staff) is not a price.
    expect(await page.locator("body").innerText()).not.toMatch(/[\d,]\s?원|₩|\bwon\b/i);
    await ctx.close();
  });
  }
});

const HINT_KEYS = ["inputPlaceholder", "ticketPlaceholder", "learnedPlaceholder"] as const;

test("P3: every kiosk's input hint fits beside [Send] with larger text at 320 wide, in English and Korean (#1 8, #1 30, I-133, R-019)", async ({
  browser,
}, info) => {
  const ctx = await browser.newContext({
    viewport: VIEWPORTS[1],
    locale: "en-US",
    isMobile: true,
    hasTouch: true,
    extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.87" },
  });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem("kibo.phone.largeText", "on"));
  // The context's own address: the file's shared one runs out of sessions per minute by this test (I-068).
  await openPhone(page, ctx.request);
  await page.getByRole("button", { name: "Type instead" }).click();
  await page.getByRole("button", { name: "Eat here" }).click();
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");

  // Both languages down to 320×700 (R-019): English at 360×800 had "e.g. Cheeseburger" with "set" cut
  // (15-judge-fixes:6), and at 320×700 "e.g. Burger set" and "e.g. Pepperoni" ran 5.6px and 4.7px past the field (#1 30).
  const en = page.getByRole("textbox", { name: "Type your order" });
  await expect(en).toHaveAttribute("placeholder", pt("inputPlaceholder", "en"));
  for (const vp of [VIEWPORTS[1], VIEWPORTS[3]]) {
    await page.setViewportSize(vp);
    expect(await hintsCut(en, HINT_KEYS.map((k) => pt(k, "en"))), `English at ${vp.width}x${vp.height}`).toEqual([]);
  }
  await check(page, info, "P3-hint-large", [VIEWPORTS[1], VIEWPORTS[3]]);

  await page.getByRole("button", { name: "Language and text size: English" }).click();
  await page.getByRole("dialog", { name: "Language and text size" }).getByRole("button", { name: /^한국어/ }).click();
  const ko = page.getByRole("textbox", { name: "주문을 글자로 입력" });
  for (const vp of [VIEWPORTS[1], VIEWPORTS[3]]) {
    await page.setViewportSize(vp);
    expect(await hintsCut(ko, HINT_KEYS.map((k) => pt(k, "ko"))), `Korean at ${vp.width}x${vp.height}`).toEqual([]);
  }
  await check(page, info, "P3-hint-ko-large", [VIEWPORTS[3]]);
  await ctx.close();
});

test.describe(() => {
  // Its own address: two sessions per language (R-005).
  test.use({ extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.58" } });

  // With an AI-only language the choice question and the fixed labels follow it; names stay from menu data
  // (16-judge-r3-fixes:0, I-271). A drink question and the dessert offer, at 390×844 and at 360×800 with larger text.
  const AI_LANGS = [
    { lang: "ja", drink: "どれにしますか？", upsell: "デザートもいかがですか？", decline: "いりません" },
    { lang: "zh", drink: "您要哪一种？", upsell: "要不要再来份甜点？", decline: "不用了" },
    { lang: "es", drink: "¿Cuál prefiere?", upsell: "¿Quiere también un postre?", decline: "No, gracias" },
  ];
  for (const t of AI_LANGS) {
    test(`P3 with the AI in ${t.lang}: choice questions and [No thanks] in it (16-judge-r3-fixes:0)`, async ({ browser, request }, info) => {
      for (const large of [false, true]) {
        const vp = large ? VIEWPORTS[1] : VIEWPORTS[0];
        const ctx = await browser.newContext({
          viewport: vp,
          locale: "en-US",
          isMobile: true,
          hasTouch: true,
          extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.58" },
        });
        const page = await ctx.newPage();
        await page.addInitScript(
          ([lang, big]) => {
            localStorage.setItem("kibo.phone.aiLang", lang);
            if (big) localStorage.setItem("kibo.phone.largeText", "on");
          },
          [t.lang, large] as const,
        );
        const s = await openPhone(page, request);
        await page.getByRole("button", { name: "Type instead" }).click();
        await page.getByRole("button", { name: "Eat here" }).click();
        await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");
        await expect(page.locator("[data-ai-language]")).toHaveAttribute("data-ai-language", t.lang);
        await page.getByRole("button", { name: "Hide keyboard", exact: true }).click();
        const suffix = large ? "-large" : "";

        await s.phone("offerChoices", {
          templateId: "pick_option",
          choices: [{ kind: "option", id: "cola" }, { kind: "option", id: "zero_cola" }, { kind: "option", id: "cider" }],
        });
        await expect(page.getByRole("heading", { name: t.drink })).toBeVisible();
        await check(page, info, `P3-${t.lang}-drink${suffix}`, [vp]);

        await s.phone("addToCart", cheeseSet("cider"), { utteranceSeq: 1 });
        await s.phone("offerChoices", { templateId: "upsell", choices: [{ kind: "item", id: "soft_cone" }, { kind: "item", id: "apple_pie" }] });
        await expect(page.getByRole("heading", { name: t.upsell })).toBeVisible();
        await expect(page.getByRole("button", { name: t.decline })).toBeVisible();
        await check(page, info, `P3-${t.lang}-upsell${suffix}`, [vp]);
        await ctx.close();
      }
    });
  }
});

test.describe(() => {
  test.use({ extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.59" } });

  // Each size in its own page from the start: keepInView runs on a reply, not on a resize (a phone never resizes).
  for (const vp of [VIEWPORTS[0], VIEWPORTS[3]]) test(`P3: an allergy question ends on [Call staff] at ${vp.width} wide (16-judge-r3-fixes:1)`, async ({ page, request }, info) => {
    await page.setViewportSize(vp);
    const s = await openPhone(page, request);
    await page.getByRole("button", { name: "Type instead" }).click();
    await page.getByRole("button", { name: "Eat here" }).click();
    await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");
    await s.phone("addToCart", { itemId: "bulgogi_burger", variant: "set", qty: 1, selections: { drink: ["cola"] } }, { utteranceSeq: 1 });

    // No model: the route does what the allergy instructions ask (allergens from the data, then the staff offer).
    await page.route("**/api/chat", async (route) => {
      await command(request, s.deviceToken, {
        sessionId: s.sessionId,
        type: "offerChoices",
        args: { templateId: "ask_staff", choices: [{ kind: "staff", id: "staff" }] },
        source: "text",
        utteranceSeq: 2,
      });
      await route.fulfill({
        json: {
          ok: true,
          reply:
            "The kiosk data lists wheat, egg, soy and beef for the Bulgogi burger. Peanut and milk are not listed, but cross-contact is not known, so I can't say it is safe.",
          status: "ordering",
          cart: [],
          total: 0,
          cartVersion: 1,
          actions: [],
        },
      });
    });
    await page.getByRole("textbox", { name: "Type your order" }).fill("I have a peanut and milk allergy. Is the bulgogi burger safe?");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Shall I call staff to check for you?" })).toBeVisible();
    await expect(page.locator("[data-choices]").getByRole("button", { name: "Call staff" })).toBeVisible();
    await expect(page.getByRole("button", { name: "No thanks" })).toBeVisible();
    // The whole [Call staff] above the dock, with the text field open (R-009).
    await expect(page.locator("[data-choices]").getByRole("button", { name: "Call staff" })).toBeInViewport({ ratio: 1 });
    await check(page, info, "P3-ask-staff", [vp]);

    await page.locator("[data-choices]").getByRole("button", { name: "Call staff" }).click();
    await expect(page.locator("[data-choices]")).toHaveCount(0);
  });
});

test.describe(() => {
  // Its own address: on the file's shared one it got no claim URL in a full QA run, past 10 new sessions a minute (I-068).
  test.use({ extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.99" } });

  test("P7: someone else is using this kiosk", async ({ page, request }, info) => {
    const res = await request.post("/api/session", { data: { kioskId: "malo" } });
    const { sessionId, claimUrl } = (await res.json()) as { sessionId: string; claimUrl: string };
    const claimToken = new URL(claimUrl).hash.replace(/^#t=/, "");
    expect((await claim(request, sessionId, claimToken)).status()).toBe(200);
    await page.goto(claimUrl);
    await expect(page.getByRole("heading", { name: "Someone else is using this kiosk." })).toBeVisible();
    await check(page, info, "P7-taken");
  });
});

test.describe(() => {
  // A second address: the tests above already make more than the 10 new sessions a minute one address may (R-005).
  test.use({ extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.57" } });

  test("PX: idle warning one minute before expiry", async ({ page, request }, info) => {
    await page.clock.install();
    const s = await openPhone(page, request);
    await page.getByRole("button", { name: "Type instead" }).click();
    await page.getByRole("button", { name: "Eat here" }).click();
    await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "talk");
    expect(s.sessionId).toBeTruthy();

    // Sessions expire 10 min after the last activity. Moving only the page clock 9.5 min ahead shows the warning
    // without waiting; the next 30 s ping re-measures the offset and hides it again.
    await page.clock.setSystemTime(Date.now() + 9.5 * 60_000);
    await expect(page.getByRole("alertdialog", { name: "Still ordering?" })).toBeVisible();
    // The main viewport only: the warning goes away at the next ping, 30 s later.
    await check(page, info, "PX-idle-warning", [VIEWPORTS[0]]);
  });
});

// #1 21 (I-341): at 320×700 with larger text in English the app bar's brand broke inside a word ("MALO / BURGE / R",
// "SKYLIN / E / AIRPOR / T RAIL", "Doughh / ouse") and the bar grew to 120 and 147px: the brand's column had 73.6px
// for a 74.1px word.
// The brand wraps only between words, in at most two lines, and the bar keeps one row of controls.
test("P3 app bar at 320×700 with larger text in English: the brand breaks only between words (#1 21, I-341)", async ({ browser }) => {
  const ctx = await browser.newContext({
    viewport: VIEWPORTS[3],
    locale: "en-US",
    isMobile: true,
    hasTouch: true,
    // Its own address: one session per kiosk (R-005).
    extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.136" },
  });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem("kibo.phone.largeText", "on"));
  for (const [kioskId, brand] of [
    ["malo", "MALO BURGER"],
    ["airport_rail", "SKYLINE AIRPORT RAIL"],
    ["jp_metro", "KOHAKU METRO"],
    ["doughhouse", "Doughhouse"],
  ] as const) {
    const created = (await (await ctx.request.post("/api/session", { data: { kioskId } })).json()) as { claimUrl: string };
    await page.goto(created.claimUrl);
    const bar = page.locator("[data-phone-screen] header");
    const name = bar.getByText(brand, { exact: true });
    await expect(name).toBeVisible();
    const box = await name.evaluate((el) => {
      const text = el.firstChild!;
      const words: { word: string; lines: number }[] = [];
      const lineTops = new Set<number>();
      for (const m of (text.textContent ?? "").matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(text, m.index);
        range.setEnd(text, m.index + m[0].length);
        const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
        tops.forEach((t) => lineTops.add(t));
        words.push({ word: m[0], lines: tops.size });
      }
      const header = el.closest("header")!.getBoundingClientRect();
      const buttons = [...el.closest("header")!.querySelectorAll("button")].map((b) => b.getBoundingClientRect());
      return {
        broken: words.filter((w) => w.lines > 1).map((w) => w.word),
        lines: lineTops.size,
        font: parseFloat(getComputedStyle(el).fontSize),
        bar: header.height,
        // One row of controls: every button inside the bar, side by side.
        oneRow: buttons.every((b) => b.top >= header.top && b.bottom <= header.bottom) && new Set(buttons.map((b) => Math.round(b.top))).size === 1,
      };
    });
    expect(box.broken, `${kioskId}: words broken inside`).toEqual([]);
    expect(box.lines, `${kioskId}: brand lines`).toBeLessThanOrEqual(2);
    expect(box.font, `${kioskId}: brand ≥ 16px`).toBeGreaterThanOrEqual(16);
    expect(box.oneRow, `${kioskId}: one row of controls`).toBe(true);
    // Two brand lines and the "Connected" line: 92px at most (the bar at 360×800 with "MALO / BURGER" today).
    expect(box.bar, `${kioskId}: bar height`).toBeLessThanOrEqual(92);
    // No horizontal scroll at the reflow width (WCAG 1.4.10).
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), kioskId).toBe(0);
  }
  await ctx.close();
});

// Q14: Korean titles and lines at 320 wide never leave one word alone on their last line.
test("Korean titles on P1, P5 and P6 keep more than one word on their last line at 320 wide", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: VIEWPORTS[3], locale: "ko-KR", isMobile: true, hasTouch: true, extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.218" } });
  const page = await ctx.newPage();
  const s = await openPhone(page, ctx.request);
  const title = page.getByRole("heading", { name: pt("micHintTitle", "ko") });
  await expect(title).toBeVisible();
  expect(await lastLineWords(title)).not.toHaveLength(1);
  await page.getByRole("button", { name: pt("typeInstead", "ko") }).click();
  await page.getByRole("button", { name: "매장에서 먹기" }).click();
  await s.phone("addToCart", cheeseSet("cider"), { utteranceSeq: 1 });
  await s.phone("requestCheckout", {}, { utteranceSeq: 2 });
  await page.getByRole("button", { name: pt("payNow", "ko") }).click();
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "pay");
  expect(await lastLineWords(page.getByRole("heading", { name: pt("payTitle", "ko") }))).not.toHaveLength(1);
  await s.kiosk("cardAction");
  await expect(screenOf(page)).toHaveAttribute("data-phone-screen", "done");
  expect(await lastLineWords(page.getByText(pt("pickup", "ko")))).not.toHaveLength(1);
  await ctx.close();
});

// kibo-fd's tidy table row 1: "SKYLINE AIRPORT / RAIL" left RAIL alone in the app bar at 390 and 360.
test("the airport's English app bar never leaves one word alone on its last line", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: VIEWPORTS[0], locale: "en-US", isMobile: true, hasTouch: true, extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.219" } });
  const page = await ctx.newPage();
  const created = (await (await ctx.request.post("/api/session", { data: { kioskId: "airport_rail" } })).json()) as { claimUrl: string };
  await page.goto(created.claimUrl);
  const name = page.locator("[data-phone-screen] header").getByText("SKYLINE AIRPORT RAIL", { exact: true });
  for (const vp of [VIEWPORTS[0], VIEWPORTS[1]]) {
    await page.setViewportSize(vp);
    expect(await lastLineWords(name)).not.toHaveLength(1);
  }
  await ctx.close();
});

