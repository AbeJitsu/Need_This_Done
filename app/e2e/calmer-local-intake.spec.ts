import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

// Each case logs in with three real local accounts. Retries on the same
// app server would compete with the ordinary five-attempt login limit.
test.describe.configure({ retries: 0 });

const meteredWalkthrough = process.env.VISIT_METERED_CONSENT_TEST_MODE === 'true';
const requestOnlyWalkthrough = process.env.VISIT_REQUEST_ONLY_REHEARSAL === 'true';
// Identify the exact missing control instead of spending the whole visit timeout
// on a single element on the simulated phone.
if (meteredWalkthrough || requestOnlyWalkthrough) test.use({ actionTimeout: 9_000, navigationTimeout: 18_000 });


test(requestOnlyWalkthrough ? 'saves one mobile request for private owner follow-up without booking or sending'
  : meteredWalkthrough ? 'walks a fictional mobile booking through the metered visit and optional feedback'
  : 'persists a fictional mobile booking, links the verified account, and protects guest and owner access', async ({ page, browser, baseURL }) => {
  test.setTimeout(210_000);
  const browserUrl = new URL(baseURL ?? '');
  expect(browserUrl.hostname).toMatch(/^(?:127\.0\.0\.1|localhost)$/);
  expect(process.env.ENV_TARGET).toBe('local');
  expect(process.env.VISIT_REQUEST_TEST_MODE).toBe('true');
  expect(process.env.NEXT_PUBLIC_SUPABASE_URL).toBe('http://127.0.0.1:54321');
  expect(process.env.TRANSACTIONAL_RESEND_PROVIDER).toBe(requestOnlyWalkthrough ? 'disabled' : 'fake');
  expect(process.env.OFFLINE_ASSEMBLY_PROOF).toBe('true');
  expect(process.env.STRIPE_INVOICE_PROVIDER).toBe('disabled');
  expect(process.env.VISIT_BILLING_CONSENT_TEST_MODE).toBe('true');
  expect(process.env.SKIP_EMAILS).toBe('true');
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
  if (!anonKey) throw new Error('Missing disposable local database anonymous key.');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('Missing disposable local database service key.');
  const db = createClient('http://127.0.0.1:54321', key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const email = `calmer-browser-${randomUUID()}@example.invalid`;
  const goals = 'Organize a fictional closet and set up a printer';
  const address = '123 Fictional Example Lane';

  const localUrl = 'http://127.0.0.1:54321';
  const users: string[] = [];
  const contexts: Awaited<ReturnType<typeof browser.newContext>>[] = [];
  const password = 'local-calmer-' + randomUUID() + '-A1!';
  const ownerRoute = '/api/visit-requests/owner';

  async function createFixtureLogin(label: string, fixtureEmail = `calmer-${label}-${randomUUID()}@example.invalid`) {
    const { data, error } = await db.auth.admin.createUser({
      email: fixtureEmail, password, email_confirm: true,
    });
    expect(error).toBeNull();
    if (!data.user) throw new Error('Could not create a disposable test account.');
    const id = data.user.id;
    users.push(id);
    const context = await browser.newContext({ baseURL: browserUrl.origin });
    contexts.push(context);
    const session = await context.request.post('/api/auth/login', { data: { email: fixtureEmail, password } });
    expect(session.status()).toBe(200);
    const signedIn = await session.json();
    expect(signedIn.user?.id).toBe(id);
    if (!signedIn.session?.access_token) throw new Error('Disposable login did not issue an access token.');
    return { id, context, token: String(signedIn.session.access_token) };
  }

  async function expectNoDirectRecord(reference: string, token?: string) {
    const direct = createClient(localUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      ...(token ? { global: { headers: { Authorization: `Bearer ${token}` } } } : {}),
    });
    const result = await direct.from('projects').select('id').eq('id', reference);
    if (result.error) expect(result.error.code).toBe('42501');
    else expect(result.data).toEqual([]);
  }

  try {
    if (requestOnlyWalkthrough) {
      await page.goto('/booking');
      const form = page.getByRole('form', { name: 'Preview visit request' });
      await expect(form.getByLabel('Fictional service address (optional)')).toHaveCount(0);
      await form.getByLabel('Your goals or tasks').fill(goals);
      await form.getByRole('button', { name: '30 min work', exact: true }).click();
      await form.getByLabel('Service ZIP code').fill('34442');
      await form.getByLabel('Name', { exact: true }).fill('Fictional Browser Customer');
      await form.getByLabel('Email', { exact: true }).fill(email);
      await form.getByRole('button', { name: 'Review quote request' }).click();
      const [result] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname === '/api/visit-requests' && r.request().method() === 'POST', { timeout: 18_000 }),
        page.getByRole('button', { name: 'Save fictional test request' }).click(),
      ]);
      expect(result.status()).toBe(201);
      await expect(page.getByText('Test request received. You’re not booked yet.', { exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Open private test status link' })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Open link from simulated invitation' })).toHaveCount(0);
      const saved = await db.from('projects').select('id,email,user_id,visit_claim_digest,visit_scheduled_start,intake_context')
        .eq('email', email).eq('service', 'visit-request').abortSignal(AbortSignal.timeout(10_000)).single();
      expect(saved.error).toBeNull();
      expect(saved.data).toMatchObject({ email, user_id: null, visit_claim_digest: null, visit_scheduled_start: null,
        intake_context: { requestMode: 'request_only_rehearsal', estimatedLaborCents: 3000, workflow: { state: 'received' } },
      });
      expect(saved.data?.intake_context?.tracking).toBeUndefined();
      await expectNoDirectRecord(saved.data!.id);
      expect((await page.request.get(ownerRoute, { timeout: 8_000 })).status()).toBe(401);

      const customer = await createFixtureLogin('request-only-customer', email);
      expect((await customer.context.request.get(ownerRoute, { timeout: 8_000 })).status()).toBe(403);
      const operator = await createFixtureLogin('request-only-owner');
      expect((await db.from('user_roles').upsert({ user_id: operator.id, role: 'admin' }, { onConflict: 'user_id' })).error).toBeNull();
      const owner = await operator.context.newPage();
      await owner.setViewportSize({ width: 390, height: 844 });
      await owner.goto('/admin/operations#visit-' + saved.data!.id);
      const panel = owner.locator('#visit-' + saved.data!.id);
      await expect(panel.getByRole('heading', { name: 'Fictional Browser Customer' })).toBeVisible();
      await expect(panel.getByText('Request received, not booked. Manual follow-up: ' + email)).toBeVisible();
      await expect(panel.getByRole('button', { name: /^(?:Review|Offer visit \(test\)|Confirm visit \(test\)|On my way|Check out|Simulate saved card)$/ })).toHaveCount(0);
      await panel.getByText('Draft a manual reply', { exact: true }).click();
      await panel.getByLabel('Work to propose').fill('organizing a shelf');
      await panel.getByLabel('Proposed day and time (Eastern)').fill('Tuesday at 10 a.m.');
      const drive = panel.getByLabel('Estimated drive (minutes)');
      await drive.fill('15.5');
      await expect(drive).toHaveAttribute('aria-invalid', 'true');
      await expect(panel.getByLabel('Reply draft')).toHaveCount(0);
      await drive.fill('15');
      await expect(drive).toHaveAttribute('aria-invalid', 'false');
      await expect(panel.getByText('Leave 45 minutes after the previous visit', { exact: false })).toBeVisible();
      await expect(panel.getByLabel('Reply draft')).toHaveValue(/Estimated total: \$45 \(\$15 for 15 min driving \+ \$30 for 30 min on site\)/);
      await expect(panel.getByLabel('Reply draft')).toHaveValue(/Proposed travel cap: \$15\./);
      await expect(panel.getByLabel('Reply draft')).toHaveValue(/Nothing is booked or charged yet\./);
      const followUp = owner.getByLabel('Follow-up status');
      await followUp.selectOption({ label: 'Needs a reply' });
      await expect(panel).toBeVisible();
      await panel.getByRole('button', { name: 'Record manual follow-up (test)' }).click();
      await expect(panel).toHaveCount(0);
      await followUp.selectOption({ label: 'Follow-up recorded' });
      await expect(panel.getByText('Manual follow-up recorded (test). Still not booked.')).toBeVisible();
      await owner.reload({ waitUntil: 'domcontentloaded' });
      await expect(panel.getByText(goals, { exact: true })).toBeVisible();
      await expect(panel.getByText('Manual follow-up recorded (test). Still not booked.')).toBeVisible();
      const operations = await db.from('provider_operations').select('id')
        .like('idempotency_key', '%' + saved.data!.id + '%').abortSignal(AbortSignal.timeout(10_000));
      expect(operations.error).toBeNull();
      expect(operations.data).toEqual([]);
      return;
    }
    await page.goto('/booking');
    const form = page.getByRole('form', { name: 'Preview visit request' });
    await expect(page.getByText('Local database test only.')).toBeVisible();
    await form.getByLabel('Your goals or tasks').fill(goals);
    if (meteredWalkthrough) {
      await form.getByRole('button', { name: '30 min work', exact: true }).click();
      await form.getByLabel('Example drive time', { exact: true }).fill('15');
    } else await form.getByRole('button', { name: '2 hours', exact: true }).click();
    await form.getByLabel('Service ZIP code').fill('34442');
    await form.getByLabel('Fictional service address (optional)').fill(address);
    await form.getByLabel('Name', { exact: true }).fill('Fictional Browser Customer');
    await form.getByLabel('Email', { exact: true }).fill(email);
    await form.getByRole('button', { name: 'Review quote request' }).click();
    if (meteredWalkthrough) {
      const review = page.getByRole('region', { name: '5. Review your draft' });
      await expect(review.getByText('15 min · $15.00', { exact: true })).toBeVisible();
      await expect(review.getByText('30 min · $30.00', { exact: true })).toBeVisible();
      await expect(review.getByText('$45.00', { exact: true })).toBeVisible();
    } else await expect(page.getByText('2h 0m · $160.00', { exact: true })).toBeVisible();

    const saved = page.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/visit-requests' && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Save fictional test request' }).click();
    const response = await saved;
    expect(response.status()).toBe(201);
    const receipt = await response.json();
    const intakeLabor = meteredWalkthrough ? 3000 : 16000;
    expect(receipt).toMatchObject({ status: 'received', estimatedLaborCents: intakeLabor, testMode: true, notificationTest: 'simulated',
      ...(meteredWalkthrough ? { rateVersion: 'visit-travel-work-v2' } : {}),
    });
    const trackingPath = await page.getByRole('link', { name: 'Open private test status link' }).getAttribute('href');
    expect(trackingPath).toBe(receipt.trackingPath);
    expect(trackingPath).toMatch(/^\/visit#[a-f0-9-]+\.[A-Za-z0-9_-]+$/);
    expect(receipt.reference).toMatch(/^[0-9a-f-]{36}$/);
    await expect(page.getByText('Test request saved.', { exact: true })).toBeVisible();
    await expect(page.getByText(meteredWalkthrough
      ? 'On-site estimate saved: $30.00. Travel and the final quote are not confirmed.'
      : 'Server estimate: $160.00. Not confirmed.')).toBeVisible();

    const record = await db.from('projects').select('id,email,service,status,intake_context').eq('email', email).single();
    expect(record.error).toBeNull();
    expect(record.data).toMatchObject({
      id: receipt.reference, email, service: 'visit-request', status: 'submitted',
      intake_context: { kind: 'visit_request', serviceAddress: address, estimatedMinutes: meteredWalkthrough ? 30 : 120, estimatedLaborCents: intakeLabor, workflow: { state: 'received' } },
    });

    const claimPath = await page.getByRole('link', { name: 'Open link from simulated invitation' }).getAttribute('href');
    expect(claimPath).toBe(receipt.simulatedClaimPath);
    expect(claimPath).toMatch(/^\/visit\/claim#[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/);
    expect(claimPath!.split('.')[1]).not.toBe(trackingPath!.split('.')[1]);
    const operation = await db.from('provider_operations')
      .select('status,provider_reference,request_metadata').eq('idempotency_key', 'visit-test:' + receipt.reference + ':account_invite:customer').single();
    expect(operation.error).toBeNull();
    expect(operation.data).toMatchObject({ status: 'succeeded', provider_reference: expect.stringMatching(/^fake-resend-/) });
    expect(JSON.stringify(operation.data)).not.toContain(claimPath!.split('.')[1]);

    const visitAnchor = '#visit-' + receipt.reference;
    const ownerReviewPath = '/admin/operations' + visitAnchor;
    const customerReplyPath = '/my-visits' + visitAnchor;
    async function expectFakeNotice(suffix: string, subject: string) {
      const notice = await db.from('provider_operations').select('status,provider_reference,request_metadata')
        .eq('provider', 'resend_transactional')
        .eq('idempotency_key', 'visit-test:' + receipt.reference + ':' + suffix).single();
      expect(notice.error).toBeNull();
      expect(notice.data).toMatchObject({
        status: 'succeeded', provider_reference: expect.stringMatching(/^fake-resend-/),
        request_metadata: { subject: '[Test] ' + subject },
      });
      expect(JSON.stringify(notice.data)).not.toMatch(/#visit-|example\.invalid|<html/);
    }
    await expectFakeNotice('request_received:owner', 'A visit request needs review');

    async function attemptClaim(claimPage: typeof page, expectedStatus: number) {
      await claimPage.goto(claimPath!);
      await expect(claimPage.getByRole('heading', { name: 'Link your appointment' })).toBeVisible();
      await expect(claimPage).toHaveURL(/\/visit\/claim$/);
      const [result] = await Promise.all([
        claimPage.waitForResponse(r => new URL(r.url()).pathname === '/api/visit-claims' && r.request().method() === 'POST'),
        claimPage.getByRole('button', { name: 'Link my visit' }).click(),
      ]);
      expect(result.status()).toBe(expectedStatus);
    }
    const anonymousClaim = await page.context().newPage();
    try {
      await attemptClaim(anonymousClaim, 401);
      await expect(anonymousClaim.getByRole('link', { name: 'Sign in in a new tab' })).toHaveAttribute('href', '/login?next=/my-visits');
      await expect(anonymousClaim.getByText(goals)).toHaveCount(0);
    } finally {
      await anonymousClaim.close();
    }

    const anonymousPortal = await page.context().newPage();
    try {
      await anonymousPortal.goto(customerReplyPath);
      expect(new URL(anonymousPortal.url()).pathname).toBe('/login');
    } finally {
      await anonymousPortal.close();
    }

    const linked = await createFixtureLogin('linked-customer', email);
    const unrelated = await createFixtureLogin('unrelated-customer');
    const operator = await createFixtureLogin('operator');
    const unrelatedPage = await unrelated.context.newPage();
    await attemptClaim(unrelatedPage, 404);
    await expect(unrelatedPage.getByRole('main').getByRole('status')).toContainText('This invitation isn’t available');
    const linkedPage = await linked.context.newPage();
    await linkedPage.setViewportSize({ width: 390, height: 844 });
    await attemptClaim(linkedPage, 200);
    await expect(linkedPage.getByRole('main').getByRole('status')).toHaveText('Your visit is linked.');
    await linkedPage.getByRole('link', { name: 'See my appointments' }).click();

    const bound = await db.from('projects').select('id,user_id,visit_claim_digest,visit_claim_expires_at').eq('id', receipt.reference).single();
    expect(bound.error).toBeNull();
    expect(bound.data).toEqual({ id: receipt.reference, user_id: linked.id, visit_claim_digest: null, visit_claim_expires_at: null });
    const replay = await linked.context.newPage();
    try { await attemptClaim(replay, 404); } finally { await replay.close(); }

    await expect(linkedPage.getByRole('heading', { name: goals })).toBeVisible();
    await expect(linkedPage.getByText(meteredWalkthrough ? 'Status: received.' : 'Status: received. Estimated labor: $160.00', { exact: true })).toBeVisible();
    await expect(linkedPage.getByText(email, { exact: true })).toHaveCount(0);
    expect((await linked.context.request.get(ownerRoute)).status()).toBe(403);
    expect((await linked.context.request.post('/api/visit-requests/feedback', {
      data: { reference: receipt.reference, rating: 'happy' },
      headers: { Origin: browserUrl.origin }, timeout: 8_000,
    })).status()).toBe(404);
    await expectNoDirectRecord(receipt.reference, linked.token);

    await unrelatedPage.goto(customerReplyPath);
    await expect(unrelatedPage.getByText('No visits have been linked to this account.')).toBeVisible();
    await expect(unrelatedPage.getByRole('heading', { name: goals })).toHaveCount(0);
    expect((await unrelated.context.request.get(ownerRoute)).status()).toBe(403);
    await expectNoDirectRecord(receipt.reference, unrelated.token);

    const grant = await db.from('user_roles').upsert({ user_id: operator.id, role: 'admin' }, { onConflict: 'user_id' });
    expect(grant.error).toBeNull();
    const ownerList = await operator.context.request.get(ownerRoute);
    expect(ownerList.status()).toBe(200);
    expect((await ownerList.json()).visits).toEqual(expect.arrayContaining([
      expect.objectContaining({ reference: receipt.reference, goals, estimatedLaborCents: meteredWalkthrough ? null : intakeLabor }),
    ]));
    const operatorPage = await operator.context.newPage();
    await operatorPage.setViewportSize({ width: 390, height: 844 });
    await operatorPage.emulateMedia({ reducedMotion: 'reduce' });
    await operatorPage.goto(ownerReviewPath);
    await expect(operatorPage.getByRole('heading', { name: 'Visit operations (local test)' })).toBeVisible();
    const nav = operatorPage.getByRole('complementary', { name: 'Admin navigation' });
    const openMenu = operatorPage.getByRole('button', { name: 'Open admin menu' });
    const closeMenu = operatorPage.getByRole('button', { name: 'Close admin menu' });
    await expect(openMenu).toHaveAttribute('aria-expanded', 'false');
    await expect(nav).toBeHidden();
    await openMenu.click();
    await expect(nav.getByRole('link', { name: 'Operations', exact: true })).toBeVisible();
    await expect(closeMenu).toHaveAttribute('aria-expanded', 'true');
    await nav.getByRole('link', { name: 'Operations', exact: true }).press('Escape');
    await expect(nav).toBeHidden();
    await expect(openMenu).toBeFocused();

    await operatorPage.setViewportSize({ width: 1280, height: 800 });
    await expect(nav).toBeVisible();
    await expect(openMenu).toBeHidden();
    await operatorPage.setViewportSize({ width: 390, height: 844 });
    await expect(nav).toBeHidden();
    const panel = operatorPage.getByRole('article').filter({ has: operatorPage.getByRole('heading', { name: 'Fictional Browser Customer', exact: true }) });
    await expect(panel.getByText(goals, { exact: true })).toBeVisible();
    await expect(panel).toHaveAttribute('id', visitAnchor.slice(1));
    await expect(operatorPage).toHaveURL(new URL(ownerReviewPath, browserUrl).href);
    expect((await db.from('projects').select('intake_context').eq('id', receipt.reference).single()).data?.intake_context?.workflow)
      .toMatchObject({ state: 'received', revision: 0 });

    await expect(panel.getByText(address, { exact: false })).toBeVisible();

    // Navigate to private tracking after the sign-in and owner routes have
    // loaded. The local Next dev server can reload open tabs on cold route
    // compilation, and a full reload intentionally discards the capability.
    const [tracking] = await Promise.all([
      page.waitForResponse(response =>
        new URL(response.url()).pathname === '/api/visit-status' && response.request().method() === 'POST', { timeout: 25_000 }),
      page.goto(trackingPath!, { waitUntil: 'domcontentloaded' }),
    ]);
    expect(tracking.status()).toBe(200);
    expect(await tracking.json()).toEqual({ status: 'received', testMode: true });
    await expect(page.getByRole('main').getByRole('status')).toHaveText('Request received');
    await expect(page).toHaveURL(/\/visit$/);
    await expect(page.getByText(goals, { exact: true })).toHaveCount(0);
    await expect(page.getByText(email, { exact: true })).toHaveCount(0);
    await expect(page.getByText(address, { exact: false })).toHaveCount(0);
    await expectNoDirectRecord(receipt.reference);
    expect((await page.request.get(ownerRoute)).status()).toBe(401);

    const scheduledDate = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const consentRoute = '/api/visit-billing/consent';
    const origin = browserUrl.origin;
    if (meteredWalkthrough) {
      async function pressOwner(label: string, action: string, meterStep?: string) {
        const button = panel.getByRole('button', { name: label, exact: true });
        await expect(button).toBeEnabled({ timeout: 10_000 });
        await button.scrollIntoViewIfNeeded({ timeout: 8_000 });
        const [result] = await Promise.all([
          operatorPage.waitForResponse(r => new URL(r.url()).pathname === ownerRoute
            && r.request().method() === 'POST', { timeout: 18_000 }),
          button.click({ timeout: 12_000 }),
        ]);
        expect(result.request().postDataJSON()).toMatchObject({ reference: receipt.reference, action, ...(meterStep ? { meterStep } : {}) });
        expect(result.status()).toBe(200);
        // As in the legacy fixture, don't retain or read an operator browser
        // response body. Check the state the UI and database actually receive.
      }

      await test.step('Review the request and open the metered quote form', async () => {
        await pressOwner('Review', 'review');
        const result = await operator.context.request.get(ownerRoute, { timeout: 8_000 });
        expect(result.status()).toBe(200);
        expect((await result.json()).visits).toEqual(expect.arrayContaining([
          expect.objectContaining({ reference: receipt.reference, canQuoteMetered: true, workflow: expect.objectContaining({ state: 'under_review' }) }),
        ]));
        await expect(panel.getByText('Metered quote (test)', { exact: true })).toBeVisible();
      }, { timeout: 45_000 });

      await test.step('Propose a priced time, let the customer book it, then set separate terms', async () => {
        await panel.getByText('Suggest a different time', { exact: true }).click();
        const slot = panel.getByRole('group', { name: 'Suggest a time (Eastern)' });
        await slot.getByLabel('Visit date', { exact: true }).fill(scheduledDate);
        await slot.getByLabel('Start time (Eastern)', { exact: true }).fill('10:00');
        await slot.getByLabel('Estimated drive to customer (minutes)').fill('15');
        await pressOwner('Save suggestion (test)', 'suggest_time_test');
        await expectFakeNotice('time_suggested-2:customer', 'We suggested a different visit time');
        await linkedPage.reload({ waitUntil: 'domcontentloaded' });
        await expect(linkedPage.getByText('$15 (15 min)', { exact: true })).toBeVisible();
        await linkedPage.getByRole('button', { name: 'Book this time', exact: true }).click();
        await expect(linkedPage.getByText('Booked (test). No payment was collected.')).toBeVisible();
        await operatorPage.reload({ waitUntil: 'domcontentloaded' });
        await expect(panel.getByText(/Confirmed window \(test\)/)).toBeVisible();
        await expect(panel.getByRole('button', { name: 'On my way', exact: true })).toHaveCount(0);
        const terms = panel.getByRole('group', { name: 'Separate test payment terms' });
        await terms.getByLabel('Travel limit (minutes)').fill('20');
        await terms.getByLabel('On-site limit (minutes)').fill('35');
        await pressOwner('Save test terms', 'offer_booked_terms_test');
        const premature = await db.from('provider_operations').select('id')
          .eq('idempotency_key', 'visit-test:' + receipt.reference + ':metered_confirmed-4:customer').maybeSingle();
        expect(premature.error).toBeNull();
        expect(premature.data).toBeNull();
        await page.getByRole('button', { name: 'Check status again' }).click();
        await expect(page.getByRole('main').getByRole('status')).toHaveText('Quote ready. Waiting for approval.');
        await expect(panel.getByText('Saved metered quote: $45 estimated · $55 maximum.')).toBeVisible();
        await expect(panel.getByRole('button', { name: 'On my way', exact: true })).toHaveCount(0);
      }, { timeout: 65_000 });

      await test.step('Accept the itemized quote from the customer phone screen', async () => {
        await linkedPage.goto(customerReplyPath, { waitUntil: 'domcontentloaded' });
        // Opening the anchor alone can leave the old screen mounted.
        await linkedPage.reload({ waitUntil: 'domcontentloaded' });
        const terms = linkedPage.getByRole('form', { name: 'Test payment consent' });
        await expect(terms).toBeVisible();
        await expect(terms.getByText('15 min · $15', { exact: true })).toBeVisible();
        await expect(terms.getByText('30 min · $30', { exact: true })).toBeVisible();
        await expect(terms.getByText('$55 (20 travel min + 35 on-site min)', { exact: true })).toBeVisible();
        const agree = terms.getByRole('checkbox');
        await expect(agree).toHaveAccessibleName('I agree to these test payment terms.');
        await agree.check();
        const [accepted] = await Promise.all([
          linkedPage.waitForResponse(r => new URL(r.url()).pathname === consentRoute && r.request().method() === 'POST', { timeout: 18_000 }),
          terms.getByRole('button', { name: 'Save test payment consent', exact: true }).click(),
        ]);
        expect(accepted.status()).toBe(200);
        await expect(linkedPage.getByText('Test payment consent saved. No card or payment was collected.')).toBeVisible();
        await operatorPage.reload({ waitUntil: 'domcontentloaded' });
        await expect(panel.getByText('Ready to leave', { exact: true })).toBeVisible();
        await expectFakeNotice('metered_confirmed-4:customer', 'Your visit is confirmed');
      }, { timeout: 45_000 });

      await test.step('Drive, arrive, meet, pause, resume and check out using the owner controls', async () => {
        await pressOwner('On my way', 'meter_step_test', 'depart');
        await expect(panel.getByText('On the way', { exact: true })).toBeVisible();
        await expectFakeNotice('metered_departed:customer', 'We’re on the way');
        await pressOwner('Arrived', 'meter_step_test', 'arrive');
        await expect(panel.getByText('Waiting for the customer', { exact: true })).toBeVisible();
        await expect(panel.getByText(/^Contact window: /)).toBeVisible();
        await expectFakeNotice('metered_arrived:customer', 'We’ve arrived');
        await pressOwner('With customer', 'meter_step_test', 'with_customer');
        await expect(panel.getByText(/^Contact window: /)).toHaveCount(0);
        await pressOwner('Pause', 'meter_step_test', 'pause');
        await expect(panel.getByText('With customer · Paused', { exact: true })).toBeVisible();
        await pressOwner('Resume', 'meter_step_test', 'resume');
        await pressOwner('Check out', 'meter_step_test', 'checkout');
        await expect(panel.getByText('Checked out', { exact: true })).toBeVisible();
        const [guest] = await Promise.all([
          page.waitForResponse(r => new URL(r.url()).pathname === '/api/visit-status' && r.request().method() === 'POST'),
          page.getByRole('button', { name: 'Check status again' }).click(),
        ]);
        expect(guest.status()).toBe(200);
        await expect(page.getByRole('main').getByRole('status')).toHaveText('Visit time ended');
        await expect(page.getByText('Test checkout summary', { exact: true })).toHaveCount(0);

      }, { timeout: 45_000 });

      await test.step('Reload the itemization, protect it, and save one private rating', async () => {
        const saved = await db.from('projects').select('intake_context').eq('id', receipt.reference).single();
        expect(saved.error).toBeNull();
        const context = saved.data?.intake_context;
        expect(context?.meteredVisitClock?.events?.map((event: { action: string }) => event.action))
          .toEqual(['depart', 'arrive', 'with_customer', 'pause', 'resume', 'checkout']);
        expect(context?.testReceipt).toBeUndefined();
        const preview = context?.meteredCheckoutPreview;
        expect(preview).toMatchObject({ kind: 'fictional_metered_checkout' });
        expect(preview.totalCents).toBe(preview.travelCents + preview.onSiteCents);
        const amount = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
        await linkedPage.reload({ waitUntil: 'domcontentloaded' });
        const checkout = linkedPage.getByRole('region', { name: 'Test checkout summary', exact: true });
        await expect(checkout.getByText('No money was charged. The scheduling buffer and pauses are not included.')).toBeVisible();
        await expect(checkout.getByText(amount(preview.totalCents), { exact: true })).toBeVisible();
        await checkout.getByText('Optional tip preview (test only)', { exact: true }).click();
        const suggestedTipCents = Math.round(preview.onSiteCents * 5 / 100);
        await expect(checkout.getByRole('radio', { name: suggestedTipCents > 0 ? '5% (' + amount(suggestedTipCents) + ')' : 'No tip', exact: true })).toBeChecked();
        for (const percent of [5, 10, 20]) {
          await expect(checkout.getByRole('radio', { name: percent + '% (' + amount(Math.round(preview.onSiteCents * percent / 100)) + ')', exact: true })).toBeVisible();
        }
        await checkout.getByRole('radio', { name: /^10% / }).check();
        await expect(checkout.getByRole('button', { name: 'Meh', exact: true })).toBeVisible();
        await expect(checkout.getByRole('button', { name: 'Unhappy', exact: true })).toBeVisible();
        const [rated] = await Promise.all([
          linkedPage.waitForResponse(r => new URL(r.url()).pathname === '/api/visit-requests/feedback' && r.request().method() === 'POST'),
          checkout.getByRole('button', { name: 'Happy', exact: true }).click(),
        ]);
        expect(rated.status()).toBe(201);
        await linkedPage.reload({ waitUntil: 'domcontentloaded' });
        await expect(checkout.getByText('Thanks for your feedback: Happy.')).toBeVisible();
        await operatorPage.reload({ waitUntil: 'domcontentloaded' });
        await expect(panel.getByText('Test visit feedback: Happy.')).toBeVisible();
        const ownerCheckout = panel.getByRole('region', { name: 'Test checkout summary' });
        await expect(ownerCheckout.getByText('No money was charged. The scheduling buffer and pauses are not included.')).toBeVisible();
        await expect(ownerCheckout.getByText(amount(preview.totalCents), { exact: true })).toBeVisible();
        await expect(ownerCheckout.getByText('Optional tip preview (test only)', { exact: true })).toHaveCount(0);
        await unrelatedPage.goto(customerReplyPath);
        await expect(unrelatedPage.getByRole('heading', { name: 'Test checkout summary', exact: true })).toHaveCount(0);
        const charge = await db.from('provider_operations').select('id').eq('provider', 'stripe')
          .like('idempotency_key', '%' + receipt.reference + '%');
        expect(charge.error).toBeNull();
        expect(charge.data).toEqual([]);
      }, { timeout: 45_000 });
      await test.step('Close a no-answer visit from the owner phone and show only its private summary', async () => {
        const original = await db.from('projects').select('intake_context').eq('id', receipt.reference).single();
        expect(original.error).toBeNull();
        const agreed = original.data?.intake_context?.meteredBillingConsentHistory?.[0];
        expect(agreed).toMatchObject({ userId: linked.id, approvalRevision: 4 });
        const startsAt = new Date(Date.parse(agreed.startsAt) + 7 * 86400_000).toISOString();
        const endsAt = new Date(Date.parse(agreed.endsAt) + 7 * 86400_000).toISOString();
        const reference = randomUUID();
        const agreementId = randomUUID();
        const now = Date.now();
        const arrivedAtMs = now - 25 * 60_000;
        const capEndsAtMs = arrivedAtMs + 20 * 60_000;
        const offer = { ...original.data?.intake_context.meteredBillingOffer, startsAt, endsAt };
        // Only seed elapsed fictional time so the test needn't sleep for 20 minutes.
        // The browser and server must still save and display the terminal action.
        expect((await db.from('projects').insert({
          id: reference, name: 'Fictional No-answer Customer', email, user_id: linked.id, service: 'visit-request',
          status: 'submitted', message: agreed.scope, visit_scheduled_start: startsAt, visit_scheduled_end: endsAt,
          intake_context: { kind: 'visit_request', goals: agreed.scope, serviceZip: '34442', estimatedMinutes: 30,
            workflow: { state: 'accepted', revision: 7, events: [] }, billingApprovalRevision: 4, meteredBillingOffer: offer,
            meteredBillingConsentHistory: [{ ...agreed, startsAt, endsAt, agreementId }],
            meteredVisitClock: { agreementId, events: [
              { action: 'depart', atMs: arrivedAtMs - 15 * 60_000, actorId: operator.id },
              { action: 'arrive', atMs: arrivedAtMs, actorId: operator.id },
            ] },
          },
        })).error).toBeNull();

        await operatorPage.goto('/admin/operations#visit-' + reference, { waitUntil: 'domcontentloaded' });
        await operatorPage.reload({ waitUntil: 'domcontentloaded' });
        const ownerFixture = operatorPage.locator('#visit-' + reference);
        await expect(ownerFixture.getByText('Contact window ended.')).toBeVisible();
        await ownerFixture.getByRole('button', { name: 'No answer', exact: true }).click();
        const ownerSummary = ownerFixture.getByRole('region', { name: 'No-answer summary (test)' });
        await expect(ownerSummary.getByText('Waiting at the door')).toBeVisible();
        await expect(ownerSummary.getByText('$35.00', { exact: true })).toBeVisible();
        const saved = await db.from('projects').select('intake_context').eq('id', reference).single();
        expect(saved.error).toBeNull();
        expect(saved.data?.intake_context.meteredCheckoutPreview).toMatchObject({ outcome: 'no_answer',
          endedAtMs: capEndsAtMs, travelMinutes: 15, onSiteMinutes: 20, totalCents: 3500 });
        const newPath = '/my-visits#visit-' + reference;
        await linkedPage.goto(newPath, { waitUntil: 'domcontentloaded' });
        await linkedPage.reload({ waitUntil: 'domcontentloaded' });
        const customerFixture = linkedPage.locator('#visit-' + reference);
        const customerSummary = customerFixture.getByRole('region', { name: 'No-answer summary (test)' });
        await expect(customerSummary.getByText('15 min · $15.00', { exact: true })).toBeVisible();
        await expect(customerSummary.getByText('20 min · $20.00', { exact: true })).toBeVisible();
        await expect(customerFixture.getByText('Optional tip preview (test only)', { exact: true })).toHaveCount(0);
        await unrelatedPage.goto(newPath, { waitUntil: 'domcontentloaded' });
        await unrelatedPage.reload({ waitUntil: 'domcontentloaded' });
        await expect(unrelatedPage.locator('#visit-' + reference)).toHaveCount(0);
        const charges = await db.from('provider_operations').select('id').eq('provider', 'stripe')
          .like('idempotency_key', '%' + reference + '%');
        expect(charges.error).toBeNull();
        expect(charges.data).toEqual([]);
      }, { timeout: 65_000 });
      return;
    }

    let firstApprovalRevision: number | undefined;
    async function readFakeSetupOperations() {
      const result = await db.from('provider_operations')
        .select('operation_type,status,provider_reference,request_metadata,response_metadata')
        .eq('provider', 'stripe').eq('operation_type', 'visit_card_setup_test').like('idempotency_key', 'visit-billing:test:' + receipt.reference + ':%')
        .abortSignal(AbortSignal.timeout(10_000));
      expect(result.error).toBeNull();
      return result.data;
    }

    const consentBody = (revision: number) => ({
      reference: receipt.reference, approvalRevision: revision, termsVersion: 'visit-labor-v1', accepted: true,
    });
    async function readStoredWorkflow() {
      const savedVisit = await db.from('projects').select('intake_context')
        .eq('id', receipt.reference).abortSignal(AbortSignal.timeout(10_000)).single();
      expect(savedVisit.error).toBeNull();
      return savedVisit.data?.intake_context;
    }
    async function approveTestTerms(revision: number) {
      await test.step('Block card readiness until consent and reject other accounts', async () => {
        const paymentNotReady = await operator.context.request.post(ownerRoute, {
          timeout: 12_000, headers: { Origin: origin }, data: { reference: receipt.reference, revision, action: 'card_ready_test' },
        });
        expect(paymentNotReady.status()).toBe(409);
        expect(await paymentNotReady.json()).toMatchObject({ error: 'The customer must accept the current test payment terms first.' });
        const missingAccount = await page.request.post(consentRoute, { timeout: 12_000, headers: { Origin: origin }, data: consentBody(revision) });
        expect(missingAccount.status()).toBe(401);
        const wrongAccount = await unrelated.context.request.post(consentRoute, { timeout: 12_000, headers: { Origin: origin }, data: consentBody(revision) });
        expect(wrongAccount.status()).toBe(404);
        const operatorCannotConsent = await operator.context.request.post(consentRoute, { timeout: 12_000, headers: { Origin: origin }, data: consentBody(revision) });
        expect(operatorCannotConsent.status()).toBe(404);
        if (firstApprovalRevision !== undefined) {
          const stale = await linked.context.request.post(consentRoute, { timeout: 12_000, headers: { Origin: origin }, data: consentBody(firstApprovalRevision) });
          expect(stale.status()).toBe(409);
        }
        expect(await readFakeSetupOperations()).toEqual([]);
      });
      await test.step('Record current consent in My Appointments and refresh owner view', async () => {
        await linkedPage.reload({ waitUntil: 'domcontentloaded', timeout: 15_000 });
        const form = linkedPage.getByRole('form', { name: 'Test payment consent' });
        const saveButton = form.getByRole('button', { name: 'Save test payment consent' });
        await expect(form.getByText(/up to \$160\.00 total/)).toBeVisible();
        await expect(saveButton).toBeDisabled();
        await form.getByRole('checkbox', { name: 'I agree to these test payment terms.' }).check({ timeout: 10_000 });
        const [consented] = await Promise.all([
          linkedPage.waitForResponse(r => new URL(r.url()).pathname === consentRoute && r.request().method() === 'POST', { timeout: 18_000 }),
          saveButton.click({ timeout: 12_000 }),
        ]);
        expect(consented.status()).toBe(200);
        expect(consented.request().postDataJSON()).toEqual(consentBody(revision));
        await expect(linkedPage.getByText('Test payment consent saved. No card or payment was collected.')).toBeVisible();
        await expect(linkedPage.getByRole('heading', { name: 'Stripe card setup (sandbox only)' })).toHaveCount(0);
        // The real sandbox path cannot run under the offline walkthrough,
        // even for the correctly linked fictional customer after consent.
        expect((await linkedPage.request.post('/api/visit-billing/sandbox-setup?action=start', {
          headers: { origin }, timeout: 10_000,
        })).status()).toBe(404);
        const repeat = await linked.context.request.post(consentRoute, { timeout: 12_000, headers: { Origin: origin }, data: consentBody(revision) });
        expect(repeat.status()).toBe(200);
        expect(await repeat.json()).toEqual({ recorded: true });
        const stored = await readStoredWorkflow();
        expect(stored?.workflow).toMatchObject({ state: 'accepted', revision: revision + 1 });
        const approvals = firstApprovalRevision === undefined ? [revision] : [firstApprovalRevision, revision];
        expect(stored?.billingConsentHistory).toMatchObject(approvals.map(approvalRevision => ({
          userId: linked.id, approvalRevision, maximumLaborCents: 16000,
        })));
        if (firstApprovalRevision === undefined) firstApprovalRevision = revision;
        await operatorPage.reload({ waitUntil: 'domcontentloaded', timeout: 15_000 });
        await expect(panel).toBeVisible();
      });
    }
    const ownerSteps = [
      ['Review', 'review', 'under_review', 1],
      ['Confirm suggested time (test)', 'accept_test', 'accepted', 4],
      ['Save new time (test)', 'reschedule_test', 'accepted', 6],
      ['Simulate saved card', 'card_ready_test', 'card_ready', 8],
      ['Arrive (test)', 'arrive_test', 'in_progress', 9],
      ['Check out (test)', 'checkout_test', 'completed', 10],
    ] as const;
    for (const [label, action, state, revision] of ownerSteps) {
      await test.step('Use the owner screen: ' + label, async () => {
        if (action === 'reschedule_test') {
          await test.step('Enter and verify the agreed slot', async () => {
            await panel.getByText('Reschedule visit', { exact: true }).click({ timeout: 8_000 });
            const slot = panel.getByRole('group', { name: 'Choose the new time (Eastern)' });
            const date = slot.getByLabel('Visit date', { exact: true });
            const time = slot.getByLabel('Start time (Eastern)', { exact: true });
            const start = '11:00';
            await expect(date).toBeEditable({ timeout: 10_000 });
            await date.fill(scheduledDate, { timeout: 8_000 });
            await expect(date).toHaveValue(scheduledDate);
            await time.fill(start, { timeout: 8_000 });
            await expect(time).toHaveValue(start);
          }, { timeout: 40_000 });
        }
        await test.step('Submit and verify the persisted owner transition', async () => {
          const button = panel.getByRole('button', { name: label, exact: true });
          await expect(button).toBeVisible({ timeout: 10_000 });
          await expect(button).toBeEnabled({ timeout: 10_000 });
          await button.scrollIntoViewIfNeeded({ timeout: 8_000 });
          const [result] = await Promise.all([
            operatorPage.waitForResponse(response =>
              new URL(response.url()).pathname === ownerRoute && response.request().method() === 'POST', { timeout: 18_000 }),
            button.click({ timeout: 12_000 }),
          ]);
          expect(result.request().postDataJSON()).toMatchObject({ action, reference: receipt.reference });
          expect(result.status()).toBe(200);
          // The UI does not need the POST body on success. Check exactly what
          // Supabase persisted and the operator UI refreshed instead of retaining a browser response.
          expect((await readStoredWorkflow())?.workflow).toMatchObject({ state, revision });
          if (action === 'accept_test') await expect(panel.getByText(/Confirmed window \(test\)/)).toBeVisible();
          if (action === 'reschedule_test') await expect(panel.getByText(/Confirmed window .*11:00 AM/)).toBeVisible();
        }, { timeout: 45_000 });
        if (action === 'review') {
          await test.step('Suggest an unreserved alternate time and get the customer reply', async () => {
            await panel.getByText('Suggest a different time', { exact: true }).click({ timeout: 8_000 });
            const slot = panel.getByRole('group', { name: 'Suggest a time (Eastern)' });
            await slot.getByLabel('Visit date', { exact: true }).fill(scheduledDate, { timeout: 8_000 });
            await slot.getByLabel('Start time (Eastern)', { exact: true }).fill('10:00', { timeout: 8_000 });
            await slot.getByRole('button', { name: 'Save suggestion (test)' }).click({ timeout: 8_000 });
            await expect(panel.getByText(/Waiting for customer reply/)).toBeVisible();
            expect((await readStoredWorkflow())?.workflow).toMatchObject({ state: 'under_review', revision: 2 });
            const unreserved = await db.from('projects').select('visit_scheduled_start').eq('id', receipt.reference).single();
            expect(unreserved.error).toBeNull();
            expect(unreserved.data?.visit_scheduled_start).toBeNull();
            await expectFakeNotice('time_suggested-2:customer', 'We suggested a different visit time');
            const staleSuggestion = await operator.context.request.post(ownerRoute, {
              timeout: 8_000, headers: { Origin: origin },
              data: { action: 'suggest_time_test', reference: receipt.reference, revision: 1, date: scheduledDate, time: '10:00' },
            });
            expect(staleSuggestion.status()).toBe(409);
            const premature = await db.from('provider_operations').select('id').eq('idempotency_key',
              'visit-test:' + receipt.reference + ':accepted:customer').maybeSingle();
            expect(premature.error).toBeNull();
            expect(premature.data).toBeNull();
            // Open from an inbox into a fresh tab sharing the customer's
            // session. Adding only a fragment to the earlier portal tab is
            // same-document navigation and would keep its pre-suggestion data.
            const replyFromEmail = await linked.context.newPage();
            try {
              await replyFromEmail.setViewportSize({ width: 390, height: 844 });
              await replyFromEmail.goto(customerReplyPath, { waitUntil: 'domcontentloaded', timeout: 15_000 });
              await expect(replyFromEmail).toHaveURL(new URL(customerReplyPath, browserUrl).href);
              expect((await readStoredWorkflow())?.workflow).toMatchObject({ state: 'under_review', revision: 2 });
              const quotePanel = replyFromEmail.locator(visitAnchor);
              const reply = quotePanel.getByRole('button', { name: 'This time works', exact: true });
              await expect(reply).toBeVisible();
              await reply.click({ timeout: 8_000 });
              await expect(replyFromEmail.getByText('You said this time works. Wait for confirmation.')).toBeVisible();
            } finally {
              await replyFromEmail.close();
            }
            await operatorPage.reload({ waitUntil: 'domcontentloaded', timeout: 15_000 });
            await expect(panel.getByText(/Customer says this works/)).toBeVisible();
          }, { timeout: 65_000 });
        }
        if (action === 'accept_test' || action === 'reschedule_test') await approveTestTerms(revision);
        if (action === 'accept_test') {
          await expectFakeNotice('accepted:customer', 'Your visit is confirmed');
          await test.step('Request a different time from the linked customer account', async () => {
            await linkedPage.getByText('Need to change this visit?', { exact: true }).click({ timeout: 8_000 });
            await linkedPage.getByRole('button', { name: 'Request a new time (test)', exact: true }).click({ timeout: 8_000 });
            await expect(linkedPage.getByText(/Rescheduling requested \(test\)/)).toBeVisible();
            await operatorPage.reload({ waitUntil: 'domcontentloaded', timeout: 15_000 });
            await expect(panel.getByText('Customer requested a new time (test).')).toBeVisible();
            expect((await readStoredWorkflow())?.workflow).toMatchObject({ state: 'accepted', revision: revision + 1 });
          }, { timeout: 35_000 });
        }
        if (action === 'reschedule_test') {
          await expect(panel.getByText('Customer requested a new time (test).')).toHaveCount(0);
          await expect(linkedPage.getByText(/Rescheduling requested \(test\)/)).toHaveCount(0);
        }
        if (action === 'arrive_test') {
          await expect(panel.getByText('Simulated arrival: $100.00', { exact: true })).toBeVisible();
          await expect(panel.getByText(/^Elapsed:/)).toBeVisible();
          const repeated = await operator.context.request.post(ownerRoute, {
            timeout: 12_000, headers: { Origin: origin },
            data: { action, reference: receipt.reference, revision: revision - 1 },
          });
          expect(repeated.status()).toBe(409);
        }
        if (action === 'checkout_test') {
          await expect(panel.getByText('Simulated final balance: $0.00', { exact: true })).toBeVisible();
          const repeated = await operator.context.request.post(ownerRoute, {
            timeout: 12_000, headers: { Origin: origin },
            data: { action, reference: receipt.reference, revision: revision - 1 },
          });
          expect(repeated.status()).toBe(409);
        }
      });
    }
    await test.step('Find the completed appointment by status and date', async () => {
      const filters = operatorPage.getByRole('group', { name: 'Filter test visits', exact: true });
      await filters.getByRole('combobox', { name: 'Visit status', exact: true }).selectOption('received', { timeout: 8_000 });
      await expect(panel).toHaveCount(0);
      await filters.getByRole('button', { name: 'Clear filters', exact: true }).click({ timeout: 8_000 });
      await expect(panel).toBeVisible();
      const day = filters.getByLabel('Confirmed date (Eastern)', { exact: true });
      await day.fill(scheduledDate, { timeout: 8_000 });
      await expect(day).toHaveValue(scheduledDate);
      await expect(panel).toBeVisible();
      await panel.getByText('Visit history', { exact: true }).click({ timeout: 8_000 });
      await expect(panel.getByRole('listitem').filter({ hasText: /^completed/ })).toBeVisible();
    }, { timeout: 35_000 });

    const completed = await db.from('projects').select('intake_context,visit_scheduled_start,visit_scheduled_end').eq('id', receipt.reference).single();
    expect(completed.error).toBeNull();
    expect(completed.data?.intake_context?.workflow).toMatchObject({
      state: 'completed', revision: 10, simulatedArrivalCents: 10000, simulatedFinalCents: 0,
    });

    const history = completed.data?.intake_context?.billingConsentHistory;
    expect(history).toHaveLength(2);
    expect(history).toMatchObject([4, 6].map(approvalRevision => ({ userId: linked.id, scope: goals, approvalRevision, maximumLaborCents: 16000, termsVersion: 'visit-labor-v1' })));
    expect(history[0].agreementId).not.toBe(history[1].agreementId);
    expect(history[0].startsAt).not.toBe(history[1].startsAt);
    expect(completed.data?.intake_context).not.toHaveProperty('billingArrivalClaim');
    const fakeArrival = await db.from('provider_operations')
      .select('provider_reference,status,request_metadata,response_metadata,completed_at')
      .eq('provider', 'stripe').eq('operation_type', 'visit_arrival_charge_test')
      .eq('idempotency_key', 'visit-billing:test:' + receipt.reference + ':arrival').single();
    expect(fakeArrival.error).toBeNull();
    expect(fakeArrival.data).toMatchObject({
      status: 'succeeded', provider_reference: expect.stringMatching(/^pi_FakeArrival/),
      request_metadata: { visit_id: receipt.reference, agreement_id: history[1].agreementId, approval_revision: 6 },
      response_metadata: { simulated: true, mode: 'payment', amount_cents: 10000, currency: 'usd' },
    });
    expect(Date.parse(completed.data?.intake_context?.workflow?.startedAt))
      .toBeGreaterThanOrEqual(Date.parse(fakeArrival.data?.completed_at));
    expect(Date.parse(completed.data?.intake_context?.workflow?.endedAt))
      .toBeGreaterThanOrEqual(Date.parse(completed.data?.intake_context?.workflow?.startedAt));
    const finalCharge = await db.from('provider_operations').select('id')
      .eq('provider', 'stripe').eq('operation_type', 'visit_checkout_charge_test')
      .eq('idempotency_key', 'visit-billing:test:' + receipt.reference + ':checkout').maybeSingle();
    expect(finalCharge.error).toBeNull();
    expect(finalCharge.data).toBeNull();
    expect(completed.data?.intake_context?.testReceipt).toMatchObject({
      kind: 'simulated_visit_receipt', currency: 'usd', laborCents: 10000, arrivalCents: 10000, finalCents: 0,
      endedAt: completed.data?.intake_context?.workflow?.endedAt,
    });
    const receiptNotice = await db.from('provider_operations')
      .select('status,provider_reference,request_metadata')
      .eq('provider', 'resend_transactional')
      .eq('idempotency_key', 'visit-test:' + receipt.reference + ':receipt:customer').single();
    expect(receiptNotice.error).toBeNull();
    expect(receiptNotice.data).toMatchObject({
      status: 'succeeded', provider_reference: expect.stringMatching(/^fake-resend-/),
      request_metadata: { subject: '[Test] Your receipt is ready' },
    });
    expect(JSON.stringify(receiptNotice.data)).not.toMatch(/fake.*<html|#receipt-|example\.invalid/);



    expect(await readFakeSetupOperations()).toEqual([
      {
        operation_type: 'visit_card_setup_test', status: 'succeeded',
        provider_reference: expect.stringMatching(/^seti_Fake/),
        request_metadata: { visit_id: receipt.reference, agreement_id: history[1].agreementId, approval_revision: 6 },
        response_metadata: { simulated: true, mode: 'setup', amount_cents: 0, currency: 'usd' },
      },
    ]);
    expect(completed.data?.visit_scheduled_start?.slice(0, 10)).toBe(scheduledDate);
    expect(Date.parse(completed.data?.visit_scheduled_end ?? '') - Date.parse(completed.data?.visit_scheduled_start ?? '')).toBe(120 * 60_000);
    const receiptPath = '/my-visits#receipt-' + receipt.reference;
    const feedbackRoute = '/api/visit-requests/feedback';
    const feedback = { reference: receipt.reference, rating: 'happy' };
    const feedbackOptions = { data: feedback, headers: { Origin: origin }, timeout: 8_000 };
    expect((await page.request.post(feedbackRoute, feedbackOptions)).status()).toBe(401);
    expect((await unrelated.context.request.post(feedbackRoute, feedbackOptions)).status()).toBe(404);
    expect((await linked.context.request.post(feedbackRoute, {
      ...feedbackOptions, headers: { Origin: 'https://example.invalid' },
    })).status()).toBe(403);
    await linkedPage.goto(receiptPath);
    await linkedPage.reload();
    await expect(linkedPage.getByText(/Status: completed/)).toBeVisible();
    const privateReceipt = linkedPage.getByRole('region', { name: 'Test receipt' });
    await expect(privateReceipt).toHaveAttribute('id', 'receipt-' + receipt.reference);
    await expect(privateReceipt).toContainText('Simulation only. No real payment was made.');
    await expect(privateReceipt.getByText('$100.00', { exact: true })).toHaveCount(2);
    await expect(privateReceipt.getByText('$0.00', { exact: true })).toBeVisible();
    await test.step('Rate the completed visit without leaving a tip or changing the receipt', async () => {
      const ratings = privateReceipt.getByRole('group', { name: 'Rate your visit' });
      for (const label of ['Happy', 'Meh', 'Unhappy']) {
        await expect(ratings.getByRole('button', { name: label, exact: true })).toBeVisible();
      }
      await privateReceipt.getByText('Optional tip preview (test only)', { exact: true }).click({ timeout: 8_000 });
      await expect(privateReceipt.getByRole('radio', { name: '5% ($5.00)' })).toBeChecked();
      await expect(privateReceipt.getByRole('radio', { name: 'No tip' })).not.toBeChecked();
      await privateReceipt.getByRole('radio', { name: 'No tip' }).check();
      await expect(privateReceipt.getByRole('radio', { name: '10% ($10.00)' })).toBeVisible();
      await expect(privateReceipt.getByRole('radio', { name: '20% ($20.00)' })).toBeVisible();
      await ratings.getByRole('button', { name: 'Happy', exact: true }).click({ timeout: 8_000 });
      await expect(privateReceipt.getByRole('status')).toHaveText('Thanks for your feedback: Happy.');
      expect((await linked.context.request.post(feedbackRoute, feedbackOptions)).status()).toBe(200);
      expect((await linked.context.request.post(feedbackRoute, { ...feedbackOptions, data: { ...feedback, rating: 'okay' } })).status()).toBe(409);
      const saved = await db.from('projects').select('intake_context').eq('id', receipt.reference).single();
      expect(saved.error).toBeNull();
      expect(saved.data?.intake_context?.visitFeedback).toMatchObject({ rating: 'happy' });
      expect(saved.data?.intake_context?.testReceipt).toEqual(completed.data?.intake_context?.testReceipt);
      const ownerVisits = await operator.context.request.get(ownerRoute, { timeout: 8_000 });
      expect((await ownerVisits.json()).visits).toEqual(expect.arrayContaining([
        expect.objectContaining({ reference: receipt.reference, feedback: 'happy' }),
      ]));
    }, { timeout: 40_000 });
    await unrelatedPage.goto(receiptPath);
    await expect(unrelatedPage.getByRole('heading', { name: 'Test receipt', exact: true })).toHaveCount(0);
    const anonymousReceipt = await page.context().newPage();
    try {
      await anonymousReceipt.goto(receiptPath);
      expect(new URL(anonymousReceipt.url()).pathname).toBe('/login');
      await expect(anonymousReceipt.getByRole('heading', { name: 'Test receipt', exact: true })).toHaveCount(0);
    } finally {
      await anonymousReceipt.close();
    }
    await expect(linkedPage.getByText(/Confirmed start \(test\):.*11:00 AM/)).toBeVisible();
    // Open status help first, then the genuine email link in the same tab.
    // Only the fragment changes, so this must work without a React remount.
    const fromEmail = await page.context().newPage();
    try {
      await fromEmail.goto('/visit');
      await expect(fromEmail.getByRole('main').getByRole('status')).toContainText('private link from your email');
      const [opened] = await Promise.all([
        fromEmail.waitForResponse(response =>
          new URL(response.url()).pathname === '/api/visit-status' && response.request().method() === 'POST', { timeout: 15_000 }),
        fromEmail.goto(trackingPath!),
      ]);
      expect(await opened.json()).toEqual({ status: 'completed', testMode: true });
      await expect(fromEmail.getByRole('main').getByRole('status')).toHaveText('Completed (test)');
      const [updatedTracking] = await Promise.all([
        fromEmail.waitForResponse(response =>
          new URL(response.url()).pathname === '/api/visit-status' && response.request().method() === 'POST', { timeout: 15_000 }),
        fromEmail.getByRole('button', { name: 'Check status again' }).click(),
      ]);
      expect(updatedTracking.status()).toBe(200);
      expect(await updatedTracking.json()).toEqual({ status: 'completed', testMode: true });
      await expect(fromEmail.getByRole('main').getByRole('status')).toHaveText('Completed (test)');
      await expect(fromEmail).toHaveURL(/\/visit$/);
      for (const value of [goals, email, address, '11:00 AM', 'Test payment consent', 'Test receipt', '$100.00']) {
        await expect(fromEmail.getByText(value, { exact: false })).toHaveCount(0);
      }
    } finally {
      await fromEmail.close();
    }
    await test.step('Book a priced alternate time on the phone without an owner confirmation or a payment', async () => {
      const reference = randomUUID();
      const alternateDay = new Date(Date.parse(scheduledDate + 'T12:00:00Z') + 3 * 86400_000).toISOString().slice(0, 10);
      const startContext = { kind: 'visit_request', goals: 'Fictional priced appointment', serviceZip: '34442',
        estimatedMinutes: 60, estimatedLaborCents: 6000,
        workflow: { state: 'under_review', revision: 1, events: [] } };
      expect((await db.from('projects').insert({
        id: reference, name: 'Fictional Priced Customer', email, user_id: linked.id, service: 'visit-request',
        status: 'submitted', message: startContext.goals, intake_context: startContext,
      })).error).toBeNull();
      const proposalPath = '/my-visits#visit-' + reference;
      const postProposal = (time: string, revision: number) => operator.context.request.post(ownerRoute, {
        timeout: 10_000, headers: { Origin: origin }, data: {
          action: 'suggest_time_test', reference, revision, date: alternateDay, time, quotedTravelMinutes: 15,
        },
      });
      expect((await postProposal('10:00', 1)).status()).toBe(200);
      const customer = await linked.context.newPage();
      try {
        await customer.setViewportSize({ width: 390, height: 844 });
        await customer.goto(proposalPath, { waitUntil: 'domcontentloaded' });
        const quote = customer.locator('#visit-' + reference);
        await expect(quote.getByText('$15 (15 min)', { exact: true })).toBeVisible();
        const [declineReply] = await Promise.all([
          customer.waitForResponse(r => new URL(r.url()).pathname === '/api/visit-requests/change'
            && r.request().method() === 'POST', { timeout: 15_000 }),
          quote.getByRole('button', { name: 'Decline', exact: true }).click(),
        ]);
        expect(declineReply.status(), 'The linked customer decline must be accepted by the server').toBe(200);
        await expect(quote.getByText('You declined this time. Nothing was booked.')).toBeVisible();
        const declined = await db.from('projects').select('visit_scheduled_start').eq('id', reference).single();
        expect(declined.error).toBeNull();
        expect(declined.data?.visit_scheduled_start).toBeNull();

        expect((await postProposal('11:00', 3)).status()).toBe(200);
        await customer.reload({ waitUntil: 'domcontentloaded' });
        await expect(quote.getByText(/isn’t booked yet/)).toBeVisible();
        await quote.getByRole('button', { name: 'Book this time', exact: true }).click();
        await expect(quote.getByText('Booked (test). No payment was collected.')).toBeVisible();
        const saved = await db.from('projects').select('intake_context,visit_scheduled_start').eq('id', reference).single();
        expect(saved.error).toBeNull();
        expect(saved.data?.visit_scheduled_start).toBeTruthy();
        expect(saved.data?.intake_context.workflow).toMatchObject({ state: 'accepted', revision: 5 });
        expect(saved.data?.intake_context).not.toHaveProperty('billingApprovalRevision');
        expect(saved.data?.intake_context).not.toHaveProperty('meteredBillingOffer');
        await customer.reload({ waitUntil: 'domcontentloaded' });
        await expect(quote.getByText(/Confirmed start \(test\):.*11:00 AM/)).toBeVisible();
        await expect(quote.getByRole('button', { name: 'Book this time' })).toHaveCount(0);
        const ownerBilling = await operator.context.request.post(ownerRoute, {
          timeout: 10_000, headers: { Origin: origin }, data: { reference, revision: 5, action: 'card_ready_test' },
        });
        expect(ownerBilling.status()).toBe(409);
      } finally {
        await customer.close();
      }
    }, { timeout: 60_000 });
  } finally {
    const closed = Promise.allSettled(contexts.map(context => context.close()));
    const fixtures = await db.from('projects').select('id').eq('service', 'visit-request').eq('email', email);
    expect(fixtures.error).toBeNull();
    for (const fixture of fixtures.data ?? []) {
      const fakeSetup = await db.from('provider_operations').delete()
        .eq('provider', 'stripe').in('operation_type', ['visit_card_setup_test', 'visit_arrival_charge_test', 'visit_checkout_charge_test'])
        .like('idempotency_key', 'visit-billing:test:' + fixture.id + ':%');
      expect(fakeSetup.error).toBeNull();
      const ops = await db.from('provider_operations').select('id').like('idempotency_key', 'visit-test:' + fixture.id + ':%');
      expect(ops.error).toBeNull();
      const ids = (ops.data ?? []).map(row => row.id);
      if (ids.length) {
        expect((await db.from('resend_transactional_messages').delete().in('operation_id', ids)).error).toBeNull();
        expect((await db.from('provider_operations').delete().in('id', ids)).error).toBeNull();
      }
    }
    const cleanup = await db.from('projects').delete().eq('service', 'visit-request').eq('email', email);
    expect(cleanup.error).toBeNull();
    if (users.length) {
      expect((await db.from('user_roles').delete().in('user_id', users)).error).toBeNull();
      for (const id of users) expect((await db.auth.admin.deleteUser(id)).error).toBeNull();
    }
    await closed;
  }
});
