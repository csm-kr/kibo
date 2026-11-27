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

test("mic-test: a talk-over take, saved as the microphone, KIBO's voice as played, and the marks", async ({ page }, info) => {
  test.setTimeout(120_000);
  const SIZES = VIEWPORTS.filter((v) => v.width !== 430);
  const fs = await import("node:fs");
  // Nothing leaves the phone: only GETs for the page, its assets and KIBO's clips, none to /api/.
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" || new URL(r.url()).pathname.startsWith("/api/")) sent.push(`${r.method()} ${r.url()}`);
  });
  await page.goto("/mic-test");
  await expect(page.getByTestId("browser")).toBeVisible({ timeout: 60_000 });
  const take = page.getByTestId("talkover");
  await take.getByRole("radio", { name: /Say the order over KIBO/ }).check();
  await take.getByRole("textbox").fill("QA phone, volume 70%");
  for (const vp of SIZES) {
    await page.setViewportSize(vp);
    await take.scrollIntoViewIfNeeded();
    judge(await qaState(page, info, MIC_TEST, "talkover-start", { reflow: true }), `/mic-test talk-over start ${vp.width}x${vp.height}`);
  }
  await page.setViewportSize(VIEWPORTS[0]);
  await take.getByRole("button", { name: /Start the take/ }).click();
  await expect(page.getByTestId("talkover-cue")).toContainText("조용히 계세요");
  // After the 5 s lead the cue asks for the order, while KIBO still plays.
  await expect(page.getByTestId("talkover-cue")).toContainText("지금 주문을 말하세요", { timeout: 10_000 });
  for (const vp of SIZES) {
    await page.setViewportSize(vp);
    await page.getByTestId("talkover-cue").scrollIntoViewIfNeeded();
    judge(await qaState(page, info, MIC_TEST, "talkover-recording", { reflow: true }), `/mic-test talk-over recording ${vp.width}x${vp.height}`);
  }
  // The take ends by itself 3 s after KIBO's 13 s.
  await expect(page.getByTestId("talkover-done")).toBeVisible({ timeout: 30_000 });

  const save = async (name: RegExp) => {
    const d = page.waitForEvent("download");
    await page.getByRole("link", { name }).click();
    return { file: await (await d).path(), name: (await d).suggestedFilename() };
  };
  const mic = await save(/Save microphone WAV/);
  const ref = await save(/Save KIBO voice WAV/);
  const json = await save(/Save marks/);
  const marks = JSON.parse(fs.readFileSync(json.file, "utf8"));
  expect(mic.name).toMatch(/^kibo-talkover-over-\d{8}-\d{6}-mic\.wav$/);
  expect(ref.name).toMatch(/^kibo-talkover-over-\d{8}-\d{6}-ref\.wav$/);
  expect(marks.kind).toBe("kibo-talkover");
  expect(marks.note).toBe("QA phone, volume 70%");
  expect(marks.ref.clips).toHaveLength(2);
  for (const c of marks.ref.clips) expect(c.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(marks.cues.map((c: { cue: string }) => c.cue)).toEqual(["silent", "order", "silent", "end"]);
  expect(marks.outputTimestamps.length).toBe(2);
  expect(marks.settings.echoCancellation).toBe(true);
  // Both WAVs at the context rate, from about the same context time, and long enough for the take.
  const wav = (f: string) => {
    const b = fs.readFileSync(f);
    expect(b.subarray(0, 4).toString()).toBe("RIFF");
    return { rate: b.readUInt32LE(24), pcm: new Int16Array(b.buffer, b.byteOffset + 44, (b.length - 44) / 2) };
  };
  const m = wav(mic.file);
  const r = wav(ref.file);
  expect(m.rate).toBe(marks.rate);
  expect(r.rate).toBe(marks.rate);
  expect(Math.abs(marks.mic.firstSampleS - marks.ref.firstSampleS)).toBeLessThan(0.05);
  expect(m.pcm.length / m.rate).toBeGreaterThan(15);
  // The tap holds KIBO's voice from when the first clip was scheduled, and silence before it.
  const at = (s: number) => Math.round((s - marks.ref.firstSampleS) * r.rate);
  const rms = (a: number, b: number) => Math.sqrt(r.pcm.subarray(a, b).reduce((n, x) => n + x * x, 0) / (b - a)) / 32768;
  const first = marks.ref.clips[0].startS;
  expect(rms(0, at(first) - 10)).toBeLessThan(1e-4);
  expect(rms(at(first), at(first + 3))).toBeGreaterThan(0.01);
  expect(sent).toEqual([]);
  for (const vp of SIZES) {
    await page.setViewportSize(vp);
    await page.getByTestId("talkover-done").scrollIntoViewIfNeeded();
    judge(await qaState(page, info, MIC_TEST, "talkover-recorded", { reflow: true }), `/mic-test talk-over recorded ${vp.width}x${vp.height}`);
  }
});

