import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { requestOnlyStagingConfigIssues } from './verify-calmer-request-only-staging.mjs';

const staging = 's'.repeat(20);
const prod = 'p'.repeat(20);
const settings = {
  VERCEL_ENV: 'preview',
  VERCEL_URL: 'calmer-pilot-preview.vercel.app',
  NEXT_PUBLIC_SITE_URL: 'https://calmer-pilot-preview.vercel.app',
  CALMER_STAGING_SUPABASE_REF: staging,
  CALMER_PRODUCTION_SUPABASE_REF: prod,
  NEXT_PUBLIC_SUPABASE_URL: 'https://' + staging + '.supabase.co',
  SKIP_EMAILS: 'true',
  TRANSACTIONAL_RESEND_PROVIDER: 'disabled',
  PROSPECTING_RESEND_PROVIDER: 'disabled',
  STRIPE_INVOICE_PROVIDER: 'disabled',
  CALENDAR_PROVIDER: 'disabled',
};

test('accepts a pinned staging project on a preview without configuration for providers', () => {
  assert.deepEqual(requestOnlyStagingConfigIssues(settings), []);
});

test('rejects production, a local database, or a mismatch with the separately pinned staging project', () => {
  for (const overrides of [
    { VERCEL_ENV: 'production' },
    { CALMER_STAGING_SUPABASE_REF: prod, NEXT_PUBLIC_SUPABASE_URL: 'https://' + prod + '.supabase.co' },
    { NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321' },
    { NEXT_PUBLIC_SUPABASE_URL: 'https://' + staging + '.supabase.co.example.invalid' },
    { CALMER_PRODUCTION_SUPABASE_REF: '' },
  ]) assert.ok(requestOnlyStagingConfigIssues({ ...settings, ...overrides }).length);
});

test('rejects unpinned public origins and any enabled provider or local-only booking path', () => {
  for (const [key, value] of Object.entries({
    VERCEL_URL: 'needthisdone.com',
    NEXT_PUBLIC_SITE_URL: 'https://needthisdone.com',
    SKIP_EMAILS: 'false',
    TRANSACTIONAL_RESEND_PROVIDER: 'live',
    PROSPECTING_RESEND_PROVIDER: 'live',
    STRIPE_INVOICE_PROVIDER: 'live',
    CALENDAR_PROVIDER: 'live',
    VISIT_REQUEST_TEST_MODE: 'true',
    VISIT_REQUEST_ONLY_REHEARSAL: 'true',
    VISIT_BILLING_CONSENT_TEST_MODE: 'true',
    VISIT_METERED_CONSENT_TEST_MODE: 'true',
  })) assert.ok(requestOnlyStagingConfigIssues({ ...settings, [key]: value }).includes(key));
});

test('fails without printing supplied project values or secret strings', () => {
  const secret = 'not-a-real-secret-do-not-print';
  const script = fileURLToPath(new URL('./verify-calmer-request-only-staging.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { ...settings, STRIPE_SECRET_KEY: secret } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /STRIPE_SECRET_KEY/);
  assert.ok(!result.stderr.includes(secret));
  assert.ok(!result.stderr.includes(staging));
});
