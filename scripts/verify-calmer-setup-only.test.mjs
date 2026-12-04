import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { setupOnlyConfigIssues } from './verify-calmer-setup-only.mjs';

const fixture = {
  ENV_TARGET: 'local',
  VISIT_REQUEST_TEST_MODE: 'true',
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  NEXT_PUBLIC_SITE_URL: 'http://127.0.0.1:3100',
  VISIT_STRIPE_SANDBOX_MODE: 'approved-test',
  VISIT_STRIPE_SANDBOX_VISIT_ID: '33333333-3333-4333-8333-333333333333',
  VISIT_STRIPE_SANDBOX_AGREEMENT_ID: '44444444-4444-4444-8444-444444444444',
  VISIT_STRIPE_SANDBOX_CUSTOMER_ID: 'cus_Fictional',
  VISIT_STRIPE_SANDBOX_SECRET_KEY: 'rk_test_Placeholder',
  OFFLINE_ASSEMBLY_PROOF: 'false',
  STRIPE_INVOICE_PROVIDER: 'disabled',
  TRANSACTIONAL_RESEND_PROVIDER: 'disabled',
  SKIP_CACHE: 'true',
  SKIP_EMAILS: 'true',
};

test('accepts a disposable setup-only configuration without querying providers', () => {
  assert.deepEqual(setupOnlyConfigIssues(fixture), []);
});
test('blocks each settlement switch independently', () => {
  for (const name of ['SETTLEMENT_MODE', 'ARRIVAL_EXECUTION', 'CHECKOUT_EXECUTION']) {
    const key = 'VISIT_STRIPE_SANDBOX_' + name;
    assert.deepEqual(setupOnlyConfigIssues({ ...fixture, [key]: 'approved-test' }), [key]);
  }
});
test('blocks hosted URLs, real email mode, enabled cache and malformed pins', () => {
  for (const [name, value] of Object.entries({
    NEXT_PUBLIC_SITE_URL: 'https://example.invalid',
    NEXT_PUBLIC_SUPABASE_URL: 'https://example.invalid',
    TRANSACTIONAL_RESEND_PROVIDER: 'live',
    SKIP_EMAILS: 'false',
    SKIP_CACHE: 'false',
    VISIT_STRIPE_SANDBOX_VISIT_ID: 'not-a-uuid',
  })) {
    assert.deepEqual(setupOnlyConfigIssues({ ...fixture, [name]: value }), [name]);
  }
});
test('CLI reports names without leaking the value of a rejected credential', () => {
  const badValue = 'rejected-placeholder-not-a-key';
  const cmd = fileURLToPath(new URL('./verify-calmer-setup-only.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cmd], {
    encoding: 'utf8', env: { ...fixture, VISIT_STRIPE_SANDBOX_SECRET_KEY: badValue },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /VISIT_STRIPE_SANDBOX_SECRET_KEY/);
  assert.doesNotMatch(result.stderr + result.stdout, new RegExp(badValue));
});
