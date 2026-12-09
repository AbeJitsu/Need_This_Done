import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { strict as assert } from 'node:assert';

const output = resolve(process.env.CALMER_DEMO_FRAMES || '/tmp/calmer-demo-frames');
await mkdir(output, { recursive: true });
const server = await createServer({ configFile: 'demo/vite.config.mjs', server: { port: 4173, strictPort: true } });
await server.listen();
const browser = await chromium.launch({
  executablePath: process.env.CALMER_DEMO_CHROMIUM || undefined,
  headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const width = Number(process.env.CALMER_DEMO_WIDTH ?? 430);
const page = await browser.newPage({ viewport: { width, height: 932 }, deviceScaleFactor: 1 });
const errors = [];
const external = [];
const frames = [];
page.on('pageerror', error => errors.push(error.message));
await page.route('**/*', route => {
  if (route.request().url().startsWith('http://127.0.0.1:4173/')) return route.continue();
  external.push(route.request().url());
  return route.abort();
});
let frame = 0;
async function capture(seconds = 2.5) {
  const dimensions = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
    stage: document.querySelector('main h2')?.textContent,
  }));
  assert.ok(dimensions.content <= dimensions.width, `Horizontal overflow at ${width}px: ${dimensions.stage}`);
  const path = resolve(output, String(frame++).padStart(3, '0') + '.png');
  await page.screenshot({ path });
  frames.push([path, seconds]);
}
async function click(name, seconds = 2.5) {
  const target = page.getByRole('button', { name, exact: true });
  await target.scrollIntoViewIfNeeded();
  // Capture the actual visible control before the click and then the result.
  await capture(0.7);
  await target.click();
  await page.waitForTimeout(180);
  await capture(seconds);
}
try {
  await page.goto('http://127.0.0.1:4173/');
  await page.getByRole('heading', { name: 'Request a visit' }).waitFor();
  await capture(3);
  await click('Continue');
  await click('Review request');
  await click('Send sample request');
  await click('Open owner dashboard');
  await click('Review request');
  await click('Prepare sample quote');
  await page.getByLabel('Selected helper(s) agreed to the task and time.').check();
  await click('Save sample proposal');
  await page.getByLabel('I agree to this time and the travel and work limits.').check();
  await click('Accept sample quote');
  await click('Use sample card');
  await click('Continue to shared visit');
  await click('Open visit schedule');
  await click('Open owner timer');
  await click('On my way');
  await click('Advance sample 15 min');
  await click('Arrived');
  await click('With customer');
  await click('Advance sample 15 min');
  await click('Pause');
  await click('Advance sample 5 min');
  await click('Resume');
  await click('Advance sample 15 min');
  await click('Check out');
  await click('Customer status');
  await click('Review sample checkout');
  await page.getByText('$45', { exact: true }).waitFor();
  await click('Continue to feedback');
  await click('Happy');
  await click('Continue to optional tip');
  await click('10% · $3');
  await click('Confirm sample tip');
  await click('Book another visit');
  await page.getByLabel('Preferred date').fill('2026-12-22');
  await page.getByLabel('Preferred time', { exact: true }).selectOption('Morning');
  await click('Preview next request');
  await click('Back to next-visit choices');
  await click('Not for now', 4);
  await page.getByRole('heading', { name: 'You’re all set' }).waitFor();
  assert.deepEqual(errors, [], 'browser errors');
  assert.deepEqual(external, [], 'no external network');
  await writeFile(resolve(output, 'frames.txt'), frames.map(([file, duration]) => `file '${file}'\nduration ${duration}\n`).join('') + `file '${frames.at(-1)[0]}'\n`);
  console.log(`Verified complete fictional walkthrough: ${frames.length} captured frames; no external requests or runtime errors.`);
} finally {
  await browser.close();
  await server.close();
}
