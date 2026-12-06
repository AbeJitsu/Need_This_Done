import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { APPROVED_CLOUD_SUPABASE_URL } from '../app/lib/request-only-staging-profile.mjs';
import { existingVisitRehearsalConfigIssues } from '../app/lib/existing-visit-rehearsal-profile.mjs';

const env = {
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feature/calmer-home-services-2026-12-04',
  VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40), VERCEL_URL: 'calmer-commit.vercel.app',
  VERCEL_BRANCH_URL: 'calmer-git-branch.vercel.app', VERCEL_PROJECT_PRODUCTION_URL: 'calmer.vercel.app',
  NEXT_PUBLIC_SITE_URL: 'https://calmer-commit.vercel.app', NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
  CALMER_EXISTING_REHEARSAL_GIT_SHA: 'a'.repeat(40),
  CALMER_EXISTING_REHEARSAL_PREVIEW_HOST: 'calmer-commit.vercel.app',
  CALMER_EXISTING_REHEARSAL_OWNER_ID: '00000000-0000-4000-8000-000000000001',
  CALMER_EXISTING_REHEARSAL_VISIT_ID: '00000000-0000-4000-8000-000000000002',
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
