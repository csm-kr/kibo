import { randomUUID } from "node:crypto";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { chromium, type Page } from "@playwright/test";
import { sheetsSettled, startShotsServer } from "./shotsServer";

// Real product screenshots for the landing page (`npm run shots:landing`). Starts the local production build with the
// in-memory store (scripts/shotsServer.ts; `SHOTS_DEV=1` for a dev server), drives every state through the API the way the E2E specs do (no model calls), and writes
// .webp files to public/landing/. Never mockups: every image is the running app.

let BASE = "";
const OUT = "public/landing";
/** Each image must stay under this size (the step's budget). */
const MAX_BYTES = 300 * 1024;

async function api<T>(path: string, body: object, token?: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!json.ok) throw new Error(`${path}: ${JSON.stringify(json.error)}`);
  return json as T;
}

/** The phone's AI tool call, as /api/chat or Gemini Live would send it. */
function phoneAi(sessionId: string, deviceToken: string) {
  return (type: string, args: object, utteranceSeq: number) =>
    api("/api/command", { sessionId, commandId: randomUUID(), type, args, source: "voice", utteranceSeq }, deviceToken);
}

const heroLines = [
  { itemId: "cheese_burger", variant: "set", qty: 1, selections: { drink: ["zero_cola"], ingredients: ["no_pickles"] } },
  { itemId: "cheese_burger", variant: "set", qty: 1, selections: { drink: ["cider"] } },
];

/** Waits for web fonts and every image on the page, so no photo is caught half-loaded. */
async function settled(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => [...document.images].every((img) => img.complete && img.naturalWidth > 0));
  await sheetsSettled(page);
}

