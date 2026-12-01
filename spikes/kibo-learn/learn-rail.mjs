// KIBO Learn for a fare search: learn a parameterized click recipe from the on-screen controls.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { act, openKiosk, runSteps, snapshot } from './driver.mjs';

const model = process.env.MODEL ?? 'gemini-3.8-flash';
const project = process.env.GOOGLE_CLOUD_PROJECT ?? 'kibo-2026';
const limits = { turns: 14, inputTokens: 24_000 };
const forbidden = ['購入する', 'お支払い', '支払う', 'カードを入れる', '発行する', '発行しない'];
const bindings = {
  query: 'value', destination: 'name', adults: 'value', children: 'value', trip: 'value',
  maxTransfers: 'value', expressOp: 'op', via: 'value', rank: 'name',
};
const sample = {
  query: '白波空港', destination: '白波空港', adults: '2', children: '1', trip: '往復',
  maxTransfers: '1', expressOp: 'uncheck', via: '乗換駅を指定しない', rank: '最速',
};
const cases = [
  sample,
  { ...sample, adults: '1', children: '0', trip: '片道', maxTransfers: '2',
    expressOp: 'check', via: '乗換駅 · 杜ヶ丘', rank: '最安' },
  { ...sample, query: 'なぎはま', destination: '凪浜', adults: '1', children: '2',
    trip: '片道', maxTransfers: '3', expressOp: 'check' },
];
const schema = {
  type: 'OBJECT',
  required: ['done', 'steps'],
  properties: {
    done: { type: 'BOOLEAN' },
    steps: { type: 'ARRAY', maxItems: 10, items: {
      type: 'OBJECT',
      required: ['op', 'role', 'name'],
      properties: {
        op: { type: 'STRING', enum: ['click', 'fill', 'select', 'check', 'uncheck'] },
        role: { type: 'STRING', enum: ['button', 'searchbox', 'combobox', 'checkbox'] },
        name: { type: 'STRING' },
        value: { type: 'STRING' },
        exact: { type: 'BOOLEAN' },
        bind: { type: 'STRING', enum: Object.keys(bindings) },
      },
    } },
  },
};
const system = `You are KIBO Learn. Explore the Japanese rail ticket kiosk using its accessibility tree.
Learn how to put tickets in the cart for the requested journey. Stop when the cart shows the tickets. Never buy,
pay, insert a card, open a payment or review screen, or change locale. Use only names seen on the kiosk.
Each response requests actions executed in order. Use exact accessible names unless a button name has dynamic details.
Use "fill" for station search, "select" with visible option text for native combo boxes and "check"/"uncheck" for a checkbox.
After selecting the matching station, explicitly set all requested fields, even when a setting already matches.
Label the requested variable action with "bind": query for search, destination for the station button, adults, children,
trip, maxTransfers and via for their options, expressOp for the checkbox, rank for the result button. For rank use the short
rank prefix from the requested value, not the full button name with dynamic minutes/yen. The model sees a fresh screen
after each batch. Click compare, select the result, then add tickets. Return done=true with no steps when the cart is populated.`;

const usage = { turns: 0, inputTokens: 0, outputTokens: 0 };
const observations = [];

function validateStep(step) {
  const editable = { click: 'button', fill: 'searchbox', select: 'combobox', check: 'checkbox', uncheck: 'checkbox' };
  assert(step.name && editable[step.op] === step.role, 'Action does not match the control role');
  if (step.bind) assert(Object.hasOwn(bindings, step.bind), 'Unknown recipe parameter');
}

async function inspectQuote(page, step, c) {
  const results = page.getByRole('region', { name: c.destination, exact: true });
  await results.waitFor({ timeout: 5000 });
  const context = await results.innerText();
  assert(context.includes(`${c.trip} · 大人 ${c.adults} · こども ${c.children}`), 'Quote has different passengers or direction');
  const choice = results.getByRole('button', { name: step.name, exact: step.exact ?? false });
  const text = await choice.innerText({ timeout: 3000 });
  const fare = text.match(/([\d,]+)円/)?.[1];
  const transfers = text.match(/乗換\s*(\d+)回/)?.[1];
  assert(fare && transfers !== undefined && Number(transfers) <= Number(c.maxTransfers), 'Missing fare or invalid transfer count');
  if (c.via.includes(' · ')) assert(text.includes(c.via.split(' · ')[1]), 'Route misses the requested transfer station');
  if (c.expressOp === 'uncheck') assert(!text.includes('特急'), 'Route includes a requested exclusion');
  return { fare, transfers: Number(transfers), option: text.replace(/\s+/g, ' ').trim() };
}