// kibo-59 11-27: the owner gave up on the take form ("너무 어려운데?"). Take 1 is one tap at the top: "over", no typed
// fields, a large cue with the seconds left, then one button that hands the three files to the share sheet.
test.describe("mic-test: the one-tap take at the top", () => {
  test.use({ locale: "ko-KR" });

  async function record(page: import("@playwright/test").Page, info: import("@playwright/test").TestInfo, judged: boolean) {
    const sent: string[] = [];
    page.on("request", (r) => {
      if (r.method() !== "GET" || new URL(r.url()).pathname.startsWith("/api/")) sent.push(`${r.method()} ${r.url()}`);
    });
    await page.goto("/mic-test");
    const quick = page.getByTestId("quick-take");
    await expect(quick).toBeVisible({ timeout: 60_000 });
    // It comes first, with nothing to fill in.
    const top = await quick.boundingBox();
    expect(top!.y).toBeLessThan((await page.getByTestId("browser").boundingBox())!.y);
    await expect(quick.getByRole("textbox")).toHaveCount(0);
    await expect(quick.getByRole("radio")).toHaveCount(0);
    const start = quick.getByRole("button", { name: /녹음 시작 \(16초\)/ });
    await expect(start).toBeInViewport();
    if (judged)
      for (const vp of [VIEWPORTS[1], VIEWPORTS[0]]) {
        await page.setViewportSize(vp);
        judge(await qaState(page, info, MIC_TEST, "quick-start", { reflow: true }), `/mic-test quick start ${vp.width}x${vp.height}`);
      }
    await start.click();
    const cue = page.getByTestId("quick-cue");
    await expect(cue).toContainText("조용히 계세요");
    await expect(cue).toContainText(/\d+초 남음/);
    await expect(cue).toContainText("지금 주문을 말하세요", { timeout: 10_000 });
    // The card's full width while recording.
    const box = (await cue.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual((await quick.boundingBox())!.width * 0.85);
    if (judged)
      for (const vp of [VIEWPORTS[1], VIEWPORTS[0]]) {
        await page.setViewportSize(vp);
        judge(await qaState(page, info, MIC_TEST, "quick-recording", { reflow: true }), `/mic-test quick recording ${vp.width}x${vp.height}`);
      }
    const send = page.getByTestId("quick-take").getByRole("button", { name: /파일 보내기/ });
    await expect(send).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("quick-take").getByRole("button")).toHaveCount(1);
    if (judged)
      for (const vp of [VIEWPORTS[1], VIEWPORTS[0]]) {
        await page.setViewportSize(vp);
        judge(await qaState(page, info, MIC_TEST, "quick-recorded", { reflow: true }), `/mic-test quick recorded ${vp.width}x${vp.height}`);
      }
    return { send, sent };
  }

  test("where files can be shared: one share call with the three files, named as the watcher expects", async ({ page }, info) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => {
      const w = window as unknown as { __shared: { name: string; type: string; size: number }[][] };
      w.__shared = [];
      Object.assign(navigator, {
        canShare: (d: { files?: File[] }) => Array.isArray(d.files),
        share: async (d: { files: File[] }) => {
          w.__shared.push(d.files.map((f) => ({ name: f.name, type: f.type, size: f.size })));
        },
      });
    });
    const { send, sent } = await record(page, info, true);
    await send.click();
    const shared = await page.evaluate(() => (window as unknown as { __shared: { name: string; type: string; size: number }[][] }).__shared);
    expect(shared).toHaveLength(1);
    expect(shared[0].map((f) => f.name)).toEqual([
      expect.stringMatching(/^kibo-talkover-over-\d{8}-\d{6}-mic\.wav$/),
      expect.stringMatching(/^kibo-talkover-over-\d{8}-\d{6}-ref\.wav$/),
      expect.stringMatching(/^kibo-talkover-over-\d{8}-\d{6}\.json$/),
    ]);
    expect(shared[0].map((f) => f.type)).toEqual(["audio/wav", "audio/wav", "application/json"]);
    // 16 s of 16-bit mono at 48 kHz or more.
    expect(shared[0][0].size).toBeGreaterThan(15 * 48_000 * 2);
    expect(sent).toEqual([]);
  });

  test("where files cannot be shared: the same button saves the three files", async ({ page }, info) => {
    test.setTimeout(120_000);
    const fs = await import("node:fs");
    await page.addInitScript(() => Object.assign(navigator, { canShare: undefined, share: undefined }));
    const { send, sent } = await record(page, info, false);
    const names: string[] = [];
    const files: string[] = [];
    page.on("download", async (d) => {
      names.push(d.suggestedFilename());
      files.push((await d.path())!);
    });
    await send.click();
    await expect.poll(() => files.length, { timeout: 10_000 }).toBe(3);
    expect(names).toEqual([
      expect.stringMatching(/^kibo-talkover-over-\d{8}-\d{6}-mic\.wav$/),
      expect.stringMatching(/^kibo-talkover-over-\d{8}-\d{6}-ref\.wav$/),
      expect.stringMatching(/^kibo-talkover-over-\d{8}-\d{6}\.json$/),
    ]);
    const marks = JSON.parse(fs.readFileSync(files[2], "utf8"));
    expect(marks.kind).toBe("kibo-talkover");
    expect(marks.take).toBe("over");
    expect(marks.note).toBe("");
    expect(sent).toEqual([]);
  });
});

