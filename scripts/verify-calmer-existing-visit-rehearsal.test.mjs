import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { APPROVED_CLOUD_SUPABASE_URL } from '../app/lib/request-only-staging-profile.mjs';
import { existingVisitRehearsalConfigIssues } from '../app/lib/existing-visit-rehearsal-profile.mjs';
import { existingVisitRehearsalEmail, existingVisitRehearsalMode, permitsExistingVisitRehearsalAction }
  from '../app/lib/existing-visit-rehearsal-guard.mjs';

import { readExistingVisitRehearsalReceipt } from '../app/lib/existing-visit-rehearsal-read.mjs';

const env = {
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feature/calmer-home-services-2026-12-04',
  VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40), VERCEL_URL: 'calmer-commit.vercel.app',
  VERCEL_BRANCH_URL: 'calmer-git-branch.vercel.app', VERCEL_PROJECT_PRODUCTION_URL: 'calmer.vercel.app',
  NEXT_PUBLIC_SITE_URL: 'https://calmer-commit.vercel.app', NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
  CALMER_EXISTING_REHEARSAL_GIT_SHA: 'a'.repeat(40),
  CALMER_EXISTING_REHEARSAL_PREVIEW_HOST: 'calmer-commit.vercel.app',
  CALMER_EXISTING_REHEARSAL_OWNER_ID: '00000000-0000-4000-8000-000000000001',
  CALMER_EXISTING_REHEARSAL_VISIT_ID: '00000000-0000-4000-8000-000000000002',
  CALMER_EXISTING_REHEARSAL_CUSTOMER_ID: '00000000-0000-4000-8000-000000000003',
  TRANSACTIONAL_RESEND_PROVIDER: 'disabled', PROSPECTING_RESEND_PROVIDER: 'disabled',
  STRIPE_INVOICE_PROVIDER: 'disabled', CALENDAR_PROVIDER: 'disabled',
  SKIP_EMAILS: 'true', SKIP_CACHE: 'true',
};

test('accepts only an exact preview with fixed IDs on the existing project', () => {
  assert.deepEqual(existingVisitRehearsalConfigIssues(env), []);
  for (const override of [
    { VERCEL_ENV: 'production' },
    { VERCEL_GIT_COMMIT_REF: 'production' },
    { VERCEL_GIT_COMMIT_SHA: 'b'.repeat(40) },
    { VERCEL_BRANCH_URL: env.VERCEL_URL },
    { VERCEL_PROJECT_PRODUCTION_URL: env.VERCEL_URL },
    { NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321' },
    { CALMER_EXISTING_REHEARSAL_VISIT_ID: env.CALMER_EXISTING_REHEARSAL_OWNER_ID },
  ]) assert.notEqual(existingVisitRehearsalConfigIssues({ ...env, ...override }).length, 0);
});

test('rejects alternate write lanes and provider settings', () => {
  for (const key of ['CALMER_REQUEST_ONLY_STAGING', 'VISIT_REQUEST_TEST_MODE',
    'VISIT_METERED_CONSENT_TEST_MODE', 'VISIT_STRIPE_SANDBOX_MODE',
    'VISIT_STRIPE_SANDBOX_SETTLEMENT_MODE', 'TRANSACTIONAL_RESEND_PROVIDER', 'STRIPE_SECRET_KEY']) {
    assert.ok(existingVisitRehearsalConfigIssues({ ...env, [key]: 'active' }).includes(key), key);
  }
});

test('reports setting names only, without secret values or record IDs', () => {
  const script = fileURLToPath(new URL('./verify-calmer-existing-visit-rehearsal.mjs', import.meta.url));
  const secret = 'fictional-secret-do-not-print';
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { ...env, STRIPE_SECRET_KEY: secret } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /STRIPE_SECRET_KEY/);
  assert.ok(!result.stderr.includes(secret));
  assert.ok(!result.stderr.includes(env.CALMER_EXISTING_REHEARSAL_VISIT_ID));
});