/** Re-encodes a PNG screenshot as WebP at the given size, in the browser's own encoder (no extra dependency). */
async function saveWebp(encoder: Page, png: Buffer, name: string, width: number, height: number) {
  const dataUrl = await encoder.evaluate(
    async ({ src, width, height }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("no 2d context");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, width, height);
      return canvas.toDataURL("image/webp", 0.82);
    },
    { src: `data:image/png;base64,${png.toString("base64")}`, width, height },
  );
  const path = `${OUT}/${name}.webp`;
  writeFileSync(path, Buffer.from(dataUrl.split(",")[1], "base64"));
  const bytes = statSync(path).size;
  console.log(`${path} ${width}x${height} ${Math.round(bytes / 1024)} KB`);
  if (bytes > MAX_BYTES) throw new Error(`${path} is over ${MAX_BYTES / 1024} KB`);
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const server = await startShotsServer();
  BASE = server.base;
  const browser = await chromium.launch();
  try {
    const encoder = await browser.newPage();

    // Kiosk: K1 attract with the QR, then K3 with the AI highlight right after the phone's two lines.
    const kioskCtx = await browser.newContext({ viewport: { width: 1080, height: 1920 } });
    const kiosk = await kioskCtx.newPage();
    await kiosk.goto(`${BASE}/kiosk?k=malo`);
    const qr = kiosk.locator("img[data-claim-url]");
    await qr.waitFor({ timeout: 120_000 });
    await kiosk.getByRole("button", { name: /화면을 눌러서 주문/ }).and(kiosk.locator(":enabled")).waitFor();
    await settled(kiosk);
    // Each "How it works" picture is one region, not a whole screen, so its text stays readable on / (I-136).
    const qrCard = await qr.locator("xpath=..").boundingBox();
    if (!qrCard) throw new Error("no QR card");
    const attract = { x: Math.max(0, qrCard.x - 24), y: qrCard.y - 24, width: 540, height: 810 };
    await saveWebp(encoder, await kiosk.screenshot({ clip: attract }), "kiosk-attract", 540, 810);

    const claimUrl = new URL((await qr.getAttribute("data-claim-url")) ?? "");
    const sessionId = claimUrl.searchParams.get("s") ?? "";
    const claimed = await api<{ deviceToken: string }>("/api/session/claim", {
      sessionId,
      claimToken: claimUrl.hash.replace(/^#t=/, ""),
    });
    const kioskAi = phoneAi(sessionId, claimed.deviceToken);
    await kioskAi("setDineOption", { option: "eat_in" }, 1);
    await kiosk.locator('[data-screen="menu"]').waitFor();
    await kioskAi("addToCart", heroLines[0], 2);
    await kioskAi("addToCart", heroLines[1], 2);
    // Taken inside the 2 s highlight of the second line.
    await kiosk.locator(".k-ring").first().waitFor();
    await settled(kiosk);
    // Below the header, full width so KIBO's English subtitle row is whole (14-final:0): the "AI가 담았어요" line, the
    // subtitle and the ringed tile, 4:3.
    const highlight = { x: 0, y: 144, width: 1080, height: 810 };
    await saveWebp(encoder, await kiosk.screenshot({ clip: highlight }), "kiosk-ai-highlight", 820, 615);
    await kioskCtx.close();

    // Phone: P3 with the two-line cart, then P4 the confirm card. Text mode, so no Live connection is opened.
    const phoneCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      locale: "en-US",
      isMobile: true,
      hasTouch: true,
    });
    const phone = await phoneCtx.newPage();
    const created = await api<{ sessionId: string; claimUrl: string }>("/api/session", { kioskId: "malo" });
    await phone.goto(created.claimUrl.replace(/^https?:\/\/[^/]+/, BASE));
    const key = `kibo.phone.${created.sessionId}`;
    await phone.waitForFunction((k) => localStorage.getItem(k) !== null, key, { timeout: 60_000 });
    const deviceToken = (await phone.evaluate((k) => localStorage.getItem(k), key)) ?? "";
    await phone.getByRole("button", { name: "Type instead" }).click();
    await phone.getByRole("button", { name: "Eat here" }).click();
    await phone.locator('[data-phone-screen="talk"]').waitFor();
    const ai = phoneAi(created.sessionId, deviceToken);
    await ai("addToCart", heroLines[0], 1);
    await ai("addToCart", heroLines[1], 1);
    const cart = phone.getByRole("region", { name: "Your order" });
    await cart.locator("li").nth(1).waitFor();
    await cart.scrollIntoViewIfNeeded();
    await phone.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await settled(phone);
    const cartBox = await cart.boundingBox();
    if (!cartBox) throw new Error("no cart card");
    // The cart card only (CSS px; the 2x device scale doubles it).
    const talk = { x: 0, y: Math.max(0, cartBox.y - 16), width: 390, height: 420 };
    await saveWebp(encoder, await phone.screenshot({ clip: talk }), "phone-talk", 780, 840);

    await ai("requestCheckout", {}, 2);
    await phone.getByRole("heading", { name: "Please check your order" }).waitFor();
    await settled(phone);
    await phone.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    // The bottom of P4: the last line, the total, [Yes, pay now] and the mic.
    await saveWebp(encoder, await phone.screenshot({ clip: { x: 0, y: 844 - 480, width: 390, height: 480 } }), "phone-confirm", 780, 960);
    await phoneCtx.close();

    // /demo mid-order at the judge laptop size, inside the highlight of the second line: the kiosk and phone columns
    // only, at 2x, so the hero picture on / is readable (I-136).
    const demoCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: "en-US" });
    const demo = await demoCtx.newPage();
    await demo.goto(`${BASE}/demo`);
    const started = demo.waitForResponse((r) => r.url().endsWith("/api/session") && r.request().method() === "POST");
    // [Start] uses the judge's own phone since 10-16 (no phone drawn), so the hero takes [Try it on this screen].
    await demo.getByRole("button", { name: "Try it on this screen" }).click({ timeout: 120_000 });
    const s = (await (await started).json()) as { sessionId: string; deviceToken: string };
    await demo.locator('[data-phone-screen="dine"]').waitFor();
    const demoAi = phoneAi(s.sessionId, s.deviceToken);
    await demoAi("setDineOption", { option: "eat_in" }, 1);
    await demoAi("addToCart", heroLines[0], 2);
    await demoAi("addToCart", heroLines[1], 2);
    await demo.getByRole("region", { name: "Your order" }).locator("li").nth(1).waitFor();
    await demo.locator(".k-ring").first().waitFor();
    await settled(demo);
    await demo.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const kioskCol = await demo.locator('section[aria-labelledby="demo-kiosk-caption"]').boundingBox();
    const phoneCol = await demo.locator("[data-demo-check]").boundingBox();
    if (!kioskCol || !phoneCol) throw new Error("no demo columns");
    // Fixed 1280:1168 (the <Image> size on /), anchored on the kiosk column; the phone column ends inside it. Saved
    // 2048 wide, as the 2x capture is: / draws it 1024 CSS px wide, and a 1280px file blurred on 2x screens (#1 35).
    const heroWidth = phoneCol.x + phoneCol.width - kioskCol.x + 16;
    const hero = { x: kioskCol.x - 8, y: kioskCol.y - 8, width: heroWidth, height: Math.round((heroWidth * 1168) / 1280) };
    await saveWebp(encoder, await demo.screenshot({ clip: hero }), "demo", 2048, Math.round((2048 * 1168) / 1280));
    await demoCtx.close();

    // One picture per place on /demo and the landing page: the top 4:3 of each kiosk's first menu screen, in Korean.
    const top = { x: 0, y: 0, width: 1080, height: 810 };
    const placeCtx = await browser.newContext({ viewport: { width: 1080, height: 1920 } });
    const place = await placeCtx.newPage();
    for (const [kioskId, touch, dine] of [
      ["malo", /화면을 눌러서 주문/, "매장에서 먹기"],
      ["airport_rail", /화면을 눌러서 구매/, null],
      // Its screen starts in Japanese.
      ["jp_metro", /画面をタッチして購入/, null],
      // The connecting-ticket machine: its header and route map (D1's second card since 12-02).
      ["jp_transfer", /画面をタッチして購入/, null],
    ] as const) {
      await place.goto(`${BASE}/kiosk?k=${kioskId}`);
      const start = place.getByRole("button", { name: touch }).and(place.locator(":enabled"));
      await start.waitFor({ timeout: 120_000 });
      await start.click();
      if (dine) await place.getByRole("button", { name: dine }).click();
      await place.locator('[data-screen="menu"]').waitFor();
      await settled(place);
      await saveWebp(encoder, await place.screenshot({ clip: top }), `place-${kioskId}`, 800, 600);
    }
    await placeCtx.close();
    // The learned kiosk is its own page (our development kiosk), drawn for a 1080-wide frame (restyled in 14-final:2),
    // so it is taken in its own 1080x1600 frame, and the top 4:3 (brand bar, tabs, first row of cards) is kept,
    // above its fixed cart panel.
    const learnedCtx = await browser.newContext({ viewport: { width: 1080, height: 1600 } });
    const learned = await learnedCtx.newPage();
    await learned.goto(`${BASE}/learned-kiosks/doughhouse/index.html`);
    await learned.locator("#startBtn").click();
    await learned.getByText("🍽 먹고 갈게요").click();
    await learned.locator("#menu.on").waitFor();
    await learned.evaluate(() => window.scrollTo(0, 0));
    await settled(learned);
    await saveWebp(encoder, await learned.screenshot({ clip: { x: 0, y: 0, width: 1080, height: 810 } }), "place-doughhouse", 800, 600);
    await learnedCtx.close();
    // The bunsik shop KIBO learned blind is a page of its own fixed 720x1280 size (I-405): its top 4:3 at 1.5x is the
    // same 1080x810 pixels as the other three, so the four D1 pictures share one crop and sharpness (I-414).
    const bunsikCtx = await browser.newContext({ viewport: { width: 720, height: 1280 }, deviceScaleFactor: 1.5 });
    const bunsik = await bunsikCtx.newPage();
    await bunsik.goto(`${BASE}/learned-kiosks/bunsik/index.html`);
    await bunsik.locator('[data-act="start"]').click();
    await bunsik.locator('[data-act="dine"][data-v="eatin"]').click();
    await bunsik.locator('[data-act="cat"]').first().waitFor();
    await settled(bunsik);
    await saveWebp(encoder, await bunsik.screenshot({ clip: { x: 0, y: 0, width: 720, height: 540 } }), "place-bunsik", 800, 600);
    await bunsikCtx.close();
  } finally {
    await browser.close();
    server.stop();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
