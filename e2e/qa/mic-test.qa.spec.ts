import { expect, test } from "@playwright/test";
import { qaState, type Findings, type Profile } from "./checks";

// UI QA of /mic-test (development page for real phones) at the four phone sizes, judged by the phone numbers.
// The project's fake microphone (playwright.qa.config.ts) lets the tested state be reached without a person.

const MIC_TEST: Profile = { route: "/mic-test", root: "body", minFont: 16, minTarget: 56 };

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 360, height: 800 },
  { width: 430, height: 932 },
  { width: 320, height: 700 },
];

const STRICT = process.env.QA_ALL === "1";

test.use({ viewport: VIEWPORTS[0], locale: "en-US" });

function judge(f: Findings, where: string) {
  expect.soft(f.h, `${where}: H failures`).toEqual([]);
  if (STRICT) expect.soft(f.t, `${where}: T misses`).toEqual([]);
}

test("mic-test: before and after the tests", async ({ page }, info) => {
  await page.goto("/mic-test");
  await expect(page.getByTestId("browser")).toBeVisible({ timeout: 60_000 });
  for (const vp of VIEWPORTS) {
    await page.setViewportSize(vp);
    await page.evaluate(() => scrollTo(0, 0));
    judge(await qaState(page, info, MIC_TEST, "start", { reflow: true }), `/mic-test start ${vp.width}x${vp.height}`);
  }

  await page.setViewportSize(VIEWPORTS[0]);
  await page.getByRole("button", { name: "Test microphone" }).click();
  await expect(page.getByText("Microphone works.")).toBeVisible();
  await page.getByRole("button", { name: "Test speaker" }).click();
  await expect(page.getByTestId("result-line")).toContainText("tone played", { timeout: 10_000 });
  for (const vp of VIEWPORTS) {
    await page.setViewportSize(vp);
    await page.getByTestId("result-line").scrollIntoViewIfNeeded();
    judge(await qaState(page, info, MIC_TEST, "tested", { reflow: true }), `/mic-test tested ${vp.width}x${vp.height}`);
  }
});

test("mic-test: the level-gap recording with the greeting clip, saved as a WAV and its marks", async ({ page }, info) => {
  const SIZES = VIEWPORTS.filter((v) => v.width !== 430);
  // Nothing leaves the phone: only GETs for the page, its assets and the clip, none to /api/.
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" || new URL(r.url()).pathname.startsWith("/api/")) sent.push(`${r.method()} ${r.url()}`);
  });
  await page.goto("/mic-test");
  await expect(page.getByTestId("browser")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /Start recording/ }).click();
  // The clip (about 2.9 s) has ended once 4 s are kept; the cue still says to stay silent.
  await expect.poll(async () => Number((await page.getByTestId("levelgap-elapsed").textContent())?.split(" ")[0]), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);
  await expect(page.getByTestId("levelgap-cue")).toContainText("조용히 계세요");
  for (const vp of SIZES) {
    await page.setViewportSize(vp);
    await page.getByTestId("levelgap-cue").scrollIntoViewIfNeeded();
    judge(await qaState(page, info, MIC_TEST, "levelgap-recording", { reflow: true }), `/mic-test recording ${vp.width}x${vp.height}`);
  }
  await page.getByRole("button", { name: /Stop/ }).click();
  await expect(page.getByTestId("levelgap-clip")).toContainText(/Greeting clip: \d+\.\d\d s to \d+\.\d\d s/);

  const wav = page.waitForEvent("download");
  await page.getByRole("link", { name: /Save WAV/ }).click();
  const wavFile = await (await wav).path();
  const bytes = (await import("node:fs")).readFileSync(wavFile);
  expect(bytes.subarray(0, 4).toString()).toBe("RIFF");
  expect(bytes.readUInt32LE(24)).toBe(16000);
  expect(bytes.length).toBeGreaterThan(44 + 4 * 16000 * 2);
  const json = page.waitForEvent("download");
  await page.getByRole("link", { name: /Save marks/ }).click();
  const marks = JSON.parse((await import("node:fs")).readFileSync(await (await json).path(), "utf8"));
  expect(marks.clip.url).toBe("/audio/greeting/open/greetingDine-ko.mp3");
  expect(marks.clip.endS - marks.clip.startS).toBeGreaterThan(2.5);
  expect(marks.clip.endS - marks.clip.startS).toBeLessThan(3.5);
  expect(marks.orderAskedAtS).toEqual([
    [10, 16],
    [35, 41],
  ]);
  expect(sent).toEqual([]);
  expect((await wav).suggestedFilename()).toMatch(/^kibo-levelgap-\d{8}-\d{6}-clip-\d+\.\d\d-\d+\.\d\d\.wav$/);
  for (const vp of SIZES) {
    await page.setViewportSize(vp);
    await page.getByTestId("levelgap-done").scrollIntoViewIfNeeded();
    judge(await qaState(page, info, MIC_TEST, "levelgap-recorded", { reflow: true }), `/mic-test recorded ${vp.width}x${vp.height}`);
  }
});
