// Shared browser driver for the learner (LLM explores) and the runner (no LLM, replays a skill).
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { planSteps, isForbidden, isReviewOpener } from './plan.mjs';

export const KIOSK_URL = process.env.KIOSK_URL ?? pathToFileURL(path.resolve('kiosk/index.html')).href;

// The browser has the kiosk's screen size: portrait 1080x1600 unless the device is another shape
// (KIOSK_VIEWPORT=WxH, e.g. a landscape table-order tablet). A device setting, not a learning rule.
export function kioskViewport(env = process.env) {
  if (!env.KIOSK_VIEWPORT) return { width: 1080, height: 1600 };
  const m = /^(\d+)x(\d+)$/.exec(env.KIOSK_VIEWPORT);
  if (!m) throw new Error(`KIOSK_VIEWPORT must look like 1280x800, got ${env.KIOSK_VIEWPORT}`);
  return { width: Number(m[1]), height: Number(m[2]) };
}

export async function openKiosk() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
    // KIOSK_SLOWMO waits that many milliseconds between actions, so a recording can be followed by eye.
    slowMo: Number(process.env.KIOSK_SLOWMO) || 0,
  });
  // KIOSK_VIDEO_DIR records the kiosk screen of this browser to a .webm there (written when the browser closes).
  const video = process.env.KIOSK_VIDEO_DIR;
  const page = await browser.newPage({ viewport: kioskViewport(), ...(video ? { recordVideo: { dir: video, size: kioskViewport() } } : {}) });
  const alerts = [];
  // Kiosks often use native alert() for errors; capture the text so the agent can read it.
  page.on('dialog', (d) => { alerts.push(d.message()); d.dismiss(); });
  // Read at call time so one process (tests, audit) can open different kiosks.
  await page.goto(process.env.KIOSK_URL ?? KIOSK_URL);
  return { browser, page, alerts };
}

// Real kiosks are full of clickable <div> tiles with no role. The aria tree merges their text
// ("콜라2,000원"), so text matching is ambiguous. We mark every visible clickable element and
// expose its first text line as a "label": the word a human would read on the tile.
// Returns [{ label, near }]: near is the closest text around the element that is not its own label,
// so repeated labels ("+" in every stepper row) can be told apart with "within".
// Keep in step with src/lib/bridge/labels.ts, which replays skills in the product.
const MARK_CLICKABLES = () => {
  const out = [];
  // Toggles and tabs are often <div role="radio"> with a listener and no pointer cursor (pattern 8).
  const ROLES = '[role=button],[role=radio],[role=checkbox],[role=tab],[role=option],[role=switch],[role=menuitem],[role=link]';
  const PRICE = /^[+\-]?[\d,]+\s*원$/;
  document.querySelectorAll('[data-kibo-label]').forEach((e) => e.removeAttribute('data-kibo-label'));
  for (const el of document.querySelectorAll('body *')) {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (s.visibility === 'hidden' || r.width === 0 || r.height === 0) continue;
    const clickable = s.cursor === 'pointer' || el.onclick || ['BUTTON', 'A', 'INPUT', 'LABEL'].includes(el.tagName) || el.matches(ROLES);
    if (!clickable || (el.parentElement && el.parentElement.closest('[data-kibo-label]'))) continue;
    // Tiles mix an emoji line, a "NEW" badge, the name and a price. The name is what a person reads
    // first: the most prominent text (largest font, bold wins ties) that has letters and is not a price.
    // Icon-only controls fall back to aria-label/title, then the symbol itself.
    let label = '', best = -1;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n.textContent.trim();
      if (!/\p{L}/u.test(t) || PRICE.test(t) || !n.parentElement.getClientRects().length) continue;
      const ps = getComputedStyle(n.parentElement);
      const score = parseFloat(ps.fontSize) * (Number(ps.fontWeight) >= 600 ? 1.2 : 1);
      if (score > best) { best = score; label = t; }
    }
    const lines = (el.innerText || el.value || '').split('\n').map((l) => l.trim()).filter(Boolean);
    label = label || el.getAttribute('aria-label') || el.getAttribute('title') || el.value || lines[0] || '';
    if (!label) continue;
    el.setAttribute('data-kibo-label', label);
    let near = '';
    for (let a = el.parentElement; a && !near; a = a.parentElement) {
      near = (a.innerText || '').split('\n').map((l) => l.trim())
        .find((l) => /\p{L}/u.test(l) && l !== label && !PRICE.test(l)) ?? '';
    }
    out.push({ label, near });
  }
  return out;
};

