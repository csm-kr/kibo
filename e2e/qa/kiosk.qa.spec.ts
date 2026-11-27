import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { buttonWithText, claim, command, kioskRoot, lastLineWords, readClaim, textLines } from "../helpers";
import { KIOSK, qaShot, qaState, type Findings } from "./checks";

// UI QA of every kiosk screen (docs/UX.md screen map K1–K8, KX) on the 1080x1920 design canvas. States are
// reached through the real UI and the API, never by mocking components. H failures fail the run; T misses only
// with QA_ALL=1.

test.use({
  viewport: { width: 1080, height: 1920 },
  // Its own address for the dev server's per-IP limits (10 new sessions a minute), shared with the assistant spec
  // that runs just before it otherwise (docs/ISSUE.md I-068).
  extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.12" },
});

const STRICT = process.env.QA_ALL === "1";

async function check(page: Page, info: TestInfo, state: string, afterShot?: () => Promise<void>) {
  const f: Findings = await qaState(page, info, KIOSK, state, { afterShot });
  expect.soft(f.h, `${state}: H failures`).toEqual([]);
  if (STRICT) expect.soft(f.t, `${state}: T misses`).toEqual([]);
}

test("touch path: K1 to K8", async ({ page, baseURL }, info) => {
  // A fake clock that runs normally, so the K8 countdowns can be moved back while the checks run.
  await page.clock.install();
  await page.goto("/kiosk?k=malo");
  const root = kioskRoot(page);
  await readClaim(page);
  // The touch button is disabled until the session arrives through the stream.
  await expect(page.getByRole("button", { name: /화면을 눌러서 주문/ })).toBeEnabled();
  // The QA server sets SHORT_APP_URL (playwright.qa.config.ts): the kiosk shows the short host on one line, while
  // the QR still points at this server (12-phone-app:6, I-167).
  const pairUrl = page.locator("[data-pair-url]");
  await expect(pairUrl).toHaveText("kibo-2026.web.app");
  expect(await textLines(pairUrl)).toBe(1);
  expect(new URL((await page.locator("img[data-claim-url]").getAttribute("data-claim-url")) ?? "").origin).toBe(new URL(baseURL ?? "").origin);
  await check(page, info, "K1-attract");

  // The scaled size /demo uses, for the record; sizes are measured on the full canvas only.
  await page.setViewportSize({ width: 600, height: 1067 });
  await expect.poll(() => page.locator("[data-kiosk-canvas]").evaluate((el) => el.getBoundingClientRect().width)).toBeLessThan(700);
  await qaShot(page, info, KIOSK, "K1-attract-scaled");
  await page.setViewportSize({ width: 1080, height: 1920 });
  await expect.poll(() => page.locator("[data-kiosk-canvas]").evaluate((el) => el.getBoundingClientRect().width)).toBe(1080);

  await page.getByRole("button", { name: /화면을 눌러서 주문/ }).click();
  await expect(root).toHaveAttribute("data-screen", "dine");
  await check(page, info, "K2-dine");

  // The small QR's sheet, with the pairing code for /app under the QR (12-phone-app:3).
  await page.getByRole("button", { name: "휴대폰으로 말해서 주문" }).click();
  await expect(page.getByRole("dialog").locator("[data-pair-code]")).toBeVisible();
  expect(await textLines(page.getByRole("dialog").locator("[data-pair-url]"))).toBe(1);
  await check(page, info, "KX-qr-sheet");
  await page.getByRole("dialog").getByRole("button", { name: "닫기" }).click();

  await page.getByRole("button", { name: "매장에서 먹기" }).click();
  await expect(root).toHaveAttribute("data-screen", "menu");
  // The burger category holds the sold-out shrimp burger.
  await expect(buttonWithText(page, "새우버거")).toBeDisabled();
  await check(page, info, "K3-menu-sold-out");

  await buttonWithText(page, "치즈버거").click();
  const sheet = page.getByRole("dialog", { name: "치즈버거" });
  await expect(sheet.getByText("세트로 드릴까요?")).toBeVisible();
  await check(page, info, "K4-variant");

  await buttonWithText(sheet, "세트").click();
  await sheet.getByRole("button", { name: "다음", exact: true }).click();
  await sheet.getByRole("button", { name: "다음", exact: true }).click();
  await expect(buttonWithText(sheet, "제로콜라")).toHaveAttribute("aria-pressed", "false");
  await check(page, info, "K4-drink-empty");

  await buttonWithText(sheet, "제로콜라").click();
  await sheet.getByRole("button", { name: "다음", exact: true }).click();
  await expect(buttonWithText(sheet, "피클 빼기")).toBeVisible();
  await check(page, info, "K4-ingredients");

  await sheet.getByRole("button", { name: "담기", exact: true }).click();
  const upsell = page.getByRole("dialog", { name: "디저트도 함께 드릴까요?" });
  await expect(upsell).toBeVisible();
  await check(page, info, "K5-upsell");

  await upsell.getByRole("button", { name: "괜찮아요" }).click();
  await page.getByRole("button", { name: "사이드", exact: true }).click();
  await buttonWithText(page, "감자튀김 M").click();
  await page.getByRole("dialog", { name: "감자튀김 M" }).getByRole("button", { name: "담기", exact: true }).click();
  await expect(page.getByText(/개 담음$/)).toHaveText("2개 담음");
  // [처음으로] with items asks first (I-048); [계속 주문] keeps the order.
  await page.getByRole("button", { name: "처음으로", exact: true }).click();
  const startOver = page.getByRole("alertdialog", { name: "주문을 취소하고 처음으로 갈까요?" });
  await expect(startOver).toBeVisible();
  await check(page, info, "K3-start-over-ask");
  await startOver.getByRole("button", { name: "계속 주문" }).click();
  await expect(startOver).toBeHidden();
  await page.getByRole("button", { name: "주문하기", exact: true }).click();
  await expect(root).toHaveAttribute("data-screen", "review");
  await expect(page.locator('[data-screen="review"] ul > li')).toHaveCount(2);
  await check(page, info, "K6-review");

  await page.getByRole("button", { name: "결제하기" }).click();
  await expect(root).toHaveAttribute("data-screen", "payment");
  await page.getByRole("button", { name: "카드", exact: true }).click();
  await expect(page.getByRole("heading", { name: "카드를 아래 투입구에 넣어 주세요" })).toBeVisible();
  await check(page, info, "K7-card-insert");

  await page.getByRole("button", { name: "카드 넣기" }).click();
  await expect(root).toHaveAttribute("data-screen", "done");
  // The receipt checks take about a second, well inside its 10 s countdown.
  await check(page, info, "K8-receipt");
  await page.getByRole("button", { name: "출력 안 함" }).click();
  await expect(page.getByRole("heading", { name: "주문 번호" })).toBeVisible();
  await expect(page.getByRole("timer")).toContainText("초 후 처음 화면으로 돌아가요");
  // The last screen: after the screenshot the page clock goes back a minute, so the countdown cannot end during
  // the checks. Pausing the clock instead would also stop axe, which uses timers.
  await check(page, info, "K8-order-number", async () =>
    page.clock.setSystemTime((await page.evaluate(() => Date.now())) - 60_000),
  );
});

