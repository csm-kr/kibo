import { expect, test } from "@playwright/test";
import { RAIL_MAP_SIZE, stationById } from "../../src/lib/kiosk/railNetwork";
import { KIOSK, qaState } from "./checks";

test.use({ viewport: { width: 1080, height: 1920 }, extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.230" } });

test("K3 shows the wide network; K4 shows a route and its transfer legs", async ({ page }, info) => {
  await page.goto("/kiosk?k=jp_transfer");
  await page.getByRole("button", { name: /画面をタッチして購入/ }).click();
  const map = page.locator("canvas[data-station-count]");
  await expect(map).toBeVisible();
  const box = await map.boundingBox();
  expect(box && box.width / box.height).toBeGreaterThan(2);
  const search = await qaState(page, info, KIOSK, "K3-rail-network-ja");
  expect.soft(search.h).toEqual([]);

  const downtown = stationById("shiraho");
  if (!box || !downtown) throw new Error("Missing map or downtown transfer station");
  await map.click({ position: {
    x: box.width * downtown.x / RAIL_MAP_SIZE.width,
    y: box.height * downtown.y / RAIL_MAP_SIZE.height,
  } });
  await expect(page.getByRole("heading", { name: "目的地 · 錦糸町" })).toBeVisible();

  await page.getByRole("searchbox").fill("成田");
  await page.getByRole("button", { name: "成田", exact: true }).click();
  await page.getByRole("combobox", { name: "乗換 ≤", exact: true }).selectOption("1");
  await page.getByRole("checkbox", { name: "特急を含む" }).uncheck();
  await page.getByRole("button", { name: "経路と運賃を比較" }).click();
  await expect(page.getByRole("heading", { name: "成田" })).toBeFocused();
  await page.locator("[data-route-option]").first().click();
  await expect(map).toHaveAttribute("data-highlight-route", /^rail_/);
  const results = await qaState(page, info, KIOSK, "K4-rail-transfer-ja");
  expect.soft(results.h).toEqual([]);
});

test("rail controls share a center line and all three quote rows are readable in place", async ({ page }) => {
  await page.goto("/kiosk?k=jp_transfer");
  await page.getByRole("button", { name: /画面をタッチして購入/ }).click();
  const filter = page.getByRole("combobox", { name: "乗換 ≤", exact: true });
  const express = page.getByRole("checkbox", { name: "特急を含む" }).locator("..");
  const limitBox = await filter.boundingBox();
  const expressBox = await express.boundingBox();
  if (!limitBox || !expressBox) throw new Error("Missing transfer controls");
  expect.soft(Math.abs(limitBox.height - expressBox.height)).toBeLessThanOrEqual(1);
  expect.soft(Math.abs(limitBox.y - expressBox.y)).toBeLessThanOrEqual(1);

  await page.getByRole("searchbox").fill("成田");
  await page.getByRole("button", { name: "成田", exact: true }).click();
  await page.getByRole("combobox", { name: "乗換 ≤", exact: true }).selectOption("1");
  await page.getByRole("checkbox", { name: "特急を含む" }).uncheck();
  await page.getByRole("button", { name: "経路と運賃を比較" }).click();
  const routes = page.locator("[data-route-option]");
  await expect(routes).toHaveCount(3);
  const layout = await routes.evaluateAll((buttons) => buttons.map((button) => {
    const box = button.getBoundingClientRect();
    const pane = button.closest(".overflow-y-auto")?.getBoundingClientRect();
    const metrics = button.firstElementChild?.children;
    const time = metrics?.[1]?.getBoundingClientRect();
    return {
      cut: Math.round(Math.max(0, box.bottom - (pane?.bottom ?? 0))),
      timeX: time?.left,
    };
  }));
  expect.soft(layout.map((row) => row.cut)).toEqual([0, 0, 0]);
  expect.soft(layout.every((row) => row.timeX === layout[0]?.timeX)).toBe(true);
});

// 12-01: the review's sign tile drew the whole ticket name ("成田（錦糸町経由）", nine characters in a tile sized for
// four) and its overflow was cut to "（錦糸 / 町経". The sign is the place alone, as on the metro machine.
test("K6: a connecting ticket's sign is its destination, whole inside the tile", async ({ page }, info) => {
  await page.goto("/kiosk?k=jp_transfer");
  await page.getByRole("button", { name: /画面をタッチして購入/ }).click();
  await page.getByRole("searchbox").fill("成田");
  await page.getByRole("button", { name: "成田", exact: true }).click();
  await page.getByRole("combobox", { name: "大人", exact: true }).selectOption("2");
  await page.getByRole("combobox", { name: "こども", exact: true }).selectOption("1");
  await page.getByRole("combobox", { name: "片道・往復" }).selectOption("round_trip");
  await page.getByRole("combobox", { name: "乗換 ≤", exact: true }).selectOption("1");
  await page.getByRole("checkbox", { name: "特急を含む" }).uncheck();
  await page.getByRole("button", { name: "経路と運賃を比較" }).click();
  await page.locator("[data-route-option]").first().click();
  await page.getByRole("button", { name: "この経路のきっぷを追加" }).click();
  await page.getByRole("button", { name: /購入する/ }).click();
  await expect(page.getByRole("heading", { name: "購入内容をご確認ください" })).toBeVisible();
  const signs = page.locator("li span[lang=ja][aria-hidden]");
  await expect(signs).toHaveCount(2);
  const fit = await signs.evaluateAll((tiles) => tiles.map((tile) => {
    const text = tile.firstElementChild as HTMLElement;
    const outer = tile.getBoundingClientRect();
    const inner = text.getBoundingClientRect();
    return { text: text.textContent, inside: inner.left >= outer.left && inner.right <= outer.right && inner.top >= outer.top && inner.bottom <= outer.bottom };
  }));
  expect(fit).toEqual([{ text: "成田", inside: true }, { text: "成田", inside: true }]);
  const review = await qaState(page, info, KIOSK, "K6-rail-review-ja");
  expect.soft(review.h).toEqual([]);
});
