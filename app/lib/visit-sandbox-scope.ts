import 'server-only';

import { z } from 'zod';
import { matchingTestVisitConsent, testVisitBillingOffer } from '@/lib/visit-billing-consent';
import { isSameLocalVisitOrigin } from '@/lib/visit-request-test-mode';
import { visitStripeSandboxEnabled } from '@/lib/visit-stripe-sandbox';
import { workflowSchema, type VisitState } from '@/lib/visit-workflow';

const fixtureSchema = z.object({
  visitId: z.uuid(),
  agreementId: z.uuid(),
  customerId: z.string().regex(/^cus_[A-Za-z0-9]+$/),
});
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);

function sandboxSite() {
  try {
    const site = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? '');
    return loopback.has(site.hostname) && ['http:', 'https:'].includes(site.protocol)
      && !site.username && !site.password ? site : null;
  } catch { return null; }
}

export function readVisitSandboxFixture() {
  if (!visitStripeSandboxEnabled() || process.env.SKIP_CACHE !== 'true' || !sandboxSite()) return null;
  const fixture = fixtureSchema.safeParse({
    visitId: process.env.VISIT_STRIPE_SANDBOX_VISIT_ID,
    agreementId: process.env.VISIT_STRIPE_SANDBOX_AGREEMENT_ID,
    customerId: process.env.VISIT_STRIPE_SANDBOX_CUSTOMER_ID,
  });
  return fixture.success ? fixture.data : null;
}

export function isVisitSandboxOrigin(request: Request) {
  const configured = sandboxSite();
  const served = new URL(request.url);
  return !!configured && loopback.has(served.hostname) && served.port === configured.port && served.protocol === configured.protocol
    && request.headers.get('origin') === configured.origin && isSameLocalVisitOrigin(request);
}

type SandboxUser = { id: string; email?: string; email_confirmed_at?: string; is_anonymous?: boolean };

export function fictionalSandboxEmail(user: SandboxUser) {
  const email = user.email?.toLowerCase();
  return email?.endsWith('.invalid') && user.email_confirmed_at && !user.is_anonymous ? email : null;
}

const contextSchema = z.object({ workflow: z.unknown(), billingConsentHistory: z.unknown() });

/** The caller must already query by the verified user ID; email alone is not ownership. */
export function matchVisitSandboxConsent(
  fixture: z.infer<typeof fixtureSchema>, user: SandboxUser,
  row: { id: unknown; email: unknown; intake_context: unknown; visit_scheduled_start: unknown; visit_scheduled_end: unknown },
  requiredState: VisitState = 'accepted',
) {
  const email = fictionalSandboxEmail(user);
  if (!email || row.id !== fixture.visitId || row.email !== email) return null;
  const context = contextSchema.safeParse(row.intake_context);
  if (!context.success) return null;
  const current = workflowSchema.safeParse(context.data.workflow);
  const offer = testVisitBillingOffer(row.intake_context, row.visit_scheduled_start, row.visit_scheduled_end);
  if (!current.success || current.data.state !== requiredState || !offer) return null;
  const consent = matchingTestVisitConsent(context.data.billingConsentHistory, user.id, offer);
  return consent?.agreementId === fixture.agreementId ? { revision: current.data.revision, consent } : null;
}
