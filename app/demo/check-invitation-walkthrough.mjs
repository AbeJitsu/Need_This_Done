import { strict as assert } from 'node:assert';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const port = 4175;
const origin = 'http://127.0.0.1:' + port;
const reference = '00000000-0000-4000-8000-000000000001';
const token = randomBytes(32).toString('base64url');
const link = '/visit/claim?rehearsal=operational#' + reference + '.' + token;
const ownerAction = '/api/visit-requests/owner/access-invitation/' + reference + '/simulate';
let mailboxReady = false;
let claims = 0;
const errors = [];
const outside = [];

const server = await createServer({
  configFile: 'demo/vite.config.mjs', server: { port, strictPort: true },
  define: { 'process.env': JSON.stringify({ NODE_ENV: 'development' }) },
  plugins: [{
    name: 'invitation-walkthrough-fixtures',
    configureServer(vite) {
      vite.middlewares.use((req, _res, next) => {
        if (req.url?.split('?')[0] === '/visit/claim') req.url = '/invitation-walkthrough.html';
        next();
      });
    },
    // Test the app's controls with a plain anchor in place of Next navigation.
    resolveId(id) { if (id === 'next/link') return '\0walkthrough-anchor'; },
    load(id) {
      if (id === '\0walkthrough-anchor') return "import {createElement} from 'react'; export default function Link({prefetch, ...props}) { return createElement('a', props); }";
    },
  }],
});
await server.listen();
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CALMER_DEMO_CHROMIUM || undefined,
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(7000);
  page.on("pageerror", error => console.error(error.stack));
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) {
      outside.push(url.origin);
      return route.abort();
    }
    if (url.pathname === ownerAction) {
      assert.equal(request.method(), 'POST');
      assert.equal(mailboxReady, false);
      mailboxReady = true;
      return route.fulfill({ json: { outcome: 'simulated', delivery: 'simulated_only' } });
    }
    if (url.pathname === '/fixture-mailbox') {
      assert.equal(mailboxReady, true);
      return route.fulfill({ contentType: 'text/html', body: '<main><h1>Fictional inbox</h1><a href="' + link + '">Link your visit</a></main>' });
    }
    if (url.pathname === '/api/visit-claims') {
      assert.equal(request.method(), 'POST');
      assert.deepEqual(request.postDataJSON(), { reference, token, rehearsal: 'operational' });
      claims++;
      return route.fulfill(claims === 1 ? { status: 401, json: {} } : { json: { linked: true } });
    }
    return route.continue();
  });
  await page.goto(origin + '/invitation-walkthrough.html');
  await page.getByLabel('Email to rehearse').selectOption('invitation');
  await page.getByLabel('Sample request reference').fill(reference);
  await page.getByRole('button', { name: 'Simulate invitation email' }).click();
  await page.getByRole('status').filter({ hasText: 'Sample invitation recorded. No real email was sent.' }).waitFor();
  assert.equal(new URL(page.url()).hash, '');
  await page.goto(origin + '/fixture-mailbox');
  await page.getByRole('link', { name: 'Link your visit' }).click();
  const claim = page.getByRole('button', { name: 'Link my visit' });
  await claim.waitFor();
  assert.equal(page.url(), origin + '/visit/claim');
  await claim.click();
  await page.getByRole('link', { name: 'Sign in in a new tab' }).waitFor();
  await page.getByRole('status').filter({ hasText: 'Sign in in a new tab, then come back here' }).waitFor();
  await claim.click();
  await page.getByRole('link', { name: 'See my appointments' }).waitFor();
  assert.equal(await page.getByRole('status').textContent(), 'Your visit is linked.');
  assert.equal(claims, 2);
  assert.deepEqual(errors, []);
  assert.deepEqual(outside, []);
  console.log('Passed: owner control → in-memory fictional inbox → sign-in prompt → linked visit. No external requests.');
} finally {
  await browser?.close();
  await server.close();
}
