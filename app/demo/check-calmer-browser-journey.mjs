import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build, preview } from 'vite';

// Fictional Vite walkthrough only. No Next deployment, user data, DB,
// email, payment, or network providers participate in this browser lane.
let width = 390;
const configFile = fileURLToPath(new URL('./vite.config.mjs', import.meta.url));
let checkpoint = '00 Start offline browser';
let server;
let browser;
let page;
let origin;
let outDir;
const pageErrors = [];
const blockedOrigins = [];

const button = (name) => page.getByRole('button', { name, exact: true });
const click = (name) => button(name).click();
const heading = (name) => page.getByRole('heading', { name, exact: true }).waitFor({ state: 'visible' });
const text = (value) => page.getByText(value, { exact: true }).waitFor({ state: 'visible' });

async function step(name, run) {
  checkpoint = name;
  await run();
  assert.deepEqual(blockedOrigins, [], 'no external requests');
  assert.deepEqual(pageErrors, [], 'no browser runtime errors');
  assert.ok(await page.evaluate(() =>
    document.documentElement.scrollWidth <= document.documentElement.clientWidth),
  `no horizontal overflow at ${width}px`);
  console.log('PASS ' + name);
}

async function requestToCheckout() {
  await step('01 Customer submits fictional request', async () => {
    await heading('Request a visit');
    await click('Continue');
    await click('Review request');
    await click('Send sample request');
    await button('Open owner dashboard').waitFor({ state: 'visible' });
  });
  await step('02 Owner sends quote and customer accepts', async () => {
    await click('Open owner dashboard');
    await click('Review request');
    await click('Prepare sample quote');
    await page.getByLabel('Selected helper(s) agreed to the task and time.').check();
    await click('Save sample proposal');
    await page.getByLabel('I agree to this time and the travel and work limits.').check();
    await click('Accept sample quote');
    await click('Use sample card');
    await click('Continue to shared visit');
    await button('Open visit schedule').waitFor({ state: 'visible' });
  });
  await step('03 Owner records travel, work, and break', async () => {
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
  });
  await step('04 Customer sees itemized no-charge checkout', async () => {
    await click('Check out');
    await click('Customer status');
    await click('Review sample checkout');
    await heading('Your visit is complete');
    await text('Travel · 15 min');
    await text('On-site time · 30 min');
    await text('$45');
    await text('No payment was taken.');
  });
}

try {
  outDir = await mkdtemp(resolve(tmpdir(), 'calmer-browser-'));
  await build({ configFile, build: { outDir, emptyOutDir: false }, logLevel: 'warn' });
  server = await preview({ configFile, build: { outDir }, preview: { host: '127.0.0.1', port: 0 }, logLevel: 'warn' });
  const address = server.httpServer?.address();
  assert.ok(address && typeof address === 'object' && address.address === '127.0.0.1');
  origin = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({
    executablePath: process.env.CALMER_DEMO_CHROMIUM || undefined,
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const context = await browser.newContext({
    viewport: { width, height: 844 }, deviceScaleFactor: 1, serviceWorkers: 'block',
  });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && (route.request().method() === 'GET' || route.request().method() === 'HEAD')) {
      return route.continue();
    }
    blockedOrigins.push(url.origin);
    return route.abort();
  });
  // The standalone test fixture does not exchange messages over WebSockets.
  await context.routeWebSocket('**/*', socket => {
    blockedOrigins.push(new URL(socket.url()).origin);
    socket.close();
  });
  page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(origin + '/', { waitUntil: 'load', timeout: 20000 });
  await requestToCheckout();
  await step('05 Customer records feedback and confirms sample tip', async () => {
    await click('Continue to feedback');
    await click('Happy');
    await click('Continue to optional tip');
    assert.equal(await page.getByRole('button', { name: '7% · $2.1', exact: true }).getAttribute('aria-pressed'), 'true');
    await click('15% · $4.5');
    await click('Confirm sample tip');
    await text('Thank you for choosing a $4.5 sample tip. Nothing was charged.');
  });
  await step('06 Customer previews a new request, then declines', async () => {
    await click('Book another visit');
    await page.getByLabel('Preferred date').fill('2026-12-22');
    await page.locator('#demo-next-time').selectOption('Morning');
    await click('Preview next request');
    await heading('Next visit request preview');
    await text('December 22, 2026 · Morning');
    await click('Back to next-visit choices');
    await click('Not for now');
    await heading('You’re all set');
    await text('No new visit was requested. Thanks for walking through the preview.');
    await click('Restart walkthrough');
  });
  // Reuse the fixture on a narrow screen for the complete no-tip path.
  width = 320;
  await page.setViewportSize({ width, height: 700 });
  await requestToCheckout();
  await step('07 Skipping the tip still offers a return choice', async () => {
    await click('Continue to feedback');
    await click('Skip feedback');
    await click('No tip');
    await text('Thanks for trying the preview.');
    const notNow = button('Not for now');
    await notNow.focus();
    await notNow.press('Enter');
    await heading('You’re all set');
  });
  await step('08 Desktop wrap-up remains readable', async () => {
    width = 1280;
    await page.setViewportSize({ width, height: 900 });
    await heading('You’re all set');
    await text('No new visit was requested. Thanks for walking through the preview.');
  });
  console.log('Passed: fictional customer/owner journey at 390px and 320px, keyboard exit, and desktop wrap-up.');
} catch (error) {
  console.error('CALMER first failed checkpoint: ' + checkpoint);
  console.error(error);
  process.exitCode = 1;
  if (page && process.env.CALMER_ARTIFACT_DIR) {
    try {
      const directory = resolve(process.env.CALMER_ARTIFACT_DIR);
      await mkdir(directory, { recursive: true });
      await page.screenshot({ path: resolve(directory, 'failed-checkpoint.png'), timeout: 3000 });
    } catch (captureError) {
      console.error('Could not capture failure screenshot:', captureError.message);
    }
  }
} finally {
  await browser?.close();
  await server?.close();
  if (outDir) await rm(outDir, { recursive: true, force: true });
}
