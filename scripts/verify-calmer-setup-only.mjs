#!/usr/bin/env node

// Configuration lint only. Never imports the SDK, connects to the database,
// reads secret files, prints values or authorizes a provider operation.
import { pathToFileURL } from 'node:url';

const required = {
  ENV_TARGET: 'local',
  VISIT_REQUEST_TEST_MODE: 'true',
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  VISIT_STRIPE_SANDBOX_MODE: 'approved-test',
  OFFLINE_ASSEMBLY_PROOF: 'false',
  STRIPE_INVOICE_PROVIDER: 'disabled',
  TRANSACTIONAL_RESEND_PROVIDER: 'disabled',
  SKIP_CACHE: 'true',
  SKIP_EMAILS: 'true',
};
const settlementControls = [
  'VISIT_STRIPE_SANDBOX_SETTLEMENT_MODE',
  'VISIT_STRIPE_SANDBOX_ARRIVAL_EXECUTION',
  'VISIT_STRIPE_SANDBOX_CHECKOUT_EXECUTION',
];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function plainLoopback(value) {
  try {
    const url = new URL(value);
    return ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      && ['http:', 'https:'].includes(url.protocol)
      && !url.username && !url.password && !url.search && !url.hash && url.pathname === '/';
  } catch { return false; }
}

export function setupOnlyConfigIssues(env) {
  const issues = Object.keys(required).filter(name => env[name] !== required[name]);
  for (const name of settlementControls) {
    if (env[name] !== undefined && env[name] !== '' && env[name] !== 'disabled') issues.push(name);
  }
  if (!plainLoopback(env.NEXT_PUBLIC_SITE_URL)) issues.push('NEXT_PUBLIC_SITE_URL');
  if (!uuid.test(env.VISIT_STRIPE_SANDBOX_VISIT_ID ?? '')) issues.push('VISIT_STRIPE_SANDBOX_VISIT_ID');
  if (!uuid.test(env.VISIT_STRIPE_SANDBOX_AGREEMENT_ID ?? '')) issues.push('VISIT_STRIPE_SANDBOX_AGREEMENT_ID');
  if (!/^cus_[A-Za-z0-9]+$/.test(env.VISIT_STRIPE_SANDBOX_CUSTOMER_ID ?? '')) issues.push('VISIT_STRIPE_SANDBOX_CUSTOMER_ID');
  if (!/^(?:rk|sk)_test_[A-Za-z0-9]+$/.test(env.VISIT_STRIPE_SANDBOX_SECRET_KEY ?? '')) issues.push('VISIT_STRIPE_SANDBOX_SECRET_KEY');
  return issues;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const issues = setupOnlyConfigIssues(process.env);
  if (issues.length > 0) {
    console.error('Setup-only sandbox preflight blocked. Check these setting names: ' + issues.join(', '));
    process.exitCode = 1;
  } else {
    console.log('Setup-only configuration passed. No provider or database was contacted; separate approval is still required.');
  }
}