// Smaller screen trees for the model (token budget, pattern 2): drops lines that carry no name a step could use
// (unnamed or emoji-only images, separators, link urls) and folds runs of identical lines into one "(×n)".
// The TAPPABLE LABELS and REPEATED LABELS lines are kept as they are.
export function compactTree(snap) {
  const out = [];
  let last = null, count = 0;
  const flush = () => { if (last !== null) out.push(count > 1 ? `${last} (×${count})` : last); };
  for (const line of snap.split('\n')) {
    const img = line.match(/^\s*- img(?: "([^"]*)")?:?$/);
    if ((img && !/[\p{L}\p{N}]/u.test(img[1] ?? '')) || /^\s*- separator\b/.test(line) || /^\s*- \/url:/.test(line)) continue;
    if (line === last && !/^(TAPPABLE|REPEATED) LABELS:/.test(line)) { count++; continue; }
    flush();
    last = line; count = 1;
  }
  flush();
  return out.join('\n');
}

function repeatedLine(marks) {
  const by = new Map();
  for (const m of marks) by.set(m.label, [...(by.get(m.label) ?? []), m.near]);
  const rep = [...by].filter(([, near]) => near.length > 1)
    .map(([label, near]) => `${JSON.stringify(label)} ×${near.length} near [${near.join(' | ')}]`);
  return rep.length ? `\nREPEATED LABELS: ${rep.join('; ')} (add "within": "<text near the one you mean>" to a step)` : '';
}

// The tappable labels on screen now, as the snapshot names them.
export const tappableLabels = async (page) => (await page.evaluate(MARK_CLICKABLES)).map((m) => m.label);

export async function snapshot(page, alerts) {
  const tree = await page.locator('body').ariaSnapshot();
  const marks = await page.evaluate(MARK_CLICKABLES);
  const a = alerts.splice(0);
  return compactTree((a.length ? `ALERT: ${a.join(' | ')}\n` : '') + tree
    + `\nTAPPABLE LABELS: ${JSON.stringify(marks.map((m) => m.label))}` + repeatedLine(marks));
}

// Marks the one element a label step means with data-kibo-pick. With "within", among the elements with that
// label, the ones whose nearest ancestor holding the "within" text is closest win (the + in the shot's own row).
const PICK_LABEL = ({ label, within }) => {
  document.querySelectorAll('[data-kibo-pick]').forEach((e) => e.removeAttribute('data-kibo-pick'));
  const all = [...document.querySelectorAll('[data-kibo-label]')];
  const els = all.filter((e) => e.getAttribute('data-kibo-label') === label);
  const nearOf = (el) => {
    for (let a = el.parentElement; a; a = a.parentElement) {
      const l = (a.innerText || '').split('\n').map((x) => x.trim()).find((x) => /\p{L}/u.test(x) && x !== label && !/^[+\-]?[\d,]+\s*원$/.test(x));
      if (l) return l;
    }
    return '';
  };
  let pick = els;
  if (within) {
    const dist = (el) => { let d = 0; for (let a = el; a; a = a.parentElement, d++) if ((a.innerText || '').includes(within)) return d; return Infinity; };
    const ds = els.map(dist);
    const m = Math.min(...ds);
    pick = m === Infinity ? [] : els.filter((_, i) => ds[i] === m);
  }
  if (pick.length === 1) pick[0].setAttribute('data-kibo-pick', '');
  const similar = els.length ? [] : [...new Set(all.map((e) => e.getAttribute('data-kibo-label')).filter((l) => l.includes(label) || label.includes(l)))].slice(0, 8);
  return { count: els.length, picked: pick.length, near: els.map(nearOf), similar };
};

