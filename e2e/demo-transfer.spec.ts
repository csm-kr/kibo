import { expect, test } from "@playwright/test";

// /demo?k=jp_transfer (I-568): the connecting-ticket machine is a preview place, opened only by its own link. Like a
// learned kiosk it takes the fourth card, so the KIBO Learn card and its heading give way (I-556, I-557).

test.use({
  viewport: { width: 1440, height: 900 },
  // Its own address for the dev server's per-IP limit (R-005).
  extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.231" },
});

test("/demo?k=jp_transfer shows four place cards, its own selected, and no KIBO Learn card (I-568)", async ({ page }) => {
  await page.goto("/demo?k=jp_transfer");
  await expect(page.getByRole("heading", { name: "Don't learn the kiosk. Just talk." })).toBeVisible({ timeout: 60_000 });
  const cards = page.locator("[data-place-card]");
  await expect(cards).toHaveCount(4);
  await expect(page.locator("[data-learn-card]")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2, name: "Pick a place. The phone works the same in each." })).toBeVisible();
  const card = cards.nth(3);
  await expect(card).toContainText("Japan rail connections");
  await expect(card).toHaveAttribute("href", "/demo?k=jp_transfer");
  await expect(card).toHaveAttribute("aria-current", "true");
  for (let i = 0; i < 3; i++) await expect(cards.nth(i)).not.toHaveAttribute("aria-current", /.+/);
});