const fixture = {
  id: env.CALMER_EXISTING_REHEARSAL_VISIT_ID, service: 'visit-request',
  email: existingVisitRehearsalEmail, user_id: env.CALMER_EXISTING_REHEARSAL_CUSTOMER_ID,
  intake_context: { requestMode: existingVisitRehearsalMode }, state: 'received', revision: 0,
};
const owner = { userId: env.CALMER_EXISTING_REHEARSAL_OWNER_ID, isAdmin: true };
const customer = { userId: env.CALMER_EXISTING_REHEARSAL_CUSTOMER_ID, isAdmin: false };
const post = new Request(env.NEXT_PUBLIC_SITE_URL + '/rehearsal', {
  method: 'POST', headers: { origin: env.NEXT_PUBLIC_SITE_URL },
});
const baseline = { request: post, operation: 'propose', visitId: fixture.id, row: fixture, session: owner };

test('allows only the pinned administrator and fictional linked customer for their own steps', () => {
  assert.ok(permitsExistingVisitRehearsalAction(env, baseline));
  assert.ok(permitsExistingVisitRehearsalAction(env, { ...baseline, session: customer, operation: 'decide' }));
  const read = new Request(env.NEXT_PUBLIC_SITE_URL + '/rehearsal');
  assert.ok(permitsExistingVisitRehearsalAction(env, { ...baseline, request: read, operation: 'owner_read' }));
  for (const attempt of [
    { session: null }, { session: customer }, { session: { ...owner, isAdmin: false } },
    { session: { ...owner, userId: customer.userId } },
    { operation: 'simulated_tip' }, { operation: 'real_payment' }, { operation: 'constructor' },
    { session: { ...customer, isAdmin: true }, operation: 'decide' }, { request: read },
  ]) assert.equal(permitsExistingVisitRehearsalAction(env, { ...baseline, ...attempt }), false);
});

test('denies other records, look-alike bookings, and external request origins', () => {
  assert.equal(permitsExistingVisitRehearsalAction(env, { ...baseline, visitId: owner.userId }), false);
  for (const patch of [{ id: owner.userId }, { email: 'different@example.invalid' },
    { user_id: owner.userId }, { intake_context: { requestMode: 'request_only_rehearsal' } },
    { service: 'different-service' }]) {
    assert.equal(permitsExistingVisitRehearsalAction(env, { ...baseline, row: { ...fixture, ...patch } }), false);
  }
  for (const request of [
    new Request(env.NEXT_PUBLIC_SITE_URL + '/rehearsal', { method: 'POST' }),
    new Request('https://other.example.invalid', { method: 'POST', headers: { origin: env.NEXT_PUBLIC_SITE_URL } }),
    new Request(env.NEXT_PUBLIC_SITE_URL + '/rehearsal', { method: 'POST',
      headers: { origin: env.NEXT_PUBLIC_SITE_URL, 'sec-fetch-site': 'cross-site' } }),
  ]) assert.equal(permitsExistingVisitRehearsalAction(env, { ...baseline, request }), false);
  assert.equal(permitsExistingVisitRehearsalAction({ ...env, VERCEL_ENV: 'production' }, baseline), false);
});

test('receipt requires an explicit preview switch and rejects arbitrary identifiers before reading', async () => {
  const enabled = { ...env, CALMER_EXISTING_REHEARSAL_READ_ENABLED: 'true' };
  const read = new Request(env.NEXT_PUBLIC_SITE_URL + '/rehearsal');
  const untouched = {
    getSession() { assert.fail('must not authenticate'); },
    loadFixture() { assert.fail('must not read any record'); },
  };
  assert.equal((await readExistingVisitRehearsalReceipt(env, read, untouched)).status, 404);
  assert.equal((await readExistingVisitRehearsalReceipt(enabled, new Request(read.url + '?id=other'), untouched)).status, 404);
  let reads = 0;
  const deps = {
    getSession: async () => ({ userId: 'some-other-user', isAdmin: true }),
    loadFixture: async () => { reads++; return fixture; },
  };
  assert.equal((await readExistingVisitRehearsalReceipt(enabled, read, deps)).status, 404);
  assert.equal(reads, 0);
});