// Returns a locator for exactly one element, or throws an error that says how to fix the step.
async function locate(page, step) {
  if (step.label) {
    await page.evaluate(MARK_CLICKABLES);
    const r = await page.evaluate(PICK_LABEL, { label: step.label, within: step.within });
    if (r.picked === 1) return page.locator('[data-kibo-pick]');
    if (!r.count) return { missing: `no tappable label ${JSON.stringify(step.label)} on this screen${r.similar.length ? `; labels containing it: ${JSON.stringify(r.similar)}` : ''}` };
    if (step.within && !r.picked) return { missing: `no ${JSON.stringify(step.label)} near ${JSON.stringify(step.within)}` };
    throw new Error(`label ${JSON.stringify(step.label)} matches ${r.count} elements (near: ${r.near.join(' | ')}); add "within": "<text near the one you mean>"`);
  }
  const loc = step.role ? page.getByRole(step.role, { name: step.name, exact: step.exact ?? false }) : page.getByText(step.text, { exact: step.exact ?? false });
  let hits = await loc.all();
  if (step.within) {
    const ds = await Promise.all(hits.map((h) => h.evaluate((el, w) => { let d = 0; for (let a = el; a; a = a.parentElement, d++) if ((a.innerText || '').includes(w)) return d; return 1e9; }, step.within)));
    const m = Math.min(...ds);
    hits = m >= 1e9 ? [] : hits.filter((_, i) => ds[i] === m);
  }
  if (hits.length === 1) return hits[0];
  if (!hits.length) return { missing: `nothing matches ${JSON.stringify(step)} on this screen` };
  throw new Error(`${JSON.stringify(step)} matches ${hits.length} elements; add "within": "<text near the one you mean>" or "exact": true`);
}

const describe = (s) => [s.label, s.name, s.text].find(Boolean);

// The tappable elements that look like the target and sit next to it: same tag, role and first class, under the
// nearest of its 4 closest ancestors that holds one. A chip among other chips or one of a popup's two offers has
// them; a lone add or close button does not (round 4: tells a customer choice from a control). Text is for prices.
const LOOK_ALIKES = (el) => {
  const target = el.closest('[data-kibo-label]') ?? el;
  const shape = (e) => `${e.tagName}|${e.getAttribute('role') ?? ''}|${e.classList[0] ?? ''}`;
  const text = (e) => (e.innerText || '').replace(/\s+/g, ' ').trim();
  let alts = [];
  for (let a = target.parentElement, d = 0; a && d < 4 && !alts.length; a = a.parentElement, d++) {
    alts = [...a.querySelectorAll('[data-kibo-label]')].filter((x) => x !== target && !x.contains(target) && !target.contains(x) && shape(x) === shape(target));
  }
  return { label: target.getAttribute('data-kibo-label') ?? text(target), text: text(target),
    alternatives: alts.map((x) => ({ label: x.getAttribute('data-kibo-label'), text: text(x) })) };
};
export async function lookAlikes(page, loc) {
  await page.evaluate(MARK_CLICKABLES);
  return loc.evaluate(LOOK_ALIKES);
}
// For a screen just opened: each tappable label that was not in `before`, with the labels of its look-alikes among
// those new ones (the other chips of its row), whether it is a radio, checkbox or "+n원" choice, and disabled (sold out).
const NEW_TAPPABLES = (before) => {
  const shape = (e) => `${e.tagName}|${e.getAttribute('role') ?? ''}|${e.classList[0] ?? ''}`;
  const fresh = [...document.querySelectorAll('[data-kibo-label]')].filter((e) => !before.includes(e.getAttribute('data-kibo-label')));
  return fresh.map((e) => {
    let peers = [];
    for (let a = e.parentElement, d = 0; a && d < 4 && !peers.length; a = a.parentElement, d++) {
      peers = fresh.filter((x) => x !== e && a.contains(x) && !x.contains(e) && !e.contains(x) && shape(x) === shape(e));
    }
    return {
      label: e.getAttribute('data-kibo-label'),
      peers: peers.map((x) => x.getAttribute('data-kibo-label')),
      disabled: !!(e.disabled || e.getAttribute('aria-disabled') === 'true' || e.querySelector('input:disabled')),
      choice: !!(e.matches('input[type=radio],input[type=checkbox]') || e.querySelector('input[type=radio],input[type=checkbox]')
        || ['radio', 'checkbox', 'option', 'switch'].includes(e.getAttribute('role'))) || /[+＋]\s*[\d,]+\s*원/.test(e.innerText || ''),
    };
  });
};
export async function newTappables(page, before) {
  await page.evaluate(MARK_CLICKABLES);
  return page.evaluate(NEW_TAPPABLES, [...before]);
}

