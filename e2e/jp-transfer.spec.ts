import { expect, test } from "@playwright/test";
import { AIRPORT_ID, routesTo } from "../src/lib/kiosk/railNetwork";
import { railPartyFare } from "../src/lib/kiosk/transfer";
import { claim, command, kioskRoot, readClaim, warmPhone } from "./helpers";

test.use({ viewport: { width: 1080, height: 1920 }, locale: "en-US", extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.229" } });

const party = { adults: 2, children: 1, trip: "round_trip" } as const;
const filters = { maxTransfers: 1, allowExpress: false };
const airport = { ...party, ...filters, destination: "Shiranami Airport" };
const route = routesTo(AIRPORT_ID, filters)[0];
const total = railPartyFare(route, party).toLocaleString("en-US");

test.beforeAll(async ({ browser, request }) => warmPhone(browser, request));

test("Japanese connecting tickets reach both screens and the card step", async ({ page: kiosk, context }) => {
  await kiosk.goto("/kiosk?k=jp_transfer");
  const { url } = await readClaim(kiosk);
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto(url);
  await phone.getByRole("button", { name: "Type instead" }).click();

  await expect(kiosk.locator("canvas[data-station-count]")).toHaveAttribute("data-station-count", "220");
  await kiosk.getByRole("searchbox").fill("白波空港");
  await kiosk.getByRole("button", { name: "白波空港", exact: true }).click();
  await kiosk.getByRole("combobox", { name: "大人", exact: true }).selectOption("2");
  await kiosk.getByRole("combobox", { name: "こども", exact: true }).selectOption("1");
  await kiosk.getByRole("combobox", { name: "片道・往復" }).selectOption("round_trip");
  await kiosk.getByRole("combobox", { name: "乗換 ≤", exact: true }).selectOption("1");
  await kiosk.getByRole("checkbox", { name: "特急を含む" }).uncheck();
  await kiosk.getByRole("button", { name: "経路と運賃を比較" }).click();
  await expect(kiosk.locator("[data-route-option]")).toHaveCount(3);
  const phoneChoices = phone.locator("[data-choices] button");
  await expect(phoneChoices).toHaveCount(3);
  for (const width of [390, 320]) {
    await phone.setViewportSize({ width, height: 844 });
    const prices = await phoneChoices.evaluateAll((buttons) => buttons.map((button) => {
      const price = button.querySelector(".tabular-nums");
      const card = button.getBoundingClientRect();
      const amount = price?.getBoundingClientRect();
      return { inset: amount ? Math.round(card.right - amount.right) : null, fits: amount ? amount.right <= card.right : false };
    }));
    expect(prices.every((p) => p.fits && p.inset === prices[0]?.inset)).toBe(true);
  }
  const path = kiosk.locator(`[data-route-option="${route.id}"]`);
  await expect(path).toContainText(`${total}円`);
  await path.click();
  await expect(kiosk.locator("canvas")).toHaveAttribute("data-highlight-route", route.id);
  await kiosk.getByRole("button", { name: /この経路のきっぷを追加/ }).click();

  const phoneCart = phone.getByRole("region", { name: /your tickets/i });
  await expect(phoneCart).toContainText("Shiranami Airport");
  await expect(phoneCart).toContainText(`¥${total}`);
  const lineIds = await phoneCart.locator("[data-line-id]").evaluateAll((lines) => lines.map((line) => line.getAttribute("data-line-id")));
  expect(lineIds).toHaveLength(2);
  expect(new Set(lineIds).size).toBe(2);
  await kiosk.getByRole("button", { name: "購入する", exact: true }).click();
  await expect(kioskRoot(kiosk)).toHaveAttribute("data-screen", "review");
  await expect(kiosk.getByText(`${total}円`, { exact: true })).toBeVisible();
  await phone.getByRole("button", { name: "Yes, pay now" }).click();
  await kiosk.getByRole("button", { name: "カードを入れる" }).click();
  await kiosk.getByRole("button", { name: "発行しない" }).click();
  await expect(kiosk.getByRole("heading", { name: "受付番号" })).toBeVisible();
  await expect(phone.getByRole("heading", { name: "Reference number" })).toBeVisible();
});

test("phone route search changes the kiosk; booking lights the chosen line and preserves the party", async ({ page: kiosk, request }) => {
  await kiosk.goto("/kiosk?k=jp_transfer");
  const { sessionId, claimToken } = await readClaim(kiosk);
  const { deviceToken } = await (await claim(request, sessionId, claimToken)).json();
  const send = (type: string, args: object, utteranceSeq: number) =>
    command(request, deviceToken, { sessionId, type, args, source: "voice", utteranceSeq });
  const planned = await send("planRailTrip", airport, 1);
  expect(planned.cart).toEqual([]);
  expect(planned.total).toBe(0);
  const response = planned as typeof planned & { result?: { railTrip?: { at: number } } };
  const quoteAt = response.result?.railTrip?.at;
  expect(quoteAt).toEqual(expect.any(Number));
  await expect(kiosk.locator("[data-route-option]")).toHaveCount(3);

  const booked = await send("bookRailRoute", { routeId: route.id, quoteAt }, 2);
  expect(booked).toMatchObject({ total: railPartyFare(route, party), cart: [{ qty: 2 }, { qty: 1 }] });
  await expect(kiosk.locator("canvas")).toHaveAttribute("data-highlight-route", route.id);
  await expect(kiosk.getByText(`${total}円`, { exact: true })).toBeVisible();
});
