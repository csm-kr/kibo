import { expect, test } from "@playwright/test";

// /demo?k=jp_transfer: the connecting-ticket machine is the second offered place (owner 12-02; a preview place opened
// only by its own link before, I-568), so the KIBO Learn card stays beside it as the third card (I-556, I-557).

test.use({
  viewport: { width: 1440, height: 900 },
  // Its own address for the dev server's per-IP limit (R-005).
  extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.231" },
});

test("/demo?k=jp_transfer shows the three cards, its own selected, beside the burger shop and the KIBO Learn card (I-568, owner 12-02)", async ({ page }) => {
  await page.goto("/demo?k=jp_transfer");
  await expect(page.getByRole("heading", { name: "Don't learn the kiosk. Just talk." })).toBeVisible({ timeout: 60_000 });
  const cards = page.locator("[data-place-card]");
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(2)).toHaveAttribute("data-learn-card", "true");
  await expect(page.getByRole("heading", { level: 2, name: "Order at one of two places, or watch KIBO learn a kiosk." })).toBeVisible();
  const card = cards.nth(1);
  await expect(card).toContainText("Japan rail connections");
  await expect(card).toHaveAttribute("href", "/demo?k=jp_transfer");
  await expect(card).toHaveAttribute("aria-current", "true");
  for (const i of [0, 2]) await expect(cards.nth(i)).not.toHaveAttribute("aria-current", /.+/);
});