test("phone path: AI highlight on K3 and the staff banner", async ({ page, request }, info) => {
  await page.goto("/kiosk?k=malo");
  const root = kioskRoot(page);
  const { sessionId, claimToken } = await readClaim(page);
  const claimed = await claim(request, sessionId, claimToken);
  expect(claimed.status()).toBe(200);
  const { deviceToken } = await claimed.json();
  await expect(root).toHaveAttribute("data-screen", "dine");

  await command(request, deviceToken, {
    sessionId,
    type: "addToCart",
    args: { itemId: "cheese_burger", variant: "set", qty: 1, selections: { drink: ["zero_cola"] } },
    source: "voice",
    utteranceSeq: 1,
  });
  await expect(root).toHaveAttribute("data-screen", "menu");
  await expect(buttonWithText(page, "치즈버거")).toHaveClass(/k-ring/);
  // KIBO's English subtitle under the Korean AI line (14-final:0).
  await expect(page.locator("[data-kiosk-subtitle]")).toContainText("AI added: Cheeseburger set");
  // The screenshot is taken first, inside the 2 s highlight.
  await check(page, info, "K3-ai-highlight");

  await command(request, deviceToken, { sessionId, type: "callStaff", args: { reasonCode: "user_request" }, source: "button" });
  await expect(page.getByText("직원을 불렀어요. 잠시만 기다려 주세요.")).toBeVisible();
  await check(page, info, "KX-staff");
});

// QA 10-18 (I-424): the burger a question is about, brought into view and ringed while the phone asks single or set.
test("phone path: K3 shows the item the AI asks about", async ({ page, request }, info) => {
  await page.goto("/kiosk?k=malo");
  const root = kioskRoot(page);
  const { sessionId, claimToken } = await readClaim(page);
  const { deviceToken } = await (await claim(request, sessionId, claimToken)).json();
  await expect(root).toHaveAttribute("data-screen", "dine");

  await command(request, deviceToken, {
    sessionId,
    type: "showMenu",
    args: { category: "burger", itemId: "bacon_cheese_burger" },
    source: "voice",
    utteranceSeq: 1,
  });
  await expect(root).toHaveAttribute("data-screen", "menu");
  await expect(page.locator('[data-item-id="bacon_cheese_burger"]')).toHaveClass(/k-ring/);
  await check(page, info, "K3-ai-show-item");
});

test("phone path: KIBO is working on K3 while the phone waits for the AI (14-final:1)", async ({ page, request }, info) => {
  await page.goto("/kiosk?k=malo");
  const root = kioskRoot(page);
  const { sessionId, claimToken } = await readClaim(page);
  const { deviceToken } = await (await claim(request, sessionId, claimToken)).json();
  await command(request, deviceToken, { sessionId, type: "setDineOption", args: { option: "eat_in" }, source: "button" });
  await expect(root).toHaveAttribute("data-screen", "menu");
  // What the phone sends when a typed or spoken turn goes to the AI.
  const ping = await request.post("/api/ping", {
    data: { sessionId, active: true, working: true },
    headers: { Authorization: `Bearer ${deviceToken}` },
  });
  expect(ping.status()).toBe(200);
  await expect(root.locator("[data-kibo-working]")).toHaveText("KIBO처리하고 있어요 · Working…");
  await check(page, info, "K3-kibo-working");
});

test("idle warning one minute before expiry", async ({ page }, info) => {
  await page.clock.install();
  await page.goto("/kiosk?k=malo");
  const root = kioskRoot(page);
  await readClaim(page);
  await page.getByRole("button", { name: /화면을 눌러서 주문/ }).click();
  await page.getByRole("button", { name: "매장에서 먹기" }).click();
  await expect(root).toHaveAttribute("data-screen", "menu");

  // Sessions expire 10 min after the last activity (docs/ARCHITECTURE.md). Moving only the page clock 9.5 min ahead
  // shows the warning without waiting; the next 30 s ping re-measures the offset and hides it again.
  await page.clock.setSystemTime(Date.now() + 9.5 * 60_000);
  await expect(page.getByRole("alertdialog", { name: "계속 주문하시겠어요?" })).toBeVisible();
  await check(page, info, "KX-idle-warning");
});

