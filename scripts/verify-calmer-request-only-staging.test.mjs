import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { APPROVED_CLOUD_SUPABASE_URL, matchesRequestOnlyStagingPost, requestOnlyStagingConfigIssues }
  from '../app/lib/request-only-staging-profile.mjs';

const staging = 's'.repeat(20);
const prod = 'p'.repeat(20);
const branch = 'feature/calmer-fixture';
const sha = 'a'.repeat(40);
const settings = {
  VERCEL_ENV: 'preview',
  VERCEL_URL: 'calmer-pilot-preview-commit.vercel.app',
  VERCEL_BRANCH_URL: 'calmer-git-fixture-preview.vercel.app',
  NEXT_PUBLIC_SITE_URL: 'https://calmer-git-fixture-preview.vercel.app',
  CALMER_STAGING_GIT_REF: branch, VERCEL_GIT_COMMIT_REF: branch,
  CALMER_STAGING_GIT_SHA: sha, VERCEL_GIT_COMMIT_SHA: sha,
  CALMER_STAGING_SUPABASE_REF: staging,
  CALMER_PRODUCTION_SUPABASE_REF: prod,
  NEXT_PUBLIC_SUPABASE_URL: 'https://' + staging + '.supabase.co',
  SKIP_EMAILS: 'true',
  SKIP_CACHE: 'true',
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
    VERCEL_BRANCH_URL: 'needthisdone.com',
    VERCEL_PROJECT_PRODUCTION_URL: settings.VERCEL_BRANCH_URL,
    VERCEL_GIT_COMMIT_REF: 'feature/different',
    CALMER_STAGING_GIT_REF: 'production',
    VERCEL_GIT_COMMIT_SHA: 'b'.repeat(40),
    CALMER_STAGING_GIT_SHA: 'short',
    SKIP_CACHE: 'false', REDIS_URL: 'rediss://fixture.example.invalid',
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
  })) {
    const issue = key === 'VERCEL_PROJECT_PRODUCTION_URL' ? 'VERCEL_BRANCH_URL' : key;
    assert.ok(requestOnlyStagingConfigIssues({ ...settings, [key]: value }).includes(issue), key);
  }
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

test('rejects the existing cloud project even if settings label it staging', () => {
  const ref = new URL(APPROVED_CLOUD_SUPABASE_URL).hostname.split('.')[0];
  const wrong = { ...settings, CALMER_STAGING_SUPABASE_REF: ref, NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL };
  assert.ok(requestOnlyStagingConfigIssues(wrong).includes('NEXT_PUBLIC_SUPABASE_URL'));
});

test('the candidate POST envelope requires explicit staging, the verified configuration, and exact origin', () => {
  const config = { ...settings, ENV_TARGET: 'staging', CALMER_REQUEST_ONLY_STAGING: 'true',
    CALMER_STAGING_OWNER_ID: '00000000-0000-4000-8000-000000000001',
    CALMER_STAGING_REQUEST_ID: '00000000-0000-4000-8000-000000000002' };
  const expected = config.NEXT_PUBLIC_SITE_URL;
  const post = new Request(expected + '/canary', { method: 'POST', headers: { origin: expected } });
  assert.equal(matchesRequestOnlyStagingPost(config, post), true);
  for (const overrides of [
    { ENV_TARGET: 'cloud' }, { VERCEL_ENV: 'production' },
    { CALMER_REQUEST_ONLY_STAGING: undefined }, { CALMER_REQUEST_ONLY_STAGING: 'false' },
    { STRIPE_INVOICE_PROVIDER: 'live' },
    { CALMER_STAGING_REQUEST_ID: undefined }, { CALMER_STAGING_OWNER_ID: 'not-a-uuid' },
  ]) assert.equal(matchesRequestOnlyStagingPost({ ...config, ...overrides }, post), false);

  for (const request of [
    new Request(post.url, { headers: { origin: expected } }),
    new Request(post.url, { method: 'POST' }),
    new Request(post.url, { method: 'POST', headers: { origin: 'null' } }),
    new Request(post.url, { method: 'POST', headers: { origin: 'https://needthisdone.com', 'x-forwarded-host': new URL(expected).host } }),
    new Request('https://needthisdone.com/canary', { method: 'POST', headers: { origin: expected } }),
  ]) assert.equal(matchesRequestOnlyStagingPost(config, request), false);
});

test('pins the stable branch host but rejects the same branch on a newer build', () => {
  assert.deepEqual(requestOnlyStagingConfigIssues({ ...settings, VERCEL_URL: 'new-deployment-preview.vercel.app' }), []);
  assert.ok(requestOnlyStagingConfigIssues({ ...settings, VERCEL_GIT_COMMIT_SHA: 'b'.repeat(40) }).includes('VERCEL_GIT_COMMIT_SHA'));
  assert.ok(requestOnlyStagingConfigIssues({ ...settings, NEXT_PUBLIC_SITE_URL: 'https://' + settings.VERCEL_URL }).includes('NEXT_PUBLIC_SITE_URL'));
});