test('receipt reads only the fixed visit and returns no private row fields', async () => {
  const enabled = { ...env, CALMER_EXISTING_REHEARSAL_READ_ENABLED: 'true' };
  const request = new Request(env.NEXT_PUBLIC_SITE_URL + '/rehearsal');
  const deps = {
    getSession: async (ownerId, customerId) => {
      assert.equal(ownerId, owner.userId);
      assert.equal(customerId, customer.userId);
      return customer;
    },
    loadFixture: async (visitId, customerId) => {
      assert.equal(visitId, fixture.id);
      assert.equal(customerId, customer.userId);
      return { ...fixture, note: 'do not return', address: 'do not return' };
    },
  };
  assert.deepEqual(await readExistingVisitRehearsalReceipt(enabled, request, deps), {
    status: 200, body: { reference: fixture.id, state: 'received', revision: 0, testMode: true },
  });
  assert.equal((await readExistingVisitRehearsalReceipt(enabled, request, {
    ...deps, loadFixture: async () => ({ ...fixture, user_id: owner.userId }),
  })).status, 404);
  assert.deepEqual(await readExistingVisitRehearsalReceipt(enabled, request, {
    ...deps, loadFixture: async () => ({ ...fixture, state: 'under_review', revision: 1 }),
  }), { status: 200, body: { reference: fixture.id, state: 'under_review', revision: 1, testMode: true } });
  assert.equal((await readExistingVisitRehearsalReceipt(enabled, request, {
    ...deps, loadFixture: async () => ({ ...fixture, revision: 'corrupt' }),
  })).status, 503);
  assert.deepEqual(await readExistingVisitRehearsalReceipt(enabled, request, {
    ...deps, loadFixture: async () => { throw new Error('never return details'); },
  }), { status: 503, body: { error: 'Rehearsal could not be verified.' } });
});

test('only the authorized under-review receipt projects a pending travel quote', async () => {
  const enabled = { ...env, CALMER_EXISTING_REHEARSAL_READ_ENABLED: 'true' };
  const request = new Request(env.NEXT_PUBLIC_SITE_URL + '/rehearsal');
  const quote = { id: fixture.id, start: '2027-01-04T15:00:00Z', travelMinutes: 15,
    workMinutes: 30, travelCents: 1500, workCents: 3000 };
  let projections = 0;
  const deps = {
    getSession: async () => customer,
    loadFixture: async () => ({ ...fixture, state: 'under_review', revision: 2, suggestion: { raw: true } }),
    projectQuote: (value) => {
      assert.deepEqual(value, { raw: true });
      projections++;
      return { ...quote, driveMinutes: 45, address: 'not allowed' };
    },
  };
  assert.equal((await readExistingVisitRehearsalReceipt(enabled, request, {
    ...deps, getSession: async () => ({ ...customer, isAdmin: true }),
  })).status, 404);
  assert.equal((await readExistingVisitRehearsalReceipt(enabled, request, {
    ...deps, loadFixture: async () => fixture,
  })).body.quote, undefined);
  assert.equal(projections, 0);
  assert.deepEqual(await readExistingVisitRehearsalReceipt(enabled, request, deps), {
    status: 200, body: { reference: fixture.id, state: 'under_review', revision: 2, testMode: true, quote },
  });
  assert.equal(projections, 1);
  assert.equal((await readExistingVisitRehearsalReceipt(enabled, request, {
    ...deps, projectQuote: () => null,
  })).body.quote, undefined);
});

test('owner receipt shows only the known fictional job after verifying both saved values', async () => {
  const enabled = { ...env, CALMER_EXISTING_REHEARSAL_READ_ENABLED: 'true' };
  const request = new Request(env.NEXT_PUBLIC_SITE_URL + '/rehearsal');
  const sample = { goal: 'Organize one fictional shelf', estimatedMinutes: 30 };
  const read = (session, fields) => readExistingVisitRehearsalReceipt(enabled, request, {
    getSession: async () => session,
    loadFixture: async () => ({ ...fixture, ...fields }),
  });
  assert.deepEqual((await read(owner, sample)).body.requestSummary, sample);
  assert.equal((await read(customer, sample)).body.requestSummary, undefined);
  assert.equal((await read(owner, { ...sample, goal: 'Never return this unexpected text' })).body.requestSummary, undefined);
  assert.equal((await read(owner, { ...sample, estimatedMinutes: 200 })).body.requestSummary, undefined);
});
