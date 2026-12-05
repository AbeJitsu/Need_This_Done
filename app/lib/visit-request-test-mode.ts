import 'server-only';

// This is deliberately not a hosted enable flag. A later approved release
// must replace the local-only gate after the full operational contract passes.
export function visitRequestTestEnabled(): boolean {
  return process.env.ENV_TARGET === 'local'
    && process.env.VISIT_REQUEST_TEST_MODE === 'true'
    && process.env.NEXT_PUBLIC_SUPABASE_URL === 'http://127.0.0.1:54321';
}

export function visitRequestOnlyRehearsalRequested(): boolean {
  return process.env.VISIT_REQUEST_ONLY_REHEARSAL === 'true';
}

export function visitRequestOnlyRehearsalEnabled(): boolean {
  return visitRequestOnlyRehearsalRequested() && visitRequestTestEnabled()
    && process.env.OFFLINE_ASSEMBLY_PROOF === 'true'
    && process.env.SKIP_EMAILS === 'true'
    && process.env.TRANSACTIONAL_RESEND_PROVIDER === 'disabled'
    && process.env.STRIPE_INVOICE_PROVIDER === 'disabled'
    && process.env.VISIT_METERED_CONSENT_TEST_MODE !== 'true';
}

export function visitBillingConsentTestEnabled(): boolean {
  return visitRequestTestEnabled()
    && process.env.VISIT_BILLING_CONSENT_TEST_MODE === 'true'
    && process.env.OFFLINE_ASSEMBLY_PROOF === 'true'
    && process.env.STRIPE_INVOICE_PROVIDER === 'disabled';
}

export function visitMeteredConsentTestEnabled(): boolean {
  return visitBillingConsentTestEnabled() && process.env.VISIT_METERED_CONSENT_TEST_MODE === 'true'
    && ['fake', 'disabled'].includes(process.env.TRANSACTIONAL_RESEND_PROVIDER ?? '')
    && process.env.SKIP_EMAILS === 'true';
}

const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function isSameLocalVisitOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  const requestUrl = new URL(request.url);
  if (origin === requestUrl.origin) return true;
  // Next may use a loopback server hostname different from the browser's.
  // Trust only the explicitly configured local app origin, never forwarded headers.
  const localSite = process.env.NEXT_PUBLIC_SITE_URL;
  if (!localSite || !loopbackHosts.has(requestUrl.hostname)) return false;
  try {
    const configured = new URL(localSite);
    return loopbackHosts.has(configured.hostname) &&
      (configured.protocol === 'http:' || configured.protocol === 'https:') &&
      !configured.username && !configured.password && origin === configured.origin;
  } catch {
    return false;
  }
}

// Preview-only renewal exposes the test status path to its verified account,
// not a new guest or email entry point. The real Stripe canary stays separate.
export function visitStatusRenewalTestEnabled() {
  return visitRequestTestEnabled() && process.env.OFFLINE_ASSEMBLY_PROOF === 'true'
    && process.env.STRIPE_INVOICE_PROVIDER === 'disabled' && process.env.SKIP_CACHE === 'true';
}

// Customer change requests are fictional local notices to the owner inbox.
export function visitChangeRequestTestEnabled() {
  return visitStatusRenewalTestEnabled();
}
