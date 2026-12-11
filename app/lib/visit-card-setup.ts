import 'server-only';
import type Stripe from 'stripe';
import { z } from 'zod';

type SetupTags = Record<string, string>;

type SetupPlanInput = {
  visitId: string; customerId: string; siteUrl: string; tags: SetupTags; idempotencyKey: string;
};

// One shared setup-only payload. Each caller must validate its own origin.
function buildCardSetup(input: SetupPlanInput, origin: string) {
  const portal = new URL('/my-visits', origin).href;
  const parameters = {
    mode: 'setup',
    currency: 'usd',
    customer: input.customerId,
    payment_method_types: ['card'],
    success_url: portal,
    cancel_url: portal,
    client_reference_id: input.visitId,
    metadata: input.tags,
    setup_intent_data: { metadata: input.tags },
  } satisfies Stripe.Checkout.SessionCreateParams;
  return { parameters, idempotencyKey: input.idempotencyKey };
}

// Setup sessions save a card without specifying an amount or a payment.
// Keep the shared offline planner restricted to loopback.
export function prepareLoopbackCardSetup(input: SetupPlanInput) {
  try {
    const site = new URL(input.siteUrl);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(site.hostname)
      || !['http:', 'https:'].includes(site.protocol) || site.username || site.password) return null;
    return buildCardSetup(input, site.origin);
  } catch {
    return null;
  }
}

export function stripeTestPreviewOrigin(value: string | undefined) {
  if (typeof value !== 'string'
    || !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$/.test(value)) return null;
  try {
    const parsed = new URL(value);
    return parsed.origin === value ? parsed.origin : null;
  } catch {
    return null;
  }
}

/** The hosted adapter separately pins this origin to its preview deployment. */
export function preparePreviewCardSetup(input: SetupPlanInput) {
  const origin = stripeTestPreviewOrigin(input.siteUrl);
  return origin ? buildCardSetup(input, origin) : null;
}

/** The ordinary live caller must supply a separately approved canonical origin. */
export function prepareCanonicalCardSetup(input: SetupPlanInput, approvedOrigin: string) {
  try {
    const site = new URL(input.siteUrl);
    return site.protocol === 'https:' && site.origin === input.siteUrl && site.origin === approvedOrigin
      && !site.port && /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(site.hostname)
      && !site.hostname.endsWith('.vercel.app') && !site.hostname.endsWith('.localhost')
      ? buildCardSetup(input, approvedOrigin) : null;
  } catch {
    return null;
  }
}

const setupEvidence = z.object({
  id: z.string().regex(/^seti_[A-Za-z0-9]+$/),
  object: z.literal('setup_intent'),
  livemode: z.boolean(),
  status: z.literal('succeeded'),
  customer: z.string(),
  payment_method: z.string().regex(/^pm_[A-Za-z0-9]+$/),
  usage: z.literal('off_session'),
  metadata: z.record(z.string(), z.string()),
});

// These validators compare trusted provider retrievals; callers still own
// provenance, authentication, and the saved expected intent/account binding.
export function verifiedSetupMethod(expected: {
  customerId: string; expectedIntent: string; tags: SetupTags; mode: 'test' | 'live'; exactTags?: boolean;
}, evidence: unknown) {
  if (expected.mode !== 'test' && expected.mode !== 'live') return null;
  const setup = setupEvidence.safeParse(evidence);
  return setup.success && setup.data.id === expected.expectedIntent && setup.data.customer === expected.customerId
    && setup.data.livemode === (expected.mode === 'live')
    && (!expected.exactTags || Object.keys(setup.data.metadata).length === Object.keys(expected.tags).length)
    && Object.entries(expected.tags).every(([key, value]) =>
      Object.prototype.hasOwnProperty.call(setup.data.metadata, key) && setup.data.metadata[key] === value)
    ? setup.data.payment_method : null;
}

export function verifiedTestSetupMethod(expected: {
  customerId: string; expectedIntent: string; tags: SetupTags;
}, evidence: unknown) {
  return verifiedSetupMethod({ ...expected, mode: 'test' }, evidence);
}

const attachedCard = z.object({
  id: z.string().regex(/^pm_[A-Za-z0-9]+$/), object: z.literal('payment_method'),
  livemode: z.boolean(), type: z.literal('card'), customer: z.string().nullable(),
  card: z.object({ exp_month: z.number().int().min(1).max(12), exp_year: z.number().int().min(2000).max(9999) }),
});

type ExpectedSetupCard = { customerId: string; methodId: string; mode: 'test' | 'live' };

/** Unknown evidence is neither valid nor proof the card needs replacement. */
export function setupCardAttachmentStatus(expected: ExpectedSetupCard, evidence: unknown, nowMs: number) {
  if ((expected.mode !== 'test' && expected.mode !== 'live') || !Number.isSafeInteger(nowMs) || nowMs < 0) return 'unknown';
  const now = new Date(nowMs);
  if (!Number.isFinite(now.getTime())) return 'unknown';
  const card = attachedCard.safeParse(evidence);
  if (!card.success || card.data.id !== expected.methodId || card.data.livemode !== (expected.mode === 'live')) return 'unknown';
  if (card.data.customer === null) return 'detached';
  if (card.data.customer !== expected.customerId) return 'unknown';
  return card.data.card.exp_year * 12 + card.data.card.exp_month < now.getUTCFullYear() * 12 + now.getUTCMonth() + 1
    ? 'expired' : 'valid';
}

/** Confirm the exact test/live method remains attached through this UTC month. */
export function isVerifiedAttachedSetupCard(expected: ExpectedSetupCard, evidence: unknown, nowMs: number): boolean {
  return setupCardAttachmentStatus(expected, evidence, nowMs) === 'valid';
}
