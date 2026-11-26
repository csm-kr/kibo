// Where does the time between the tap and the open microphone go (11-26)? The second measurement
// (evidence/tap-to-hello-local-after.json) showed the microphone open later than the baseline, on a machine far busier
// than at the baseline. Per run this marks, in the page: the permission query, getUserMedia called and answered, the
// worklet module, the first sound, the first mic state after "starting"; and just before the tap a plain
// getUserMedia on an empty page of the same browser (plainGumMs: the machine's own time for it). Every other run
// answers 404 for the prepared greeting, so the clip's effect shows. No Live session: /api/live-token is held back
// in the browser for 4 s and refused there, so nothing reaches the server and no voice start is counted.
//
// With `ask` the browser has not been allowed the microphone yet (its question is answered yes at once by the fake
// UI): the path of a first visit, where the token and the greeting wait for the microphone.
//
//   npx tsx spikes/fast-hello/mic-open.ts 8 [ask]     (against a server on http://localhost:3200)
// Prints one JSON line per run; the runs of 11-26 and 11-27 are in spikes/fast-hello/logs/mic-open-*.json.
import { chromium, type Browser } from "playwright";

const URL_BASE = "http://localhost:3200";
const N = Number(process.argv[2] ?? "6");
const ASK = process.argv[3] === "ask";

const PROBE = `(() => {
  const M = (window.__d = { abs: {}, states: [] });
  const mark = (k) => { if (M.abs[k] === undefined) M.abs[k] = performance.now(); };
  addEventListener("click", (e) => { if (e.target && e.target.closest && e.target.closest("[data-tth-tap]")) mark("tap"); }, true);
  const md = navigator.mediaDevices;
  if (md) {
    const gum = md.getUserMedia.bind(md);
    md.getUserMedia = (c) => { mark("gumCall"); return gum(c).then((s) => { mark("gumDone"); return s; }); };
  }
  const add = AudioWorklet.prototype.addModule;
  AudioWorklet.prototype.addModule = function () { mark("modCall"); return add.apply(this, arguments).then((x) => { mark("modDone"); return x; }); };
  const q = navigator.permissions.query.bind(navigator.permissions);
  navigator.permissions.query = (d) => {
    // Only the phone's own question, after the tap.
    if (M.abs.tap === undefined) return q(d);
    mark("permCall");
    return q(d).then((x) => { mark("permDone"); return x; });
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function () { mark("sound"); return start.apply(this, arguments); };
  const f = window.fetch;
  window.fetch = function (input) {
    const url = typeof input === "string" ? input : input && input.url ? input.url : String(input);
    if (url.includes("/api/live-token")) mark("tokenSent");
    return f.apply(this, arguments);
  };
  let last = "";
  const tick = () => {
    const s = document.querySelector("button[data-voice-state]")?.getAttribute("data-voice-state") ?? "";
    if (s && s !== last) { last = s; M.states.push([s, performance.now()]); }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;

async function one(kb: Browser, pb: Browser, clip: boolean) {
  const kctx = await kb.newContext({ viewport: { width: 1440, height: 900 } });
  const pctx = await pb.newContext({ viewport: { width: 390, height: 844 }, locale: "en", isMobile: true, hasTouch: true, permissions: ASK ? [] : ["microphone"] });
  try {
    const kiosk = await kctx.newPage();
    await kiosk.goto(`${URL_BASE}/kiosk?k=malo`);
    const qr = kiosk.locator("img[data-claim-url]");
    await qr.waitFor({ timeout: 60_000 });
    const claim = (await qr.getAttribute("data-claim-url")) ?? "";
    const phone = await pctx.newPage();
    await phone.addInitScript(PROBE);
    await phone.route("**/api/live-token", async (route) => {
      await new Promise((r) => setTimeout(r, 4000));
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UPSTREAM", message: "held back" } }) });
    });
    if (!clip) await phone.route("**/audio/greeting/**", (route) => route.fulfill({ status: 404 }));
    await phone.goto(claim);
    const on = phone.getByRole("button", { name: /Turn on the microphone/ });
    await on.waitFor({ timeout: 60_000 });
    await on.evaluate((el) => el.setAttribute("data-tth-tap", ""));
    await phone.waitForTimeout(1000);
    const permission = await phone.evaluate(async () => (await navigator.permissions.query({ name: "microphone" as PermissionName })).state);
    // A plain getUserMedia on another page of the same browser, just before the tap: the machine's own time for it.
    // (Not with `ask`: it would answer the browser's question for the phone's page too.)
    let plainMs: number | null = null;
    if (!ASK) {
      const plain = await pctx.newPage();
      await plain.goto(`${URL_BASE}/api/health`);
      plainMs = await plain.evaluate(async () => {
        const t = performance.now();
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        const ms = performance.now() - t;
        s.getTracks().forEach((x) => x.stop());
        return Math.round(ms);
      });
      await plain.close();
      await phone.bringToFront();
      await phone.waitForTimeout(300);
    }
    await on.click({ delay: 100 });
    await phone.waitForTimeout(2500);
    const m = await phone.evaluate(() => (window as unknown as { __d: { abs: Record<string, number>; states: [string, number][] } }).__d);
    const t0 = m.abs.tap;
    const rel = (x: number | undefined) => (x === undefined ? null : Math.round(x - t0));
    return {
      clip,
      permission,
      plainGumMs: plainMs,
      permCall: rel(m.abs.permCall),
      permDone: rel(m.abs.permDone),
      tokenSent: rel(m.abs.tokenSent),
      modCall: rel(m.abs.modCall),
      modDone: rel(m.abs.modDone),
      gumCall: rel(m.abs.gumCall),
      gumDone: rel(m.abs.gumDone),
      sound: rel(m.abs.sound),
      micOpen: rel(m.states.find(([s]) => s !== "starting")?.[1]),
      states: m.states.map(([s, at]) => `${s}@${rel(at)}`).join(" "),
    };
  } finally {
    await pctx.close();
    await kctx.close();
  }
}

async function main() {
  const kb = await chromium.launch();
  const pb = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
  try {
    for (let i = 0; i < N; i++) console.log(JSON.stringify(await one(kb, pb, ASK || i % 2 === 0)));
  } finally {
    await pb.close();
    await kb.close();
  }
}
void main();
