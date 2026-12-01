// Renders the blog figures: docs/images/src/NAME.html -> docs/images/NAME.webp (1440 px wide, height to content).
// Offline on purpose: fonts come from videos/deck-final/assets/fonts. Fails on text under 22 px, content past the
// figure's edge, or a missing font. Run: node docs/images/src/render.mjs [name ...]
import { readdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import sharp from "sharp";

const DIR = dirname(fileURLToPath(import.meta.url));
const names = process.argv.slice(2).length ? process.argv.slice(2) : readdirSync(DIR).filter((f) => f.endsWith(".html")).map((f) => f.slice(0, -5));
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, offline: true });
let failed = false;
for (const name of names) {
  const page = await context.newPage();
  await page.goto(pathToFileURL(resolve(DIR, `${name}.html`)).href, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  const problems = await page.evaluate(() => {
    const out = [];
    for (const f of ['700 38px "Space Grotesk"', '400 22px "IBM Plex Sans"', '600 22px "IBM Plex Sans"', '700 22px "IBM Plex Sans"']) if (!document.fonts.check(f)) out.push(`font not loaded: ${f}`);
    const fig = document.querySelector(".fig").getBoundingClientRect();
    if (document.documentElement.scrollWidth > 1440) out.push(`page is ${document.documentElement.scrollWidth}px wide`);
    const walker = document.createTreeWalker(document.querySelector(".fig"), NodeFilter.SHOW_TEXT);
    const seen = new Set();
    while (walker.nextNode()) {
      const t = walker.currentNode.textContent.trim(), el = walker.currentNode.parentElement;
      if (!t || seen.has(el)) continue;
      seen.add(el);
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < 22) out.push(`small text ${size}px: "${t.slice(0, 40)}"`);
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      if (r.left < fig.left + 55 || r.right > fig.right - 55) out.push(`past the edge: "${t.slice(0, 40)}" (${Math.round(r.left)} to ${Math.round(r.right)})`);
      const box = el.closest(".card, .pill, .chip");
      if (box) { const b = box.getBoundingClientRect(); if (r.left < b.left + 4 || r.right > b.right - 4 || r.bottom > b.bottom - 2) out.push(`outside its box: "${t.slice(0, 40)}"`); }
    }
    return out;
  });
  const out = resolve(DIR, `../${name}.webp`);
  await sharp(await page.locator(".fig").screenshot()).webp({ quality: 88 }).toFile(out);
  const meta = await sharp(out).metadata();
  console.log(`${name}.webp ${meta.width}x${meta.height} ${statSync(out).size} bytes${problems.length ? "\n  " + problems.join("\n  ") : ""}`);
  if (problems.length) failed = true;
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