async function inspectCart(page, c, quote) {
  assert(quote, 'The recipe must choose a quoted route');
  const cart = page.getByRole('region', { name: '選択した乗車券', exact: true });
  await cart.getByRole('button', { name: '購入する', exact: true }).waitFor({ timeout: 5000 });
  const text = await cart.innerText();
  const summary = text.match(/(\d+)\s*枚選択\s*([\d,]+)円/);
  assert.equal(Number(summary?.[1]), Number(c.adults) + Number(c.children), 'Cart count differs');
  assert.equal(summary?.[2], quote.fare, 'Cart total differs from the quote');
  for (const [type, count] of [['大人', c.adults], ['こども', c.children]]) {
    const matching = cart.getByRole('listitem').filter({ hasText: new RegExp(`${c.destination}.*×\\s*${count}\\s*${type}${c.trip}`) });
    assert.equal(await matching.count(), Number(count) ? 1 : 0, `Cart line differs for ${type}`);
  }
  return { journey: c, ...quote, cartTotal: quote.fare };
}

async function learn() {
  const token = execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8' }).trim();
  const endpoint = `https://aiplatform.googleapis.com/v1/projects/${project}/locations/global/publishers/google/models/${model}:generateContent`;
  const { browser, page, alerts } = await openKiosk();
  const steps = [];
  let quoted;
  try {
    await page.getByRole('button', { name: /画面をタッチ/ }).waitFor({ timeout: 6000 });
    while (usage.turns < limits.turns && usage.inputTokens < limits.inputTokens) {
      const screen = (await snapshot(page, alerts)).split('\n').filter((line) => !line.includes('接続番号')).join('\n');
      const context = { goal: sample, actions: observations, screen };
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: JSON.stringify(context) }] }],
          generationConfig: { temperature: 0, maxOutputTokens: 2200, thinkingConfig: { thinkingLevel: 'LOW' },
            responseMimeType: 'application/json', responseSchema: schema },
        }),
      });
      const data = await response.json();
      assert(response.ok, `Vertex ${response.status}: ${data.error?.message ?? response.statusText}`);
      const { promptTokenCount = 0, candidatesTokenCount = 0, thoughtsTokenCount = 0 } = data.usageMetadata ?? {};
      usage.turns++;
      usage.inputTokens += promptTokenCount;
      usage.outputTokens += candidatesTokenCount + thoughtsTokenCount;
      const text = data.candidates?.[0]?.content?.parts?.find((part) => part.text && !part.thought)?.text;
      assert(text, `Gemini returned no actions (${data.candidates?.[0]?.finishReason ?? 'no candidate'})`);
      const responsePlan = JSON.parse(text);
      if (responsePlan.done) {
        const exploration = await inspectCart(page, sample, quoted);
        for (const [bind, key] of Object.entries(bindings)) {
          const picked = steps.filter((step) => step.bind === bind);
          assert.equal(picked.length, 1, `Missing or repeated binding ${bind}`);
          assert.equal(picked[0][key], sample[bind], `Incorrect value for ${bind}`);
        }
        const recipe = steps.map(({ bind, ...step }) => (
          bind ? { ...step, [bindings[bind]]: `{${bind}}` } : step
        ));
        return { recipe, exploration };
      }
      for (const step of responsePlan.steps) {
        try {
          validateStep(step);
          const quote = step.bind === 'rank' ? await inspectQuote(page, step, sample) : undefined;
          await act(page, step, { forbidden });
          if (quote) quoted = quote;
          steps.push(step);
          observations.push(step);
          console.log(JSON.stringify({ turn: usage.turns, ...step }));
        } catch (error) {
          observations.push({ ...step, error: error.message.split('\n')[0] });
          console.log(JSON.stringify(observations.at(-1)));
          break;
        }
        // The browser action dispatches before the server has returned the new screen. Give the learner
        // the updated view so it does not ask to repeat an already submitted search or add a second ticket.
        if (step.name === '経路と運賃を比較') {
          await page.getByRole('region', { name: sample.destination, exact: true }).waitFor({ timeout: 5000 });
        }
        if (step.name === 'この経路のきっぷを追加') {
          await inspectCart(page, sample, quoted);
          break;
        }
      }
    }
    throw new Error('Learning stopped at its turn or input limit');
  } finally {
    await browser.close();
  }
}

async function replay(recipe, c) {
  const { browser, page } = await openKiosk();
  let quote;
  try {
    await runSteps(page, recipe, c, { forbidden, inspect: async (_page, _loc, step) => {
      validateStep(step);
      if (step.name === c.rank) quote = await inspectQuote(page, step, c);
    } });
    return await inspectCart(page, c, quote);
  } finally {
    await browser.close();
  }
}

const [output, saved] = process.argv.slice(2);
assert(process.env.KIOSK_URL && output, 'Set KIOSK_URL and pass an output JSON path [saved recipe JSON]');
try {
  const learned = saved ? JSON.parse(await readFile(saved, 'utf8')) : await learn();
  const runs = [];
  for (const c of cases) {
    const result = await replay(learned.recipe, c);
    runs.push(result);
    console.log(JSON.stringify(result));
  }
  await writeFile(output, JSON.stringify({
    ...learned, model: saved ? learned.model : model, usage: saved ? learned.usage : usage, observations: saved ? learned.observations : observations, runs,
  }, null, 2) + '\n');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  console.log(JSON.stringify({ usage }));
}