// One primitive step. Target by label (preferred), role+name, or text,
// optionally narrowed by "within". A payment or checkout control is never clicked (isForbidden in plan.mjs, plus
// opts.forbidden). openReview is the one exception: it taps only the kiosk's order button (isReviewOpener).
export async function act(page, step, opts = {}) {
  const review = step.op === 'openReview';
  const allowed = (t) => (review ? isReviewOpener(t, opts.forbidden) : !isForbidden(t, opts.forbidden));
  const refuse = (what) => new Error(review
    ? `Refused: ${JSON.stringify(what)} is not the order button. openReview taps only the kiosk's order button (주문하기, Order) to open its order review; never a payment, send or forbiddenLabels control`
    : `Refused: ${JSON.stringify(what)} is a payment or checkout control; a skill never needs it (list it in forbiddenLabels)`);
  if (describe(step) && !allowed(describe(step))) throw refuse(describe(step));
  let loc = await locate(page, step);
  if (loc.missing && step.op === 'clickIfVisible') return;
  // The target may still be appearing (an animation, a dialog): look again for up to 3 s, as a click would wait.
  for (const t0 = Date.now(); loc.missing && Date.now() - t0 < 3000;) {
    await page.waitForTimeout(150);
    loc = await locate(page, step);
  }
  if (loc.missing) throw new Error(loc.missing);
  const text = await loc.evaluate((el) => `${el.getAttribute('data-kibo-label') ?? ''}\n${el.innerText ?? ''}`);
  if (!allowed(text)) throw refuse(text.trim().split('\n')[0]);
  // The audit looks at what a step is about to tap (round 4); opts.kind says whether it answers an interrupt.
  if (opts.inspect) await opts.inspect(page, loc, step, opts.kind ?? 'step');
  if (step.op === 'clickIfVisible') return loc.click({ timeout: 2000 });
  if (step.op === 'check') return loc.check({ timeout: 3000 });
  if (step.op === 'uncheck') return loc.uncheck({ timeout: 3000 });
  if (step.op === 'fill') {
    if (!await loc.and(page.locator('input[type="search"], input[type="text"], input:not([type])')).count()) {
      throw new Error('fill requires a search or text input');
    }
    return loc.fill(step.value, { timeout: 3000 });
  }
  if (step.op === 'select') return loc.selectOption({ label: step.value }, { timeout: 3000 });
  return loc.click({ timeout: 3000 });
}

// Answers the skill's interrupts (popups that can come up between any two steps, I-194) that are on screen now: one
// whose text is visible gets its dismiss step, under the same payment rule as any step. Returns the texts answered.
export async function answerInterrupts(page, interrupts, opts = {}) {
  const answered = [];
  for (const it of interrupts ?? []) {
    if (!it?.text || !it.dismiss) continue;
    const shown = await page.getByText(String(it.text)).filter({ visible: true }).count().catch(() => 0);
    if (!shown) continue;
    await act(page, { ...it.dismiss, op: it.dismiss.op === 'clickIfVisible' ? 'clickIfVisible' : 'click' }, { ...opts, kind: 'interrupt' });
    await page.waitForTimeout(150);
    answered.push(it.text);
  }
  return answered;
}

// One step with the skill's interrupts: answered before the step, and when the step fails (a click that timed out
// under a popup, a target the popup hid) answered again and the step retried once. opts.answered collects
// { text, afterError } for the result. A refused step is never retried.
async function interruptible(page, step, opts) {
  const note = (texts, afterError) => texts.forEach((text) => opts.answered?.push({ text, afterError }));
  if (!opts.interrupts?.length) return act(page, step, opts);
  note(await answerInterrupts(page, opts.interrupts, opts), false);
  try {
    return await act(page, step, opts);
  } catch (e) {
    if (/^Refused/.test(e.message)) throw e;
    const texts = await answerInterrupts(page, opts.interrupts, opts).catch(() => []);
    if (!texts.length) throw e;
    note(texts, true);
    return act(page, step, opts);
  }
}

// Executes a recipe (list of steps with {placeholders}): the whole plan is expanded first (plan.mjs), then each
// step runs in order, answering opts.interrupts. Control ops: forEach, repeat, chooseOptions.
export async function runSteps(page, steps, vars, opts = {}) {
  for (const s of planSteps(steps, vars)) await interruptible(page, s, opts);
}
