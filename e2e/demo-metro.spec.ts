import { existsSync } from "node:fs";
import { join } from "node:path";
import { chromium, expect, test, type Locator, type Page } from "@playwright/test";
import type { CartLine } from "@/types/session";
import { buttonWithText, command, kioskRoot, readClaim } from "./helpers";

// The metro ticket machine (data/kiosks/jp_metro.json, docs/UX.md Flow C, USER_JOURNEY J2): 16 stations whose fare
// depends on the station, a screen that starts in Japanese, prices in yen. One sentence in the visitor's own language
// ("Two adults to Hotarusawa") picks the right ticket, and the Japanese screen follows. No model calls in the first
// three tests: the AI's tool calls go through the API with the demo's device token. The @live tests need E2E_LIVE=1:
// two type the sentence to real Gemini, two speak it to real Gemini Live through Chromium's fake microphone.

const HERO = { ko: "호타루사와까지 어른 두 장 주세요.", en: "Two adults to Hotarusawa, please." };
/** Won in any form a screen writes it (a Korean price, the sign, the Japanese word, the English word). */
const WON = /[\d,]\s?원|₩|ウォン|\bwon\b/i;

interface DemoSession {
  sessionId: string;
  kioskToken: string;
  deviceToken: string;
}

const phoneScreen = (page: Page) => page.locator("[data-phone-screen]");
const canvas = (page: Page) => page.locator("[data-kiosk-canvas]");

/** A yen kiosk never writes won, on the kiosk half or the phone half. */
async function expectNoWon(scope: Page | Locator, where: string) {
  const text = await ("page" in scope ? scope : scope.locator("body")).innerText();
  expect(text.match(WON)?.[0] ?? null, `${where}: won on a yen kiosk`).toBeNull();
}