test.describe("other kiosk data", () => {
  // Their own address, so these two sessions do not count against the three tests above (docs/RULE.md R-005).
  test.use({ extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.25" } });

  // kibo-fd's tidy table row 2: switching 한국어 to English or 日本語 moved K1 by 104px, the language row under the finger.
  for (const k of ["airport_rail", "jp_metro"]) {
    test(`${k} K1 keeps its title and language row in place in every language`, async ({ page }) => {
      await page.goto(`/kiosk?k=${k}`);
      const root = kioskRoot(page);
      await readClaim(page);
      const tops = async () => ({
        title: Math.round((await root.getByRole("heading", { level: 1 }).boundingBox())!.y),
        languages: Math.round((await root.getByRole("group").boundingBox())!.y),
      });
      const seen: Record<string, { title: number; languages: number }> = {};
      for (const name of ["한국어", "English", "日本語", "한국어"]) {
        await root.getByRole("group").getByRole("button", { name }).click();
        await expect(root.getByRole("group").getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
        seen[name] = await tops();
      }
      expect(seen["English"]).toEqual(seen["한국어"]);
      expect(seen["日本語"]).toEqual(seen["한국어"]);
    });
  }

  // kibo-fd's row 21: MALO with larger text moved its language row 104px between 한국어 and English, the same way.
  test("malo K1 with larger text keeps its title and language row in place in both languages", async ({ page }) => {
    await page.goto("/kiosk?k=malo");
    const root = kioskRoot(page);
    await readClaim(page);
    await root.getByRole("button", { name: "큰 글씨 · 낮은 화면" }).click();
    const tops = async () => ({
      title: Math.round((await root.getByRole("heading", { level: 1 }).boundingBox())!.y),
      languages: Math.round((await root.getByRole("group").boundingBox())!.y),
    });
    const ko = await tops();
    await root.getByRole("group").getByRole("button", { name: "English" }).click();
    await expect(root.getByRole("group").getByRole("button", { name: "English" })).toHaveAttribute("aria-pressed", "true");
    expect(await tops()).toEqual(ko);
  });

  test("airport rail ticket machine: K1, K3, K4 passenger step, K6 to K8", async ({ page }, info) => {
    await page.clock.install();
    await page.goto("/kiosk?k=airport_rail");
    const root = kioskRoot(page);
    await readClaim(page);
    await expect(page.getByRole("button", { name: /화면을 눌러서 구매/ })).toBeEnabled();
    await check(page, info, "K1-rail-attract");

    await page.getByRole("button", { name: /화면을 눌러서 구매/ }).click();
    await expect(root).toHaveAttribute("data-screen", "menu");
    await expect(buttonWithText(page, "직통열차 시티센터")).toBeVisible();
    await check(page, info, "K3-rail-menu");

    await buttonWithText(page, "직통열차 시티센터").click();
    const sheet = page.getByRole("dialog", { name: "직통열차 시티센터" });
    await buttonWithText(sheet, "어린이 (6–12세)").click();
    await check(page, info, "K4-rail-passenger");

    await sheet.getByRole("button", { name: "다음", exact: true }).click();
    await sheet.getByRole("button", { name: "선택", exact: true }).click();
    await page.getByRole("button", { name: "교통카드·이용권", exact: true }).click();
    await buttonWithText(page, "1일 이용권").click();
    await page.getByRole("dialog", { name: "1일 이용권" }).getByRole("button", { name: "선택", exact: true }).click();
    await expect(page.getByText(/장 선택$/)).toHaveText("2장 선택");
    await page.getByRole("button", { name: "구매하기", exact: true }).click();
    await expect(root).toHaveAttribute("data-screen", "review");
    await check(page, info, "K6-rail-review");

    await page.getByRole("button", { name: "결제하기" }).click();
    await page.getByRole("button", { name: "카드", exact: true }).click();
    await expect(page.getByRole("heading", { name: "카드를 아래 투입구에 넣어 주세요" })).toBeVisible();
    await check(page, info, "K7-rail-card-insert");

    await page.getByRole("button", { name: "카드 넣기" }).click();
    await expect(root).toHaveAttribute("data-screen", "done");
    await check(page, info, "K8-rail-receipt");
    await page.getByRole("button", { name: "출력 안 함" }).click();
    await expect(page.getByRole("heading", { name: "참조 번호" })).toBeVisible();
    await check(page, info, "K8-rail-reference-number", async () =>
      page.clock.setSystemTime((await page.evaluate(() => Date.now())) - 60_000),
    );
  });

  test("airport rail in English: K3 tickets and the transit card category, no word split (14-final:4)", async ({ page }, info) => {
    await page.goto("/kiosk?k=airport_rail");
    const root = kioskRoot(page);
    await readClaim(page);
    await page.getByRole("button", { name: "English" }).click();
    await page.getByRole("button", { name: /Buy by touch/ }).click();
    await expect(root).toHaveAttribute("data-screen", "menu");
    await check(page, info, "K3-rail-menu-en");
    await page.getByRole("button", { name: "Cards and passes", exact: true }).click();
    await expect(buttonWithText(page, "Rechargeable transit card")).toBeVisible();
    await check(page, info, "K3-rail-cards-en");
  });

  test.describe("airport rail in 日本語", () => {
    // Its own address: two more sessions (R-005).
    test.use({ extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.202" } });

    /** K1's language row: 한국어, English and 日本語 in one row inside the 48px margins, 72px tall, 8px apart. */
    async function languageRow(page: Page) {
      return page.locator("[data-kiosk-canvas] [role=group]").evaluate((group) => {
        const canvas = group.closest("[data-kiosk-canvas]")!.getBoundingClientRect();
        const px = canvas.width / 1080;
        const boxes = [...group.querySelectorAll("button")].map((b) => b.getBoundingClientRect());
        return {
          names: [...group.querySelectorAll("button")].map((b) => b.textContent),
          rows: new Set(boxes.map((b) => Math.round(b.top / px))).size,
          minHeight: Math.min(...boxes.map((b) => Math.round(b.height / px))),
          minGap: Math.min(...boxes.slice(1).map((b, i) => Math.round((b.left - boxes[i].right) / px))),
          inside: boxes.every((b) => (b.left - canvas.left) / px >= 47.5 && (b.right - canvas.left) / px <= 1032.5),
        };
      });
    }

    test("K1 to K8 in Japanese, the language row, larger text and the AI highlight", async ({ page, request }, info) => {
      await page.clock.install();
      await page.goto("/kiosk?k=airport_rail");
      const root = kioskRoot(page);
      const { sessionId, claimToken } = await readClaim(page);
      await page.getByRole("button", { name: "日本語" }).click();
      await expect(page.getByRole("button", { name: /画面をタッチして購入/ })).toBeEnabled();
      expect(await languageRow(page)).toEqual({ names: ["한국어", "English", "日本語"], rows: 1, minHeight: 72, minGap: 8, inside: true });
      // The store's offer stays on the hero (shown only while the hero is 240px or taller).
      await expect(root.getByText("10,500ウォン")).toBeVisible();
      await check(page, info, "K1-rail-attract-ja");
      await page.getByRole("button", { name: "大きな文字・低い画面" }).click();
      expect((await languageRow(page)).rows).toBe(1);
      await check(page, info, "K1-rail-attract-ja-large");
      await page.getByRole("button", { name: "大きな文字・低い画面" }).click();

      await page.getByRole("button", { name: /画面をタッチして購入/ }).click();
      await expect(root).toHaveAttribute("data-screen", "menu");
      await check(page, info, "K3-rail-menu-ja");
      await page.getByRole("button", { name: "カード・パス", exact: true }).click();
      await expect(buttonWithText(page, "チャージ式 交通カード")).toBeVisible();
      await check(page, info, "K3-rail-cards-ja");

      await buttonWithText(page, "チャージ式 交通カード").click();
      const card = page.getByRole("dialog", { name: "チャージ式 交通カード" });
      await expect(buttonWithText(card, "チャージなし")).toBeVisible();
      await check(page, info, "K4-rail-top-up-ja");
      await card.getByRole("button", { name: "閉じる" }).click();

      await page.getByRole("button", { name: "直通列車", exact: true }).click();
      await buttonWithText(page, "直通列車 シティセンター").click();
      const sheet = page.getByRole("dialog", { name: "直通列車 シティセンター" });
      await buttonWithText(sheet, "こども (6〜12歳)").click();
      await check(page, info, "K4-rail-passenger-ja");
      await sheet.getByRole("button", { name: "次へ", exact: true }).click();
      await buttonWithText(sheet, "窓側").click();
      await check(page, info, "K4-rail-seat-ja");
      await sheet.getByRole("button", { name: "選択", exact: true }).click();
      await expect(page.getByText("1枚選択")).toBeVisible();

      // The phone joins mid-order and the AI adds a ticket: the kiosk's Japanese banner, KIBO's English line.
      const { deviceToken } = await (await claim(request, sessionId, claimToken)).json();
      await command(request, deviceToken, {
        sessionId,
        type: "addToCart",
        args: { itemId: "all_stop_harbor_gate", variant: "single", qty: 1, selections: { passenger: ["adult"] } },
        source: "voice",
        utteranceSeq: 1,
      });
      await expect(page.locator("[data-kiosk-subtitle]")).toContainText("AI chose: All-stop to Harbor Gate · Adult");
      await expect(root.getByText("AIが選びました: 一般列車 ハーバーゲート")).toBeVisible();
      await check(page, info, "K3-rail-ai-highlight-ja");
      await command(request, deviceToken, { sessionId, type: "callStaff", args: { reasonCode: "user_request" }, source: "button" });
      await expect(page.getByText("係員を呼びました。少々お待ちください。")).toBeVisible();
      await check(page, info, "KX-rail-staff-ja");

      await page.getByRole("button", { name: "購入する", exact: true }).click();
      await expect(root).toHaveAttribute("data-screen", "review");
      await check(page, info, "K6-rail-review-ja");

      await page.getByRole("button", { name: "お支払い", exact: true }).click();
      await expect(page.getByRole("heading", { name: "お支払い方法を選んでください" })).toBeVisible();
      await check(page, info, "K7-rail-pay-method-ja");
      await page.getByRole("button", { name: "カード", exact: true }).click();
      await expect(page.getByRole("heading", { name: "カードを下の挿入口に入れてください" })).toBeVisible();
      await check(page, info, "K7-rail-card-insert-ja");

      await page.getByRole("button", { name: "カードを入れる" }).click();
      await expect(root).toHaveAttribute("data-screen", "done");
      await check(page, info, "K8-rail-receipt-ja");
      await page.getByRole("button", { name: "発行しない" }).click();
      await expect(page.getByRole("heading", { name: "受付番号" })).toBeVisible();
      await check(page, info, "K8-rail-reference-number-ja", async () =>
        page.clock.setSystemTime((await page.evaluate(() => Date.now())) - 60_000),
      );
    });

    test("idle warning in Japanese", async ({ page }, info) => {
      await page.clock.install();
      await page.goto("/kiosk?k=airport_rail");
      await readClaim(page);
      await page.getByRole("button", { name: "日本語" }).click();
      await page.getByRole("button", { name: /画面をタッチして購入/ }).click();
      await expect(kioskRoot(page)).toHaveAttribute("data-screen", "menu");
      // As in "idle warning one minute before expiry": only the page clock moves 9.5 min ahead.
      await page.clock.setSystemTime(Date.now() + 9.5 * 60_000);
      const idle = page.getByRole("alertdialog", { name: "購入を続けますか？" });
      await expect(idle).toBeVisible();
      await expect(idle.getByRole("timer")).toHaveText(/^残り\d+秒$/);
      await check(page, info, "KX-rail-idle-warning-ja");
    });
  });

  test.describe("metro ticket machine (jp_metro): yen, and a screen that starts in 日本語", () => {
    // Its own address: three more sessions (R-005).
    test.use({ extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.214" } });

    // The compound order (docs/UX.md): two adults and a child to Asakusa, round trip, and a day pass. The child is
    // chosen by touch below; the AI adds the rest.
    const ADULTS = { itemId: "asakusa", variant: "single", qty: 2, selections: { ticket: ["adult_round"] } };
    const DAY_PASS = { itemId: "day_pass", variant: "single", qty: 1, selections: { passenger: ["adult"] } };
    // Its tabs are fare bands (no lines, owner 11-27): the yen range in each language.
    const BANDS_JA = [
      { id: "fare-180", tab: "180〜200円", sign: "浅草" },
      { id: "fare-220", tab: "220〜260円", sign: "池袋" },
      { id: "fare-280", tab: "280〜300円", sign: "新宿" },
      { id: "fare-340", tab: "340〜400円", sign: "三軒茶屋" },
      { id: "fare-480", tab: "480〜600円", sign: "八王子" },
    ];

    test("K1 to K8 in Japanese, its default: five fare bands of destinations, the pass, larger text, the AI highlight and staff", async ({ page, request }, info) => {
      await page.clock.install();
      await page.goto("/kiosk?k=jp_metro");
      const root = kioskRoot(page);
      const { sessionId, claimToken } = await readClaim(page);
      await expect(page.getByRole("button", { name: /画面をタッチして購入/ })).toBeEnabled();
      await expect(root).toHaveAttribute("lang", "ja");
      // The store's offer stays on the hero (shown only while the hero is 240px or taller), in yen.
      await expect(root.getByText("940円")).toBeVisible();
      await check(page, info, "K1-metro-attract");
      await page.getByRole("button", { name: "大きな文字・低い画面" }).click();
      await check(page, info, "K1-metro-attract-large");
      await page.getByRole("button", { name: "大きな文字・低い画面" }).click();

      await page.getByRole("button", { name: /画面をタッチして購入/ }).click();
      await expect(root).toHaveAttribute("data-screen", "menu");
      // Each fare band is a fare table: kanji signs in fare order. The longer bands scroll; their last row is checked too.
      for (const line of BANDS_JA) {
        await page.getByRole("button", { name: line.tab, exact: true }).click();
        await expect(buttonWithText(page, line.sign)).toBeVisible();
        await check(page, info, `K3-metro-${line.id}`);
        const last = page.locator("[data-item-id]").last();
        await last.scrollIntoViewIfNeeded();
        await check(page, info, `K3-metro-${line.id}-end`);
      }
      await page.getByRole("button", { name: "1日券", exact: true }).click();
      await expect(buttonWithText(page, "1日乗車券")).toBeVisible();
      await check(page, info, "K3-metro-pass");

      await page.getByRole("button", { name: "180〜200円", exact: true }).click();
      await buttonWithText(page, "浅草").click();
      const sheet = page.getByRole("dialog", { name: "浅草" });
      for (const kind of ["大人片道", "大人往復", "こども片道", "こども往復"]) await expect(buttonWithText(sheet, kind)).toBeVisible();
      await buttonWithText(sheet, "こども往復").click();
      await check(page, info, "K4-metro-ticket");
      await sheet.getByRole("button", { name: "選択", exact: true }).click();
      await expect(page.getByText("1枚選択")).toBeVisible();

      // The phone joins and the AI adds the adults and the pass: the Japanese banner, KIBO's English line, three chips.
      const { deviceToken } = await (await claim(request, sessionId, claimToken)).json();
      await command(request, deviceToken, { sessionId, type: "addToCart", args: ADULTS, source: "voice", utteranceSeq: 1 });
      await expect(page.locator("[data-kiosk-subtitle]")).toContainText("AI chose: Asakusa · Adult round trip");
      await expect(root.getByText("AIが選びました: 浅草")).toBeVisible();
      // The AI's two rows take height from the rail: all six tabs still show whole, so the rail has no fade.
      await expect(page.locator('[data-menu-more="rail"]')).toHaveCount(0);
      await expect(page.getByRole("button", { name: "1日券", exact: true })).toBeInViewport({ ratio: 1 });
      await check(page, info, "K3-metro-ai-highlight");
      await command(request, deviceToken, { sessionId, type: "addToCart", args: DAY_PASS, source: "voice", utteranceSeq: 1 });
      await expect(page.getByText("4枚選択")).toBeVisible();
      // The pass came in the same turn as the tickets to 浅草: the screen stays on that fare band (11-27), not on
      // the pass's tab with its one tile.
      await expect(page.getByRole("button", { name: "180〜200円", exact: true })).toHaveAttribute("aria-current", "true");
      // The compound order's three chips fit the row whole (a destination's chip shows its kind where the price
      // is on others), so nothing scrolls and neither fade is drawn.
      await expect(page.locator("[data-cart-before], [data-cart-more]")).toHaveCount(0);
      for (const chip of await root.getByRole("region", { name: "選択した乗車券" }).locator("li").all()) await expect(chip).toBeInViewport({ ratio: 1 });
      await check(page, info, "K3-metro-three-chips");
      await command(request, deviceToken, { sessionId, type: "callStaff", args: { reasonCode: "user_request" }, source: "button" });
      await expect(page.getByText("係員を呼びました。少々お待ちください。")).toBeVisible();
      await check(page, info, "KX-metro-staff");

      await page.getByRole("button", { name: "購入する", exact: true }).click();
      await expect(root).toHaveAttribute("data-screen", "review");
      // A child round trip 180 + two adult round trips 720 + a day pass 800 (data/kiosks/jp_metro.json).
      await expect(root.getByText("1,840円", { exact: true }).last()).toBeVisible();
      await check(page, info, "K6-metro-review");
      // kibo-fd's row 22: under the staff banner the third line sat cut at the total sheet with no fade.
      await expect.poll(() => hiddenWithoutCue(page, "[data-review-list]", "[data-review-more]")).toBe(false);

      await page.getByRole("button", { name: "お支払い", exact: true }).click();
      await expect(page.getByRole("heading", { name: "お支払い方法を選んでください" })).toBeVisible();
      await check(page, info, "K7-metro-pay-method");
      await page.getByRole("button", { name: "カード", exact: true }).click();
      await expect(page.getByRole("heading", { name: "カードを下の挿入口に入れてください" })).toBeVisible();
      await check(page, info, "K7-metro-card-insert");

      await page.getByRole("button", { name: "カードを入れる" }).click();
      await expect(root).toHaveAttribute("data-screen", "done");
      await check(page, info, "K8-metro-receipt");
      await page.getByRole("button", { name: "発行しない" }).click();
      await expect(page.getByRole("heading", { name: "受付番号" })).toBeVisible();
      await check(page, info, "K8-metro-reference-number", async () =>
        page.clock.setSystemTime((await page.evaluate(() => Date.now())) - 60_000),
      );
      // kibo-fd's tidy table row 9: with the staff banner up the receipt showed 2 of 3 lines under the total, with
      // nothing to say a line was scrolled out. Under a banner the screen has less air and all three fit; a line that
      // still does not (larger text) comes with the bottom fade.
      await expect(page.getByText("係員を呼びました。少々お待ちください。")).toBeVisible();
      await expect.poll(() => hiddenWithoutCue(page, "[data-receipt] ul", "[data-no-cue]")).toBe(false);
      await check(page, info, "K8-metro-receipt-staff");
    });

    test("K3 and K4 with larger text on a low screen: the signs, the six tabs under the AI's rows and the four ticket kinds stay whole", async ({ page, request }, info) => {
      await page.goto("/kiosk?k=jp_metro");
      const root = kioskRoot(page);
      const { sessionId, claimToken } = await readClaim(page);
      await page.getByRole("button", { name: "大きな文字・低い画面" }).click();
      await page.getByRole("button", { name: /画面をタッチして購入/ }).click();
      await expect(root).toHaveAttribute("data-screen", "menu");
      await page.getByRole("button", { name: "340〜400円", exact: true }).click();
      await expect(buttonWithText(page, "三軒茶屋")).toBeVisible();
      await check(page, info, "K3-metro-fare-340-large");
      await buttonWithText(page, "三軒茶屋").click();
      await expect(buttonWithText(page.getByRole("dialog", { name: "三軒茶屋" }), "こども往復")).toBeVisible();
      await check(page, info, "K4-metro-ticket-large");
      // Larger text makes each fare label two lines and the AI's two rows shorten the rail: the six tabs still fit.
      // (On the other kiosks a cart chip's two 69px lines of larger text stand in a 128px chip and the full check
      // reports them as clipped; this machine's chips grow with the text. Reported 11-27, a shared component.)
      await page.getByRole("dialog", { name: "三軒茶屋" }).getByRole("button", { name: "閉じる" }).click();
      const { deviceToken } = await (await claim(request, sessionId, claimToken)).json();
      await command(request, deviceToken, { sessionId, type: "addToCart", args: ADULTS, source: "voice", utteranceSeq: 1 });
      await expect(page.locator("[data-kiosk-subtitle]")).toContainText("AI chose: Asakusa · Adult round trip");
      await expect(page.locator('[data-menu-more="rail"]')).toHaveCount(0);
      await expect(page.getByRole("button", { name: "1日券", exact: true })).toBeInViewport({ ratio: 1 });
      await check(page, info, "K3-metro-ai-highlight-large");
    });

    // The independent check, 11-27: with the compound order's three chips the first one sat under the left fade on the
    // English screen and, with larger text, on the Korean and English ones; 購入する broke after its third letter with
    // larger text; K8's last line was cut under the dotted rule with larger text. The chips now wrap to a second row.
    for (const c of [
      { id: "en", pick: "English", large: null, touch: /Buy by touch/, cart: "Selected tickets", buy: "Buy", pay: "Pay", card: "Card", insert: "Insert card", none: "No receipt", number: "Reference number", first: "¥180–200", last: "Day pass" },
      { id: "en-large", pick: "English", large: "Large text · lower screen", touch: /Buy by touch/, cart: "Selected tickets", buy: "Buy", pay: "Pay", card: "Card", insert: "Insert card", none: "No receipt", number: "Reference number", first: "¥180–200", last: "Day pass" },
      { id: "ko-large", pick: "한국어", large: "큰 글씨 · 낮은 화면", touch: /화면을 눌러서 구매/, cart: "선택한 승차권", buy: "구매하기", pay: "결제하기", card: "카드", insert: "카드 넣기", none: "출력 안 함", number: "참조 번호", first: "180–200엔", last: "1일권" },
      { id: "ja-large", pick: null, large: "大きな文字・低い画面", touch: /画面をタッチして購入/, cart: "選択した乗車券", buy: "購入する", pay: "お支払い", card: "カード", insert: "カードを入れる", none: "発行しない", number: "受付番号", first: "180〜200円", last: "1日券" },
    ]) {
      test(`the compound order's three chips, the buy button and K8 (${c.id})`, async ({ page, request }, info) => {
        await page.goto("/kiosk?k=jp_metro");
        const root = kioskRoot(page);
        const { sessionId, claimToken } = await readClaim(page);
        if (c.pick) await page.getByRole("button", { name: c.pick }).click();
        if (c.large) await page.getByRole("button", { name: c.large }).click();
        await page.getByRole("button", { name: c.touch }).click();
        await expect(root).toHaveAttribute("data-screen", "menu");
        const { deviceToken } = await (await claim(request, sessionId, claimToken)).json();
        const child = { itemId: "asakusa", variant: "single", qty: 1, selections: { ticket: ["child_round"] } };
        for (const args of [ADULTS, child, DAY_PASS]) await command(request, deviceToken, { sessionId, type: "addToCart", args, source: "voice", utteranceSeq: 1 });
        const chips = root.getByRole("region", { name: c.cart }).locator("li");
        await expect(chips).toHaveCount(3);
        // Every chip whole, the first one too; nothing scrolls, so no fade.
        for (const chip of await chips.all()) await expect(chip).toBeInViewport({ ratio: 1 });
        await expect(page.locator("[data-cart-before], [data-cart-more]")).toHaveCount(0);
        // With the AI's rows up and a second row of chips the six tabs still show whole, on the place's fare band.
        await expect(page.getByRole("button", { name: c.first, exact: true })).toHaveAttribute("aria-current", "true");
        await expect(page.locator('[data-menu-more="rail"]')).toHaveCount(0);
        await expect(page.getByRole("button", { name: c.last, exact: true })).toBeInViewport({ ratio: 1 });
        // The buy button's label on one line, and clear of the button's round ends: one line alone let 購入する touch
        // the left end with larger text.
        const buy = page.getByRole("button", { name: c.buy, exact: true });
        const label = await buy.evaluate((b) => {
          const range = document.createRange();
          range.selectNodeContents(b.childNodes[0]);
          const rects = [...range.getClientRects()];
          const box = b.getBoundingClientRect();
          const scale = box.width / (b as HTMLElement).offsetWidth;
          return {
            lines: new Set(rects.map((r) => Math.round(r.top))).size,
            left: (Math.min(...rects.map((r) => r.left)) - box.left) / scale,
            right: (box.right - b.querySelector("svg")!.getBoundingClientRect().right) / scale,
          };
        });
        expect(label.lines).toBe(1);
        expect(label.left, "label inset, left").toBeGreaterThanOrEqual(32);
        expect(label.right, "arrow inset, right").toBeGreaterThanOrEqual(32);
        await check(page, info, `K3-metro-three-chips-${c.id}`);
        if (!c.large) return;

        await buy.click();
        await expect(root).toHaveAttribute("data-screen", "review");
        await page.getByRole("button", { name: c.pay, exact: true }).click();
        await page.getByRole("button", { name: c.card, exact: true }).click();
        await page.getByRole("button", { name: c.insert }).click();
        await expect(root).toHaveAttribute("data-screen", "done");
        await page.getByRole("button", { name: c.none }).click();
        await expect(page.getByRole("heading", { name: c.number })).toBeVisible();
        // The three lines of the receipt whole: its list does not scroll.
        expect(await page.locator("[data-receipt] ul").evaluate((ul) => ul.scrollHeight - ul.clientHeight)).toBe(0);
        await check(page, info, `K8-metro-reference-number-${c.id}`, async () =>
          page.clock.setSystemTime((await page.evaluate(() => Date.now())) - 60_000),
        );
      });
    }

    // Every language its screen offers (R-033): the same machine in English (¥) and in Korean (엔). The sign keeps
    // its kanji; the reading under it follows the language.
    for (const lang of [
      { id: "en", pick: "English", touch: /Buy by touch/, lines: ["¥180–200", "¥220–260", "¥280–300", "¥340–400", "¥480–600"], place: "Asakusa", child: "Child round trip", add: "Select", buy: "Buy", offer: "¥940", total: "¥360" },
      { id: "ko", pick: "한국어", touch: /화면을 눌러서 구매/, lines: ["180–200엔", "220–260엔", "280–300엔", "340–400엔", "480–600엔"], place: "아사쿠사", child: "어린이 왕복", add: "선택", buy: "구매하기", offer: "940엔", total: "360엔" },
    ]) {
      test(`K1, K3, K4 and K6 in ${lang.pick}`, async ({ page }, info) => {
        await page.goto("/kiosk?k=jp_metro");
        const root = kioskRoot(page);
        await readClaim(page);
        await page.getByRole("button", { name: lang.pick }).click();
        await expect(root).toHaveAttribute("lang", lang.id);
        await expect(page.getByRole("button", { name: lang.touch })).toBeEnabled();
        await expect(root.getByText(lang.offer)).toBeVisible();
        await check(page, info, `K1-metro-attract-${lang.id}`);

        await page.getByRole("button", { name: lang.touch }).click();
        await expect(root).toHaveAttribute("data-screen", "menu");
        for (const [i, line] of lang.lines.entries()) {
          await page.getByRole("button", { name: line, exact: true }).click();
          await check(page, info, `K3-metro-${BANDS_JA[i].id}-${lang.id}`);
        }
        await page.getByRole("button", { name: lang.lines[0], exact: true }).click();
        // The sign: the kanji with its reading in this language.
        const tile = buttonWithText(page, lang.place);
        await expect(tile).toContainText("浅草");

        await tile.click();
        const sheet = page.getByRole("dialog", { name: lang.place });
        await expect(buttonWithText(sheet, lang.child)).toBeVisible();
        await check(page, info, `K4-metro-ticket-${lang.id}`);
        await sheet.getByRole("button", { name: lang.add, exact: true }).click();
        await tile.click();
        await buttonWithText(sheet, lang.child).click();
        await sheet.getByRole("button", { name: lang.add, exact: true }).click();
        await expect(sheet).toBeHidden();
        await page.getByRole("button", { name: lang.buy, exact: true }).click();
        await expect(root).toHaveAttribute("data-screen", "review");
        // An adult one way 180 + a child round trip 180.
        await expect(root.getByText(lang.total, { exact: true }).last()).toBeVisible();
        await check(page, info, `K6-metro-review-${lang.id}`);
      });
    }
  });

  // The owner 11-28 (barge tag): MALO's English menu "overlaps": names at 42.5 and 48px side by side, cards 606 and
  // 678 high, and row 2's price and kcal hidden under the cart sheet. Korean is the reference and stays as it is:
  // 48px names, 534px cards, row 2 ending at 1388, above the sheet and its fade.
  for (const lang of [
    { id: "ko", button: "한국어", dine: "매장에서 먹기", touch: /화면을 눌러서 주문/, sides: "사이드" },
    { id: "en", button: "English", dine: "Eat here", touch: /Order by touch/, sides: "Sides" },
  ] as const) {
    test(`malo menu in ${lang.id}: one name size, one card height, two whole rows above the cart sheet`, async ({ page }) => {
      await page.goto("/kiosk?k=malo");
      const root = kioskRoot(page);
      await readClaim(page);
      await root.getByRole("group").getByRole("button", { name: lang.button }).click();
      await root.getByRole("button", { name: lang.touch }).click();
      await buttonWithText(root, lang.dine).click();
      await expect(root).toHaveAttribute("data-screen", "menu");
      const m = await gridMeasure(page);
      expect(m.row2Bottom, "row 2 ends where Korean's does").toBeLessThanOrEqual(1388);
      if (lang.id === "ko") {
        expect(m.sizes).toEqual(Array(8).fill(48));
        expect(m.heights.slice(0, 4)).toEqual([534, 534, 534, 534]);
        return;
      }
      expect(new Set(m.sizes).size, `name sizes ${m.sizes}`).toBe(1);
      expect(m.sizes[0]).toBeGreaterThanOrEqual(40);
      expect(new Set(m.heights).size, `card heights ${m.heights}`).toBe(1);
      // Another category keeps the same name size and card height.
      await root.getByRole("navigation").getByRole("button", { name: lang.sides }).click();
      const sides = await gridMeasure(page);
      expect(new Set(sides.sizes)).toEqual(new Set([m.sizes[0]]));
      expect(new Set(sides.heights)).toEqual(new Set([m.heights[0]]));
    });
  }

  // The same measurement on the rail (owner 11-28): its All-stop cards were 528 and 588 high in English, and row 2
  // ended under the cart sheet in every language, Korean included (1532 against 1432).
  for (const lang of [
    { id: "ko", button: "한국어", touch: /화면을 눌러서/, cat: "일반열차" },
    { id: "en", button: "English", touch: /Buy by touch/, cat: "All-stop" },
    { id: "ja", button: "日本語", touch: /タッチ/, cat: "一般列車" },
  ] as const) {
    test(`rail all-stop in ${lang.id}: one card height, two whole rows above the cart sheet`, async ({ page }) => {
      await page.goto("/kiosk?k=airport_rail");
      const root = kioskRoot(page);
      await readClaim(page);
      await root.getByRole("group").getByRole("button", { name: lang.button }).click();
      await root.getByRole("button", { name: lang.touch }).click();
      await expect(root).toHaveAttribute("data-screen", "menu");
      await root.getByRole("navigation").getByRole("button", { name: lang.cat }).click();
      const m = await gridMeasure(page);
      expect(new Set(m.sizes).size, `name sizes ${m.sizes}`).toBe(1);
      expect(new Set(m.heights).size, `card heights ${m.heights}`).toBe(1);
      expect(m.row2Bottom).toBeLessThanOrEqual(1388);
    });
  }

  // kibo-fd on 272a464 (I-544): with larger text the names stayed 42.5 in English and 43.7 in Japanese, as the
  // longest word capped them; Korean grew 48 → 55.2. Where the longest word cannot fit two columns at 55.2 the grid
  // goes to one column of row cards (picture left, name and price right), and the names grow as Korean's do.
  for (const c of [
    { k: "malo", id: "en", button: "English", touch: /Order by touch/, dine: "Eat here", cat: null, cols: 1 },
    { k: "malo", id: "ko", button: "한국어", touch: /화면을 눌러서 주문/, dine: "매장에서 먹기", cat: null, cols: 2 },
    { k: "airport_rail", id: "ja", button: "日本語", touch: /タッチ/, dine: null, cat: "一般列車", cols: 1 },
    { k: "airport_rail", id: "en", button: "English", touch: /Buy by touch/, dine: null, cat: "Cards and passes", cols: 1 },
  ] as const) {
    test(`${c.k} menu in ${c.id} with larger text: names at 55.2px, ${c.cols === 1 ? "one column of row cards" : "two columns as before"}`, async ({ page }, info) => {
      await page.goto(`/kiosk?k=${c.k}`);
      const root = kioskRoot(page);
      await readClaim(page);
      await root.getByRole("button", { name: "큰 글씨 · 낮은 화면" }).click();
      await root.getByRole("group").getByRole("button", { name: c.button }).click();
      await root.getByRole("button", { name: c.touch }).click();
      if (c.dine) await buttonWithText(root, c.dine).click();
      await expect(root).toHaveAttribute("data-screen", "menu");
      if (c.cat) await root.getByRole("navigation").getByRole("button", { name: c.cat }).click();
      const m = await page.evaluate(() => {
        const tiles = [...document.querySelectorAll('[data-screen="menu"] button')].filter((b) => b.querySelector("[data-tile-name]")).slice(0, 4);
        return tiles.map((t) => {
          const pic = t.firstElementChild!.getBoundingClientRect();
          const name = t.querySelector("[data-tile-name]")!;
          return { size: parseFloat(getComputedStyle(name).fontSize), left: Math.round(t.getBoundingClientRect().left), picRight: pic.right, nameLeft: name.getBoundingClientRect().left };
        });
      });
      expect(new Set(m.map((t) => t.size))).toEqual(new Set([55.2]));
      expect(new Set(m.map((t) => t.left)).size).toBe(c.cols);
      // A row card: the picture beside the text, not a two-column card stretched to the full width.
      if (c.cols === 1) for (const t of m) expect(t.picRight).toBeLessThanOrEqual(t.nameLeft);
      if (c.cols === 1) await check(page, info, `K3-${c.k}-${c.id}-large-one-column`);
    });
  }

  test("MALO in English: K1 to K8", async ({ page }, info) => {
    await page.clock.install();
    await page.goto("/kiosk?k=malo");
    const root = kioskRoot(page);
    await readClaim(page);
    await page.getByRole("button", { name: "English" }).click();
    await expect(page.getByRole("button", { name: /Order by touch/ })).toBeEnabled();
    await check(page, info, "K1-attract-en");
    // kibo-fd's tidy table row 6: "(QR)" never sits alone on the talk card's last line.
    expect(await lastLineWords(page.getByRole("heading", { name: /Order by talking/ }))).not.toEqual(["(QR)"]);

    await page.getByRole("button", { name: /Order by touch/ }).click();
    await expect(root).toHaveAttribute("data-screen", "dine");
    await check(page, info, "K2-dine-en");

    await page.getByRole("button", { name: "Eat here" }).click();
    await expect(root).toHaveAttribute("data-screen", "menu");
    await expect(buttonWithText(page, "Cheeseburger")).toBeVisible();
    await check(page, info, "K3-menu-en");

    await buttonWithText(page, "Cheeseburger").click();
    const sheet = page.getByRole("dialog", { name: "Cheeseburger" });
    await expect(sheet.getByText("Make it a set?")).toBeVisible();
    await check(page, info, "K4-variant-en");
    await buttonWithText(sheet, "Set").click();
    await sheet.getByRole("button", { name: "Next", exact: true }).click();
    await sheet.getByRole("button", { name: "Next", exact: true }).click();
    await check(page, info, "K4-drink-empty-en");
    await buttonWithText(sheet, "Zero cola").click();
    await sheet.getByRole("button", { name: "Next", exact: true }).click();
    await check(page, info, "K4-ingredients-en");
    await sheet.getByRole("button", { name: "Add", exact: true }).click();

    const upsell = page.getByRole("dialog", { name: "Would you like a dessert too?" });
    await expect(upsell).toBeVisible();
    await check(page, info, "K5-upsell-en");
    await upsell.getByRole("button", { name: "No, thanks" }).click();

    await page.getByRole("button", { name: "Order", exact: true }).click();
    await expect(root).toHaveAttribute("data-screen", "review");
    await check(page, info, "K6-review-en");

    await page.getByRole("button", { name: "Pay" }).click();
    await expect(page.getByRole("heading", { name: "Choose how to pay" })).toBeVisible();
    await check(page, info, "K7-pay-method-en");
    await page.getByRole("button", { name: "Card", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Insert your card below" })).toBeVisible();
    await check(page, info, "K7-card-insert-en");

    await page.getByRole("button", { name: "Insert card" }).click();
    await expect(root).toHaveAttribute("data-screen", "done");
    await check(page, info, "K8-receipt-en");
    await page.getByRole("button", { name: "No receipt" }).click();
    await expect(page.getByRole("heading", { name: "Order number" })).toBeVisible();
    await check(page, info, "K8-order-number-en", async () =>
      page.clock.setSystemTime((await page.evaluate(() => Date.now())) - 60_000),
    );
  });
});

/** True when a line of the list ends below the list's visible edge and no fade says there is more (a cue that is
 * never there, such as "[data-no-cue]", asks whether any line is hidden at all). */
async function hiddenWithoutCue(page: Page, list: string, cue: string) {
  return page.evaluate(
    ([list, cue]) => {
      const ul = document.querySelector(list)!;
      const edge = ul.getBoundingClientRect().bottom;
      const hidden = [...ul.querySelectorAll("li")].some((li) => li.getBoundingClientRect().bottom > edge + 1);
      return hidden && !document.querySelector(cue);
    },
    [list, cue] as const,
  );
}

/** The menu grid's first eight tiles: each name's font size, each card's height, and where row 2 ends. */
async function gridMeasure(page: Page) {
  return page.evaluate(() => {
    const tiles = [...document.querySelectorAll('[data-screen="menu"] button')].filter((b) => b.querySelector("[data-tile-name]")).slice(0, 8);
    return {
      sizes: tiles.map((t) => Math.round(parseFloat(getComputedStyle(t.querySelector("[data-tile-name]")!).fontSize) * 10) / 10),
      heights: tiles.map((t) => Math.round(t.getBoundingClientRect().height)),
      row2Bottom: Math.round(Math.max(...tiles.slice(2, 4).map((t) => t.getBoundingClientRect().bottom))),
    };
  });
}
