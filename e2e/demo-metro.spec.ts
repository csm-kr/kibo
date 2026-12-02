import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { chromium, expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import type { CartLine } from "@/types/session";
import { buttonWithText, command, kioskRoot, readClaim } from "./helpers";

// The metro ticket machine (data/kiosks/jp_metro.json, docs/UX.md Flow C, USER_JOURNEY J2): 45 real place names in
// and around Tokyo in five fare bands (no lines) on a fictional operator's machine, a screen that starts in Japanese, illustrative
// fares in yen. One sentence in the visitor's own language needs several decisions at once (adults and a child, round
// trip, a day pass), and the Japanese screen shows exactly those lines and the right total. No model calls in the
// first tests: the AI's tool calls go through the API with the demo's device token. The @live tests need
// E2E_LIVE=1: two type the sentence to real Gemini, the others speak to real Gemini Live through Chromium's fake
// microphone.

const HERO = {
  ko: "아사쿠사까지 어른 둘, 아이 하나 왕복이요. 그리고 1일권도 한 장 주세요.",
  en: "Two adults and one child to Asakusa, round trip, and one day pass.",
};
/** What the hero sentence orders: 2 x 360 + 180 + 940 = 1,840 yen (data/kiosks/jp_metro.json). */
const HERO_LINES = [
  { itemId: "asakusa", variant: "single", qty: 2, selections: { ticket: ["adult_round"] } },
  { itemId: "asakusa", variant: "single", qty: 1, selections: { ticket: ["child_round"] } },
  { itemId: "day_pass", variant: "single", qty: 1, selections: { passenger: ["adult"] } },
];
const HERO_CART = ["asakusa adult_round x2", "asakusa child_round x1", "day_pass adult x1"];
const cartText = (cart: CartLine[]) => cart.map((l) => `${l.itemId} ${Object.values(l.selections).flat().join("+")} x${l.qty}`);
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
  await expect(page.getByRole("link", { name: /KOHAKU METRO · ticket machine/ })).toHaveAttribute("aria-current", "true");
  const created = page.waitForResponse((r) => r.url().endsWith("/api/session") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Try it on this screen" }).click();
  const json = (await (await created).json()) as DemoSession & { ok: boolean };
  expect(json.ok).toBe(true);
  await expect(page.getByRole("heading", { name: "Ticket machine · as installed" })).toBeVisible();
  // A ticket machine never asks eat-in or take-out: the phone goes straight to talking. A cold dev server compiles the
  // session stream first, which took longer than the default 5 s when this was the run's first test.
  await expect(phoneScreen(page)).toHaveAttribute("data-phone-screen", "talk", { timeout: 30_000 });
  return json;
}

/** The Japanese kiosk half after the hero sentence: three lines, all in view at once, four tickets, 1,840 yen. */
async function expectHeroOnKiosk(page: Page) {
  const root = kioskRoot(page);
  await expect(root).toHaveAttribute("data-screen", "menu");
  await expect(root).toHaveAttribute("lang", "ja");
  await expect(root.getByText("4枚選択")).toBeVisible();
  const cart = root.getByRole("region", { name: "選択した乗車券" });
  await expect(cart).toContainText("1,840円");
  const chips = cart.locator("li");
  await expect(chips).toHaveCount(3);
  await expect(chips).toHaveText([/浅草 ×2\s*大人往復/, /浅草 ×1\s*こども往復/, /1日乗車券 ×1\s*940円/]);
  // Each chip whole: the row does not scroll, so neither fade is drawn. 0.98: /demo draws the canvas scaled, and a
  // chip's edge can land on a fraction of a pixel.
  for (const chip of await chips.all()) await expect(chip).toBeInViewport({ ratio: 0.98 });
  await expect(cart.locator("[data-cart-more], [data-cart-before]")).toHaveCount(0);
}

/** The hero order as the AI sends it: one addToCart per ticket kind, in one turn. */
async function sendHero(request: APIRequestContext, s: DemoSession, utteranceSeq: number) {
  let last = { total: 0, cart: [] as CartLine[] };
  for (const args of HERO_LINES) {
    last = (await command(request, s.deviceToken, { sessionId: s.sessionId, type: "addToCart", args, source: "voice", utteranceSeq })) as typeof last;
  }
  return last;
}

test.describe("on /demo", () => {
  test.use({
    viewport: { width: 1440, height: 900 },
    // Its own address for the dev server's per-IP limit (docs/RULE.md R-005).
    extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.210" },
  });

  test("the compound order: the Japanese kiosk shows its three lines and 1,840 yen; the phone confirms, the card pays", async ({ page, request }) => {
    const s = await startMetroDemo(page);
    await expect(page.getByRole("button", { name: HERO.en })).toBeVisible();
    await expect(page.getByText("Eat here or take out?")).toHaveCount(0);
    // The machine starts in Japanese, on its cheapest fare band: a fare table of kanji signs.
    const root = kioskRoot(page);
    await expect(root).toHaveAttribute("lang", "ja");
    await expect(root.getByRole("button", { name: "180〜200円", exact: true })).toHaveAttribute("aria-current", "true");
    await expect(buttonWithText(root, "浅草")).toContainText("あさくさ");
    await expect(buttonWithText(root, "浅草")).toContainText("180円");

    const added = await sendHero(request, s, 1);
    expect(added.total).toBe(1840);
    expect(cartText(added.cart)).toEqual(HERO_CART);
    // The last change is the pass: the banner names it and its chip has the ring. The screen stays on the fare band of
    // the place the same sentence asked for, with its sign in view, not on the pass's tab with one tile (11-27).
    await expect(root.getByText("AIが選びました: 1日乗車券")).toBeVisible();
    await expect(root.getByRole("button", { name: "180〜200円", exact: true })).toHaveAttribute("aria-current", "true");
    await expect(root.getByRole("button", { name: "1日券", exact: true })).not.toHaveAttribute("aria-current", "true");
    await expect(buttonWithText(root, "浅草")).toBeInViewport({ ratio: 0.98 });
    await expect(buttonWithText(root, "浅草")).not.toHaveClass(/k-ring/);
    await expect(root.getByRole("region", { name: "選択した乗車券" }).locator("li[data-ring]")).toHaveText(/1日乗車券 ×1/);
    await expectHeroOnKiosk(page);
    // KIBO's English line under the Japanese banner.
    await expect(root.locator("[data-kiosk-subtitle]")).toHaveText(/AI chose: 1-day pass · Adult/);
    // The phone, in English: the place and the ticket kinds from the data, tickets counted as tickets, and yen.
    const cart = page.getByRole("region", { name: "Your tickets" });
    // The title says "tickets", the count after it is the number (11-27).
    await expect(cart.getByRole("heading")).toHaveText("Your tickets · 4");
    await expect(cart.locator("li")).toHaveCount(3);
    await expect(cart.getByText("Adult round trip", { exact: true })).toBeVisible();
    await expect(cart.getByText("Child round trip", { exact: true })).toBeVisible();
    await expect(cart.getByText("1-day pass", { exact: true })).toBeVisible();
    await expect(cart).toContainText("Total¥1,840");
    await expect(page.locator("[data-kiosk-step]")).not.toContainText(/₩|won/i);
    await expectNoWon(page, "after the order");

    await command(request, s.deviceToken, { sessionId: s.sessionId, type: "requestCheckout", args: {}, source: "voice", utteranceSeq: 2 });
    await expect(page.getByRole("heading", { name: "Please check your tickets" })).toBeVisible();
    // R-009: the total and [Yes, pay now] are in view without scrolling at 1440x900, with three lines on the card.
    await expect(page.getByRole("button", { name: "Yes, pay now" })).toBeInViewport({ ratio: 1 });
    await expect(phoneScreen(page).getByText("¥1,840").last()).toBeInViewport({ ratio: 1 });
    await expect(root).toHaveAttribute("data-screen", "review");
    await expect(root.getByRole("heading", { name: "購入内容をご確認ください" })).toBeVisible();
    await expect(root.locator("ul > li")).toHaveCount(3);
    await expect(root.getByText("大人往復", { exact: true })).toBeVisible();
    await expect(root.getByText("こども往復", { exact: true })).toBeVisible();
    await expect(root.getByText("1,840円", { exact: true }).last()).toBeVisible();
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
    await expect(canvas(page).getByText("1,840円").first()).toBeVisible();
    await expectNoWon(page, "the reference number");

    const others = page.getByRole("navigation", { name: "Try another place" });
    await expect(others.getByRole("link")).toHaveText(["Burger shop", "Japan rail connections"]);
    await expect(page.getByRole("link", { name: "Open two-device mode" })).toHaveAttribute("href", "/kiosk?k=jp_metro");
  });

  test("a Korean phone says the same order in Korean and in yen (엔); a follow-up changes the same lines, never adds one", async ({ page, request }) => {
    const s = await startMetroDemo(page);
    await page.getByRole("button", { name: "Language and text size: English" }).click();
    await page.getByRole("dialog", { name: "Language and text size" }).getByRole("button", { name: /^한국어/ }).click();
    await expect(page.getByRole("button", { name: HERO.ko })).toBeVisible();
    const hero = await sendHero(request, s, 1);
    const [adults, child, pass] = hero.cart.map((l) => l.lineId);
    const cart = page.getByRole("region", { name: "내 승차권" });
    await expect(cart.getByRole("heading")).toContainText("4장");
    await expect(cart.getByText("아사쿠사", { exact: true })).toHaveCount(2);
    await expect(cart.getByText("어른 왕복", { exact: true })).toBeVisible();
    await expect(cart.getByText("어린이 왕복", { exact: true })).toBeVisible();
    await expect(cart.getByText("1일 승차권", { exact: true })).toBeVisible();
    await expect(cart).toContainText("1,840엔");
    // The phone's language is the phone's: the machine stays Japanese.
    await expectHeroOnKiosk(page);
    await expectNoWon(page, "Korean phone");

    // "Make it three adults": the adult line changes; the three lines keep their ids.
    const three = (await command(request, s.deviceToken, { sessionId: s.sessionId, type: "updateCart", args: { lineId: adults, changes: { qty: 3 } }, source: "voice", utteranceSeq: 2 })) as { total: number; cart: CartLine[] };
    expect(three.cart.map((l) => l.lineId)).toEqual([adults, child, pass]);
    expect(three.total).toBe(2200);
    const root = kioskRoot(page);
    const chips = root.getByRole("region", { name: "選択した乗車券" }).locator("li");
    await expect(chips).toHaveText([/浅草 ×3\s*大人往復/, /浅草 ×1\s*こども往復/, /1日乗車券 ×1\s*940円/]);
    await expect(root.getByText("5枚選択")).toBeVisible();
    await expect(cart).toContainText("2,200엔");
    // "No child after all": that line goes; the other two stay as they are.
    const noChild = (await command(request, s.deviceToken, { sessionId: s.sessionId, type: "removeFromCart", args: { lineId: child }, source: "voice", utteranceSeq: 3 })) as { total: number; cart: CartLine[] };
    expect(noChild.cart.map((l) => l.lineId)).toEqual([adults, pass]);
    expect(noChild.total).toBe(2020);
    await expect(chips).toHaveText([/浅草 ×3\s*大人往復/, /1日乗車券 ×1\s*940円/]);
    await expect(cart.locator("li")).toHaveCount(2);

    await command(request, s.deviceToken, { sessionId: s.sessionId, type: "requestCheckout", args: {}, source: "voice", utteranceSeq: 4 });
    await expect(page.getByRole("heading", { name: "승차권을 확인해 주세요" })).toBeVisible();
    await expect(phoneScreen(page)).toContainText("2,020엔");
    await expect(root.getByText("2,020円", { exact: true }).last()).toBeVisible();
    await expectNoWon(page, "Korean phone, the review");
  });

  for (const [language, sentence] of Object.entries(HERO)) {
    test(`@live typing the compound order in ${language === "ko" ? "Korean" : "English"} reaches real Gemini and the Japanese kiosk shows its three lines and 1,840 yen`, async ({ page }) => {
      test.skip(process.env.E2E_LIVE !== "1", "calls real Gemini; run with E2E_LIVE=1");
      await startMetroDemo(page);
      await page.getByRole("textbox", { name: "Type your order" }).fill(sentence);
      await page.getByRole("button", { name: "Send" }).click();
      await expect(kioskRoot(page).getByText("4枚選択")).toBeVisible({ timeout: 90_000 });
      await expectHeroOnKiosk(page);
      await expectNoWon(page, `typed ${language}`);
    });
  }
});

test.describe("the kiosk by touch", () => {
  test.use({
    viewport: { width: 1080, height: 1920 },
    extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.211" },
  });

  // The touch side of "N taps on a Japanese screen against one sentence": the same order as the hero sentence, by the
  // method of e2e/kiosk-touch-efficient.spec.ts (the kiosk's own counter on `&demo=1`: taps on buttons after K1 until
  // the card is paid, efficient path). With the start tap on K1 and the receipt answer on K8 a person taps 16 times.
  // Nothing is written to evidence/.
  test("the compound order by touch on the Japanese screen: 14 counted taps for what one sentence orders", async ({ page }) => {
    await page.goto("/kiosk?k=jp_metro&demo=1");
    const root = kioskRoot(page);
    await page.getByRole("button", { name: /画面をタッチして購入/ }).click();
    await expect(root).toHaveAttribute("data-screen", "menu");
    // Two adults, round trip: the tile, the kind, one more, select.
    await buttonWithText(root, "浅草").click();
    const sheet = page.getByRole("dialog", { name: "浅草" });
    await buttonWithText(sheet, "大人往復").click();
    await sheet.getByRole("button", { name: "1つ増やす" }).click();
    await sheet.getByRole("button", { name: "選択", exact: true }).click();
    await expect(sheet).toBeHidden();
    // One child, round trip.
    await buttonWithText(root, "浅草").click();
    await buttonWithText(sheet, "こども往復").click();
    await sheet.getByRole("button", { name: "選択", exact: true }).click();
    await expect(sheet).toBeHidden();
    // The day pass is on its own tab; adult is its default.
    await root.getByRole("button", { name: "1日券", exact: true }).click();
    await buttonWithText(root, "1日乗車券").click();
    await page.getByRole("dialog", { name: "1日乗車券" }).getByRole("button", { name: "選択", exact: true }).click();
    await expect(root.getByText("4枚選択")).toBeVisible();

    const checkout = page.waitForResponse((r) => r.url().endsWith("/api/command") && r.request().postDataJSON()?.type === "requestCheckout");
    await root.getByRole("button", { name: "購入する", exact: true }).click();
    const reply = (await (await checkout).json()) as { total: number; cart: CartLine[] };
    expect(reply.total).toBe(1840);
    expect(cartText(reply.cart)).toEqual(HERO_CART);
    await expect(root.getByText("1,840円", { exact: true }).last()).toBeVisible();
    await root.getByRole("button", { name: "お支払い", exact: true }).click();
    await root.getByRole("button", { name: "カード", exact: true }).click();
    await root.getByRole("button", { name: "カードを入れる" }).click();
    await expect(root).toHaveAttribute("data-screen", "done");
    await root.getByRole("button", { name: "発行しない" }).click();
    await expect(root.getByRole("heading", { name: "受付番号" })).toBeVisible();
    expect(Number(await page.locator("[data-demo-counter]").getAttribute("data-taps"))).toBe(14);
  });

  test("starts in 日本語 and offers English and 한국어; five fare bands of signs in fare order, four ticket kinds and the total in yen", async ({ page }) => {
    await page.goto("/kiosk?k=jp_metro");
    const root = kioskRoot(page);
    await readClaim(page);
    const languages = root.getByRole("group", { name: "言語" }).getByRole("button");
    await expect(languages).toHaveText(["日本語", "English", "한국어"]);
    await expect(page.getByRole("button", { name: "日本語" })).toHaveAttribute("aria-pressed", "true");
    await expect(root).toHaveAttribute("lang", "ja");
    await expect(root.getByRole("heading", { name: "上野から きっぷうりば" })).toBeVisible();
    await expect(root.getByText("940円")).toBeVisible();
    await expectNoWon(root, "K1");

    // K3: five fare bands and the day pass; each sign shows the kanji, its reading and the adult one-way fare, cheapest
    // first across the bands, so the whole machine reads as one fare table.
    await page.getByRole("button", { name: /画面をタッチして購入/ }).click();
    await expect(root).toHaveAttribute("data-screen", "menu");
    await expect(root.getByRole("navigation", { name: "乗車券の種類" }).getByRole("button")).toHaveText(["180〜200円", "220〜260円", "280〜300円", "340〜400円", "480〜600円", "1日券"]);
    const all: number[] = [];
    for (const [band, lo, hi] of [["180〜200円", 180, 200], ["220〜260円", 220, 260], ["280〜300円", 280, 300], ["340〜400円", 340, 400], ["480〜600円", 480, 600]] as const) {
      await root.getByRole("navigation", { name: "乗車券の種類" }).getByRole("button", { name: band, exact: true }).click();
      const fares = (await root.locator("[data-item-id]").allInnerTexts()).map((t) => Number(t.match(/([\d,]+)円/)?.[1].replace(",", "")));
      expect(fares.length, band).toBeGreaterThanOrEqual(7);
      for (const f of fares) expect(f >= lo && f <= hi, `${band} ${f}`).toBe(true);
      all.push(...fares);
    }
    expect(all.length).toBe(45);
    expect(all).toEqual([...all].sort((a, b) => a - b));
    await expect(buttonWithText(root, "八王子")).toContainText("はちおうじ");
    await expect(buttonWithText(root, "八王子")).toContainText("600円");

    // K4: one step, the ticket kind with the count. A child is half the fare; a round trip is twice the one way.
    await buttonWithText(root, "八王子").click();
    const sheet = page.getByRole("dialog", { name: "八王子" });
    await expect(sheet.getByText("ステップ 1/1 · 券種")).toBeVisible();
    await expect(buttonWithText(sheet, "大人片道")).toHaveAttribute("aria-pressed", "true");
    await expect(buttonWithText(sheet, "大人片道")).toContainText("600円");
    await expect(buttonWithText(sheet, "こども片道")).toContainText("300円");
    await expect(buttonWithText(sheet, "大人往復")).toContainText("1,200円");
    await expect(buttonWithText(sheet, "こども往復")).toContainText("600円");
    await buttonWithText(sheet, "こども往復").click();
    await sheet.getByRole("button", { name: "1つ増やす" }).click();
    await expectNoWon(sheet, "K4");
    await sheet.getByRole("button", { name: "選択", exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(root.getByText("2枚選択")).toBeVisible();

    // K6 to K8 in Japanese and yen: two child round trips to the farthest place, 2 x 600.
    const checkout = page.waitForResponse((r) => r.url().endsWith("/api/command") && r.request().postDataJSON()?.type === "requestCheckout");
    await root.getByRole("button", { name: "購入する", exact: true }).click();
    expect((await (await checkout).json()).total).toBe(1200);
    await expect(root.getByRole("heading", { name: "購入内容をご確認ください" })).toBeVisible();
    await expect(root.getByText("1,200円", { exact: true }).last()).toBeVisible();
    await expectNoWon(root, "K6");
    await root.getByRole("button", { name: "お支払い", exact: true }).click();
    await root.getByRole("button", { name: "カード", exact: true }).click();
    await expectNoWon(root, "K7");
    await root.getByRole("button", { name: "カードを入れる" }).click();
    await expect(root).toHaveAttribute("data-screen", "done");
    await root.getByRole("button", { name: "発行しない" }).click();
    await expect(root.getByRole("heading", { name: "受付番号" })).toBeVisible();
    await expect(root.getByText("1,200円").first()).toBeVisible();
    await expectNoWon(root, "K8");
  });

  test("English and Korean screens keep the kanji on each sign, with the reading and the fare in ¥ and 엔", async ({ page }) => {
    await page.goto("/kiosk?k=jp_metro");
    const root = kioskRoot(page);
    await readClaim(page);
    await page.getByRole("button", { name: "English" }).click();
    await expect(root).toHaveAttribute("lang", "en");
    await expect(root.getByText("¥940")).toBeVisible();
    await page.getByRole("button", { name: /Buy by touch/ }).click();
    await root.getByRole("button", { name: "¥280–300", exact: true }).click();
    await expect(buttonWithText(root, "Shinjuku")).toContainText("新宿");
    await expect(buttonWithText(root, "Shinjuku")).toContainText("¥280");
    await expect(buttonWithText(root, "Shinjuku").locator("[lang=ja]")).toHaveText("新宿");
    await expectNoWon(root, "English K3");
    // Nothing chosen yet, so [Start over] goes straight back to K1, which keeps the language.
    await root.getByRole("button", { name: "Start over" }).click();
    await expect(root).toHaveAttribute("data-screen", "attract");

    await page.getByRole("button", { name: "한국어" }).click();
    await expect(root).toHaveAttribute("lang", "ko");
    await expect(root.getByText("940엔")).toBeVisible();
    await page.getByRole("button", { name: /화면을 눌러서 구매/ }).click();
    await root.getByRole("button", { name: "280–300엔", exact: true }).click();
    await expect(buttonWithText(root, "신주쿠")).toContainText("新宿");
    await expect(buttonWithText(root, "신주쿠")).toContainText("280엔");
    await expectNoWon(root, "Korean K3");
  });
});

// Real Gemini Live, as e2e/voice.live.spec.ts does for MALO: Chromium's fake microphone plays a synthetic TTS
// sentence (no real person's voice). These runs are a check of this kiosk, not a latency measurement: nothing is
// written to evidence/. Only metro-en.wav is committed (scripts/make-voice-fixtures.ts says why); the other takes are
// read from METRO_FIXTURE_DIR when it is set, and their tests are skipped without them. Every run appends its cart,
// commands, what KIBO said after the order (`kibo`: the spoken total is read from there, since the transcript may
// write the number in words) and what the phone showed to METRO_LIVE_LOG when that is set, pass or fail (I-449).
const SIMPLE_CART = ["shinjuku adult_oneway x2"];
const SPOKEN = [
  { fixture: "metro-en", ip: "192.0.2.213", says: HERO.en, want: HERO_CART },
  { fixture: "metro-ko", ip: "192.0.2.212", says: HERO.ko, want: HERO_CART },
  { fixture: "metro-simple-en", ip: "192.0.2.218", says: "Two adults to Shinjuku, please.", want: SIMPLE_CART },
  { fixture: "metro-simple-ko", ip: "192.0.2.219", says: "신주쿠까지 어른 두 장 주세요.", want: SIMPLE_CART },
] as const;

for (const { fixture, ip, says, want } of SPOKEN) {
  test(`@live a spoken order (${fixture}) puts exactly what was said on the Japanese kiosk`, async ({}, info) => {
    test.skip(process.env.E2E_LIVE !== "1", "calls real Gemini Live; run with E2E_LIVE=1");
    const wav = [process.env.METRO_FIXTURE_DIR, join(process.cwd(), "e2e/fixtures")].flatMap((d) => (d ? [join(d, `${fixture}.wav`)] : [])).find((f) => existsSync(f));
    test.skip(!wav, `no fixture ${fixture}.wav`);
    const browser = await chromium.launch({
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        `--use-file-for-fake-audio-capture=${wav}`,
        "--autoplay-policy=no-user-gesture-required",
      ],
    });
    let cart: CartLine[] = [];
    // Commands the page sent, as "type:result code", in order (explains a failure).
    const commands: string[] = [];
    let bubbles: string[] = [];
    let kibo: string[] = [];
    let choices: string[] = [];
    // The kiosk's current tab once the order is in (11-27: it stays on the place's fare band, not on the pass).
    let tab = "";
    try {
      const context = await browser.newContext({
        baseURL: info.project.use.baseURL,
        viewport: { width: 1440, height: 900 },
        extraHTTPHeaders: { "X-Forwarded-For": ip },
      });
      const page = await context.newPage();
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
      // The page sends the sentence once (e2eMarks). The result is what the cart holds once the AI has sent nothing
      // more for 5 s (a compound order arrives as several commands) and its spoken reply is on the phone. That
      // bubble is written when the turn ends, so a long read-back comes well after the last command; the opening
      // greeting made its own bubble before, so only a bubble newer than the first command counts (round 2 logged
      // the cart 5 s after the last command, before the reply was written, and the logs had no KIBO line).
      const deadline = Date.now() + 90_000;
      const model = page.locator('[data-bubble="model"]');
      let seen = -1;
      let quietSince = Date.now();
      let modelBefore = -1;
      while (Date.now() < deadline) {
        if (commands.length !== seen) {
          seen = commands.length;
          quietSince = Date.now();
          if (modelBefore < 0 && seen > 0) modelBefore = await model.count();
        }
        if (seen > 0 && Date.now() - quietSince > 5_000 && ((await model.count()) > modelBefore || Date.now() - quietSince > 40_000)) break;
        await page.waitForTimeout(250);
      }
      // What KIBO said after the order, as the phone shows it (Live's own transcript of its speech).
      kibo = modelBefore >= 0 ? (await model.allInnerTexts()).slice(modelBefore) : [];
      bubbles = await page.locator("[data-bubble]").allInnerTexts();
      choices = await page.locator("[data-choices] button").allInnerTexts();
      tab = (await kioskRoot(page).getByRole("navigation", { name: "乗車券の種類" }).locator('button[aria-current="true"]').allInnerTexts()).join("|").replace(/\s+/g, "");
      await mic.click();
      await expect(mic).toHaveAttribute("data-voice-state", "off");
      expect(cartText(cart), `commands=[${commands.join(", ")}] choices=[${choices.join(" | ")}] bubbles=[${bubbles.join(" | ")}]`).toEqual(want);
      if (want === HERO_CART) {
        await expectHeroOnKiosk(page);
        expect(tab, "the kiosk's tab after the spoken order").toBe("180〜200円");
      }
      await expectNoWon(page, fixture);
    } finally {
      if (process.env.METRO_LIVE_LOG) {
        const total = cart.reduce((n, l) => n + l.unitPrice * l.qty, 0);
        appendFileSync(process.env.METRO_LIVE_LOG, `${JSON.stringify({ at: new Date().toISOString(), fixture, says, want, cart: cartText(cart), total, tab, commands, choices, kibo, bubbles })}\n`);
      }
      await browser.close();
    }
  });
}