async function startMetroDemo(page: Page, query = ""): Promise<DemoSession> {
  await page.goto(`/demo?k=jp_metro${query}`);
  await expect(page.getByRole("heading", { name: "Don't learn the kiosk. Just talk." })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("link", { name: /KOHAKU METRO/ })).toHaveAttribute("aria-current", "true");
  const created = page.waitForResponse((r) => r.url().endsWith("/api/session") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Try it on this screen" }).click();
  const json = (await (await created).json()) as DemoSession & { ok: boolean };
  expect(json.ok).toBe(true);
  await expect(page.getByRole("heading", { name: "Ticket machine · unchanged" })).toBeVisible();
  // A ticket machine never asks eat-in or take-out: the phone goes straight to talking. A cold dev server compiles the
  // session stream first, which took longer than the default 5 s when this was the run's first test.
  await expect(phoneScreen(page)).toHaveAttribute("data-phone-screen", "talk", { timeout: 30_000 });
  return json;
}

/** The Japanese kiosk half after "two adults to Hotarusawa": the station's tile ringed, two tickets, 2 x 260 yen. */
async function expectTwoAdultsOnKiosk(page: Page) {
  const root = kioskRoot(page);
  await expect(root).toHaveAttribute("data-screen", "menu");
  await expect(root).toHaveAttribute("lang", "ja");
  await expect(root.getByRole("button", { name: "こもれび線", exact: true })).toHaveAttribute("aria-current", "true");
  await expect(buttonWithText(root, "蛍沢")).toContainText("260円");
  await expect(root.getByText("2枚選択")).toBeVisible();
  const chips = root.getByRole("region", { name: "選択した乗車券" }).locator("li");
  await expect(chips).toHaveCount(1);
  await expect(chips.first()).toHaveText(/蛍沢 ×2\s*520円/);
}

test.describe("on /demo", () => {
  test.use({
    viewport: { width: 1440, height: 900 },
    // Its own address for the dev server's per-IP limit (docs/RULE.md R-005).
    extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.210" },
  });

  test("two adults to a station: the Japanese kiosk shows the ticket, the count and the yen total; the phone confirms, the card pays", async ({ page, request }) => {
    const s = await startMetroDemo(page);
    await expect(page.getByRole("button", { name: HERO.en })).toBeVisible();
    await expect(page.getByText("Eat here or take out?")).toHaveCount(0);
    // The machine starts in Japanese, on its first line.
    const root = kioskRoot(page);
    await expect(root).toHaveAttribute("lang", "ja");
    await expect(root.getByRole("button", { name: "うみかぜ線", exact: true })).toHaveAttribute("aria-current", "true");

    let seq = 0;
    const ai = (type: string, args: object = {}) =>
      command(request, s.deviceToken, { sessionId: s.sessionId, type, args, source: "voice", utteranceSeq: ++seq });

    // What the AI sends for the hero sentence.
    const added = await ai("addToCart", { itemId: "hotarusawa", variant: "single", qty: 2, selections: { passenger: ["adult"] } });
    expect(added.total).toBe(520);
    // The kiosk moved to the station's own line and ringed its tile.
    await expect(buttonWithText(root, "蛍沢")).toHaveClass(/k-ring/);
    await expect(root.getByText("AIが選びました: 蛍沢")).toBeVisible();
    await expectTwoAdultsOnKiosk(page);
    // KIBO's English line under the Japanese banner, in yen.
    await expect(root.locator("[data-kiosk-subtitle]")).toHaveText(/AI chose: Hotarusawa · Adult/);
    // The phone, in English: the station and the passenger from the data, and yen (2 x ¥260).
    const cart = page.getByRole("region", { name: "Your tickets" });
    await expect(cart.getByText("Hotarusawa", { exact: true })).toBeVisible();
    await expect(cart.getByText("Adult", { exact: true })).toBeVisible();
    await expect(cart).toContainText("Total¥520");
    await expect(page.locator("[data-kiosk-step]")).not.toContainText(/₩|won/i);
    await expectNoWon(page, "after the order");

    // A child is its own line at half fare: 2 x 260 + 130.
    const withChild = await ai("addToCart", { itemId: "hotarusawa", variant: "single", qty: 1, selections: { passenger: ["child"] } });
    expect(withChild.total).toBe(650);
    await expect(root.getByText("3枚選択")).toBeVisible();
    await expect(cart).toContainText("Total¥650");

    await ai("requestCheckout");
    await expect(page.getByRole("heading", { name: "Please check your tickets" })).toBeVisible();
    // R-009: the total and [Yes, pay now] are in view without scrolling at 1440x900.
    await expect(page.getByRole("button", { name: "Yes, pay now" })).toBeInViewport({ ratio: 1 });
    await expect(phoneScreen(page)).toContainText("¥650");
    await expect(root).toHaveAttribute("data-screen", "review");
    await expect(root.getByRole("heading", { name: "購入内容をご確認ください" })).toBeVisible();
    await expect(root.locator("ul > li")).toHaveCount(2);
    await expect(root.getByText("大人", { exact: true })).toBeVisible();
    await expect(root.getByText("こども (6〜11歳)", { exact: true })).toBeVisible();
    await expect(root.getByText("650円", { exact: true }).last()).toBeVisible();
    await expectNoWon(page, "the review");

    // Only the person confirms; the kiosk's own card step pays.
    await page.getByRole("button", { name: "Yes, pay now" }).click();
    await expect(root).toHaveAttribute("data-screen", "payment");
    await expect(phoneScreen(page)).toHaveAttribute("data-phone-screen", "pay");
    // The phone names the kiosk's button as the Japanese screen writes it, with its meaning.
    await expect(phoneScreen(page)).toContainText("カード");
    await expect(page.locator("[data-kiosk-step]")).toContainText("Payment: insert your card");
    await expectNoWon(page, "payment");
    await page.getByRole("button", { name: "Kiosk: insert card (demo)" }).click();
    await expect(root).toHaveAttribute("data-screen", "done");
    await expect(phoneScreen(page)).toHaveAttribute("data-phone-screen", "done");
    await expect(page.getByRole("heading", { name: "Reference number" })).toBeVisible();
    const number = (await page.locator("[data-phone-screen] p.font-display").textContent()) ?? "";
    expect(number).toMatch(/^\d{3}$/);
    await page.getByRole("button", { name: "発行しない" }).click();
    await expect(canvas(page).getByRole("heading", { name: "受付番号" })).toBeVisible();
    await expect(canvas(page).getByText(number, { exact: true })).toBeVisible();
    await expect(canvas(page).getByText("650円").first()).toBeVisible();
    await expectNoWon(page, "the reference number");

    const others = page.getByRole("navigation", { name: "Try another place" });
    await expect(others.getByRole("link")).toHaveText(["Burger shop", "Airport rail"]);
    await expect(page.getByRole("link", { name: "Open two-device mode" })).toHaveAttribute("href", "/kiosk?k=jp_metro");
  });

  test("a Korean phone says the same order in Korean and in yen (엔), never won", async ({ page, request }) => {
    const s = await startMetroDemo(page);
    await page.getByRole("button", { name: "Language and text size: English" }).click();
    await page.getByRole("dialog", { name: "Language and text size" }).getByRole("button", { name: /^한국어/ }).click();
    await expect(page.getByRole("button", { name: HERO.ko })).toBeVisible();
    await command(request, s.deviceToken, {
      sessionId: s.sessionId,
      type: "addToCart",
      args: { itemId: "hotarusawa", variant: "single", qty: 2, selections: { passenger: ["adult"] } },
      source: "voice",
      utteranceSeq: 1,
    });
    const cart = page.getByRole("region", { name: "내 승차권" });
    await expect(cart.getByText("호타루사와", { exact: true })).toBeVisible();
    await expect(cart.getByText("어른", { exact: true })).toBeVisible();
    await expect(cart).toContainText("520엔");
    // The phone's language is the phone's: the machine stays Japanese.
    await expectTwoAdultsOnKiosk(page);
    await expectNoWon(page, "Korean phone");
    await command(request, s.deviceToken, { sessionId: s.sessionId, type: "requestCheckout", args: {}, source: "voice", utteranceSeq: 2 });
    await expect(page.getByRole("heading", { name: "승차권을 확인해 주세요" })).toBeVisible();
    await expect(phoneScreen(page)).toContainText("520엔");
    await expectNoWon(page, "Korean phone, the review");
  });

  for (const [language, sentence] of Object.entries(HERO)) {
    test(`@live typing the order in ${language === "ko" ? "Korean" : "English"} reaches real Gemini and the Japanese kiosk shows two adults to that station`, async ({ page }) => {
      test.skip(process.env.E2E_LIVE !== "1", "calls real Gemini; run with E2E_LIVE=1");
      await startMetroDemo(page);
      await page.getByRole("textbox", { name: "Type your order" }).fill(sentence);
      await page.getByRole("button", { name: "Send" }).click();
      // 2 x 260, the adult fare to Hotarusawa (data/kiosks/jp_metro.json): the kiosk's own total.
      await expect(kioskRoot(page).getByText("2枚選択")).toBeVisible({ timeout: 90_000 });
      await expectTwoAdultsOnKiosk(page);
      await expectNoWon(page, `typed ${language}`);
    });
  }
});

test.describe("the kiosk by touch", () => {
  test.use({
    viewport: { width: 1080, height: 1920 },
    extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.211" },
  });

  test("starts in 日本語 and offers English and 한국어; a station's fare, a child at half fare and the total are in yen in each", async ({ page }) => {
    await page.goto("/kiosk?k=jp_metro");
    const root = kioskRoot(page);
    await readClaim(page);
    const languages = root.getByRole("group", { name: "言語" }).getByRole("button");
    await expect(languages).toHaveText(["日本語", "English", "한국어"]);
    await expect(page.getByRole("button", { name: "日本語" })).toHaveAttribute("aria-pressed", "true");
    await expect(root).toHaveAttribute("lang", "ja");
    await expect(root.getByRole("heading", { name: "こはく中央駅 きっぷうりば" })).toBeVisible();
    await expect(root.getByText("800円")).toBeVisible();
    await expectNoWon(root, "K1");

    // K3: two lines of 8 stations and the day pass; each tile shows the adult fare to its station.
    await page.getByRole("button", { name: /画面をタッチして購入/ }).click();
    await expect(root).toHaveAttribute("data-screen", "menu");
    await expect(root.getByRole("navigation", { name: "乗車券の種類" }).getByRole("button")).toHaveText(["うみかぜ線", "こもれび線", "1日券"]);
    await expect(buttonWithText(root, "錨町")).toContainText("180円");
    await root.getByRole("button", { name: "こもれび線", exact: true }).click();
    await expect(buttonWithText(root, "蛍沢")).toContainText("5駅 · 12分");
    await expect(buttonWithText(root, "蛍沢")).toContainText("260円");

    // K4: one step, the passenger with the ticket count. A child is half the fare.
    await buttonWithText(root, "蛍沢").click();
    const sheet = page.getByRole("dialog", { name: "蛍沢" });
    await expect(sheet.getByText("ステップ 1/1 · お客さま")).toBeVisible();
    await expect(buttonWithText(sheet, "大人")).toHaveAttribute("aria-pressed", "true");
    await expect(buttonWithText(sheet, "こども (6〜11歳)")).toContainText("130円");
    await sheet.getByRole("button", { name: "1つ増やす" }).click();
    await expectNoWon(sheet, "K4");
    await sheet.getByRole("button", { name: "選択", exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(root.getByText("2枚選択")).toBeVisible();

    // K6 to K8 in Japanese and yen.
    const checkout = page.waitForResponse((r) => r.url().endsWith("/api/command") && r.request().postDataJSON()?.type === "requestCheckout");
    await root.getByRole("button", { name: "購入する", exact: true }).click();
    expect((await (await checkout).json()).total).toBe(520);
    await expect(root.getByRole("heading", { name: "購入内容をご確認ください" })).toBeVisible();
    await expect(root.getByText("520円", { exact: true }).last()).toBeVisible();
    await expectNoWon(root, "K6");
    await root.getByRole("button", { name: "お支払い", exact: true }).click();
    await root.getByRole("button", { name: "カード", exact: true }).click();
    await expectNoWon(root, "K7");
    await root.getByRole("button", { name: "カードを入れる" }).click();
    await expect(root).toHaveAttribute("data-screen", "done");
    await root.getByRole("button", { name: "発行しない" }).click();
    await expect(root.getByRole("heading", { name: "受付番号" })).toBeVisible();
    await expect(root.getByText("520円").first()).toBeVisible();
    await expectNoWon(root, "K8");
  });

  test("English and Korean screens write the same fares as ¥ and 엔", async ({ page }) => {
    await page.goto("/kiosk?k=jp_metro");
    const root = kioskRoot(page);
    await readClaim(page);
    await page.getByRole("button", { name: "English" }).click();
    await expect(root).toHaveAttribute("lang", "en");
    await expect(root.getByText("¥800")).toBeVisible();
    await page.getByRole("button", { name: /Buy by touch/ }).click();
    await root.getByRole("button", { name: "Komorebi Line", exact: true }).click();
    await expect(buttonWithText(root, "Hotarusawa")).toContainText("¥260");
    await expect(buttonWithText(root, "Hotarusawa")).toContainText("5 stops · 12 min");
    await expectNoWon(root, "English K3");
    // Nothing chosen yet, so [Start over] goes straight back to K1, which keeps the language.
    await root.getByRole("button", { name: "Start over" }).click();
    await expect(root).toHaveAttribute("data-screen", "attract");

    await page.getByRole("button", { name: "한국어" }).click();
    await expect(root).toHaveAttribute("lang", "ko");
    await expect(root.getByText("800엔")).toBeVisible();
    await page.getByRole("button", { name: /화면을 눌러서 구매/ }).click();
    await root.getByRole("button", { name: "코모레비선", exact: true }).click();
    await expect(buttonWithText(root, "호타루사와")).toContainText("260엔");
    await expectNoWon(root, "Korean K3");
  });
});

// Real Gemini Live, as e2e/voice.live.spec.ts does for MALO: Chromium's fake microphone plays a synthetic TTS
// sentence (e2e/fixtures/metro-*.wav, `npm run fixtures:voice`; no real person's voice). These runs are a check of
// this kiosk, not a latency measurement: nothing is written to evidence/. The Korean sentence has no committed
// fixture yet (scripts/make-voice-fixtures.ts says why), so its test is skipped until one is there.
for (const [fixture, ip] of [["metro-ko", "192.0.2.212"], ["metro-en", "192.0.2.213"]] as const) {
  test(`@live a spoken order (${fixture}) picks two adult tickets to the station that was said, on the Japanese kiosk`, async ({}, info) => {
    test.skip(process.env.E2E_LIVE !== "1", "calls real Gemini Live; run with E2E_LIVE=1");
    const wav = join(process.cwd(), "e2e/fixtures", `${fixture}.wav`);
    test.skip(!existsSync(wav), `no fixture e2e/fixtures/${fixture}.wav`);
    const browser = await chromium.launch({
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        `--use-file-for-fake-audio-capture=${wav}`,
        "--autoplay-policy=no-user-gesture-required",
      ],
    });
    try {
      const context = await browser.newContext({
        baseURL: info.project.use.baseURL,
        viewport: { width: 1440, height: 900 },
        extraHTTPHeaders: { "X-Forwarded-For": ip },
      });
      const page = await context.newPage();
      let cart: CartLine[] = [];
      // Commands the page sent, as "type:result code", in order (explains a failure).
      const commands: string[] = [];
      page.on("response", async (res) => {
        if (res.request().method() !== "POST" || !res.url().endsWith("/api/command")) return;
        try {
          const json = (await res.json()) as { ok: boolean; cart?: CartLine[]; error?: { code: string } };
          if (json.ok && json.cart) cart = json.cart;
          commands.push(`${(JSON.parse(res.request().postData() ?? "{}") as { type?: string }).type}:${json.ok ? "ok" : json.error?.code}`);
        } catch {
          // The page closed before the body arrived.
        }
      });
      await startMetroDemo(page, "&e2e=1");
      const mic = page.locator("button[data-voice-state]");
      await mic.click();
      await expect(mic).toHaveAttribute("data-voice-state", /listening|thinking|speaking/, { timeout: 20_000 });
      // The page sends the sentence once (e2eMarks); what the cart holds once the AI has answered is the result.
      // On failure the message says what the AI did instead: its commands, the buttons it offered, how many bubbles.
      const seen = async () =>
        `cart=${cart.length} commands=[${commands.join(", ")}] choices=[${(await page.locator("[data-choices] button").allInnerTexts()).join(" | ")}] ` +
        `bubbles=${await page.locator("[data-bubble]").count()}`;
      await expect.poll(seen, { timeout: 60_000, intervals: [250] }).toMatch(/^cart=[1-9]/);
      await expect.poll(() => page.evaluate(() => window.__kiboVoiceTimings?.firstAudio != null), { timeout: 30_000 }).toBe(true);
      await mic.click();
      await expect(mic).toHaveAttribute("data-voice-state", "off");
      expect(cart.map((l) => `${l.itemId} ${l.selections.passenger?.join()} x${l.qty}`)).toEqual(["hotarusawa adult x2"]);
      await expectTwoAdultsOnKiosk(page);
      await expectNoWon(page, fixture);
    } finally {
      await browser.close();
    }
  });
}
