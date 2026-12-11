import 'server-only';
import { z } from 'zod';
import { requestOnlyPilotMode } from '@/lib/visit-request';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { operationalOwnerRequestPath } from '@/lib/visit-link';
import { workflowSchema } from '@/lib/visit-workflow';
import { visitBillingConsentTestEnabled, visitMeteredConsentTestEnabled, visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { activeVisitTracking, issueTestTracking, verifiedVisitTrackingPath } from '@/lib/visit-tracking';
import { configuredVisitEmailLinks, renderVisitEmail, testVisitEmailLinks, type VisitEmailKind, type VisitEmailLinks } from '@/lib/visit-email-content';

const templates = {
  request_received: { customer: 'customer_received', owner: 'owner_request' },
  account_invite: { customer: 'customer_account_invite' },
  account_invite_reissued: { customer: 'customer_account_invite' },
  accepted: { customer: 'customer_confirmed' },
  time_suggested: { customer: 'customer_time_suggested' },
  metered_quote_ready: { customer: 'customer_quote_ready' },
  metered_confirmed: { customer: 'customer_confirmed' },
  rescheduled: { customer: 'customer_rescheduled' },
  canceled: { customer: 'customer_canceled' },
  card_ready: { owner: 'owner_card_ready' },
  arrived: { customer: 'customer_arrived' },
  metered_departed: { customer: 'customer_on_the_way' },
  metered_arrived: { customer: 'customer_metered_arrived' },
  completed: { customer: 'customer_completed' },
  receipt: { customer: 'customer_receipt' },
  declined: { customer: 'customer_declined' },
} as const satisfies Record<string, Partial<Record<'customer' | 'owner', VisitEmailKind>>>;

export type VisitTestNotice = keyof typeof templates;
type RequestNoticeAudience = 'customer' | 'owner';
type RequestNoticeRecovery = 'not_started' | 'simulated' | 'needs_review';

export function savedRequestNoticeKey(reference: string, audience: RequestNoticeAudience) {
  return 'visit-v2:' + reference + ':request_received:' + audience;
}


export function visitTestCanSimulateEmail(email: string): boolean {
  return visitRequestTestEnabled() && process.env.TRANSACTIONAL_RESEND_PROVIDER === 'fake'
    && process.env.OFFLINE_ASSEMBLY_PROOF === 'true' && email.endsWith('.invalid');
}

// Prepare the operational request/arrival handoff from saved capabilities.
// This is deliberately a pure plan: no provider, database write or token
// generation. The origin must come from server deployment configuration.
export function prepareConfiguredVisitNotice(input: {
  reference: string;
  event: 'request_received' | 'metered_arrived';
  trackingCapability: { token: string; tracking?: unknown; arrivalTracking?: unknown };
}, siteUrl: string | undefined) {
  return prepareScopedVisitNotice(input, siteUrl, 'configured');
}

function prepareScopedVisitNotice(input: {
  reference: string;
  event: 'request_received' | 'metered_arrived';
  trackingCapability: { token: string; tracking?: unknown; arrivalTracking?: unknown };
}, siteUrl: string | undefined, mode: RequestNoticeOrigin) {
  const capability = input.trackingCapability;
  const purpose = input.event === 'request_received' ? 'status' : 'arrival';
  const path = verifiedVisitTrackingPath({
    reference: input.reference, tracking: capability.tracking, arrivalTracking: capability.arrivalTracking,
  }, capability.token, purpose);
  if (!path) return null;
  const links = requestNoticeLinks(siteUrl, input.reference, mode, path);
  if (!links.tracking || !links.review) return null;
  const customer = {
    audience: 'customer' as const,
    template: input.event === 'request_received' ? 'customer_received' as const : 'customer_metered_arrived' as const,
    links: { tracking: links.tracking },
    operationKey: input.event === 'request_received' ? savedRequestNoticeKey(input.reference, 'customer')
      : 'visit-v2:' + input.reference + ':' + input.event + ':customer',
  };
  return input.event === 'request_received' ? [customer, {
    audience: 'owner' as const, template: 'owner_request' as const,
    links: { review: links.review },
    operationKey: 'visit-v2:' + input.reference + ':' + input.event + ':owner',
  }] : [customer];
}

// A persisted pilot request is eligible for notice preparation, but never
// for delivery. The caller must read the saved row through the owner boundary.
// A customer notice deliberately waits for its separately issued status token.
const stagedRequestNotice = z.object({
  kind: z.literal('visit_request'),
  requestMode: z.enum([requestOnlyPilotMode, operationalVisitMode]),
  workflow: workflowSchema,
  tracking: z.unknown().optional(),
  arrivalTracking: z.unknown().optional(),
  operationalRequestNotice: z.object({
    version: z.literal(1), revision: z.literal(0), event: z.literal('request_received'),
    delivery: z.literal('disabled'), audiences: z.tuple([z.literal('customer'), z.literal('owner')]),
  }).strict(),
});

type RequestNoticeRecordMode = typeof requestOnlyPilotMode | typeof operationalVisitMode;

function readStagedRequestNotice(savedContext: unknown, recordMode: RequestNoticeRecordMode = requestOnlyPilotMode) {
  const parsed = stagedRequestNotice.safeParse(savedContext);
  return parsed.success && parsed.data.requestMode === recordMode && parsed.data.workflow.events[0]?.state === 'received'
    && parsed.data.workflow.events[0]?.actor === 'intake' ? parsed.data : null;
}

// A read-only recovery projection. Even retryable failures need an explicit
// operator decision; a digest without ledger evidence cannot recreate a URL.
export function savedRequestNoticeRecovery(input: {
  reference: string;
  savedContext: unknown;
  operations: readonly { idempotency_key: string; status: string; provider_reference: string | null }[];
}, recordMode: RequestNoticeRecordMode = requestOnlyPilotMode): Record<RequestNoticeAudience, RequestNoticeRecovery> | null {
  const saved = readStagedRequestNotice(input.savedContext, recordMode);
  if (!saved) return null;
  const classify = (audience: RequestNoticeAudience): RequestNoticeRecovery => {
    const key = savedRequestNoticeKey(input.reference, audience);
    const matching = input.operations.filter(row => row.idempotency_key === key);
    if (matching.length === 0) {
      return audience === 'customer' && saved.tracking !== undefined
        ? 'needs_review' : 'not_started';
    }
    const operation = matching[0];
    if (matching.length !== 1 || !['succeeded', 'reconciled'].includes(operation.status)
      || operation.provider_reference !== 'fake-resend-' + key) return 'needs_review';
    if (audience === 'customer' && !activeVisitTracking(saved.tracking)) return 'needs_review';
    return 'simulated';
  };
  return { owner: classify('owner'), customer: classify('customer') };
}

type RequestNoticeOrigin = 'configured' | 'disposable';

function requestNoticeLinks(siteUrl: string | undefined, reference: string, mode: RequestNoticeOrigin, trackingPath?: string): VisitEmailLinks {
  return mode === 'disposable'
    ? siteUrl ? testVisitEmailLinks(siteUrl, trackingPath, undefined, reference) : {}
    : configuredVisitEmailLinks(siteUrl, reference, trackingPath);
}

// Prepare a first issuance for the later guarded persistence adapter. An
// existing token record must go through explicit renewal instead. The record
// contains only the digest and expiration; the raw token must stay ephemeral.
export function prepareRequestStatusIssuance(input: {
  reference: string; savedContext: unknown;
}, siteUrl: string | undefined, mode: RequestNoticeOrigin = 'configured', recordMode: RequestNoticeRecordMode = requestOnlyPilotMode) {
  const saved = readStagedRequestNotice(input.savedContext, recordMode);
  if (!saved || saved.workflow.revision !== 0 || saved.workflow.state !== 'received'
    || saved.tracking !== undefined || saved.arrivalTracking !== undefined
    || !requestNoticeLinks(siteUrl, input.reference, mode).review) return null;
  const issued = issueTestTracking();
  return { expectedRevision: 0, patch: { tracking: issued.record }, token: issued.token };
}

// The adapter must atomically compare the entire saved context and row version,
// then return the committed row. It is intentionally not connected to pilot
// intake or a live database; disposable callers may exercise this contract.
export async function commitPreparedRequestStatus(input: {
  reference: string; savedContext: unknown; rowVersion: string;
}, siteUrl: string | undefined, compareAndSave: (change: {
  reference: string; expectedContext: unknown; expectedRowVersion: string;
  patch: NonNullable<ReturnType<typeof prepareRequestStatusIssuance>>['patch'];
}) => Promise<{ reference: string; savedContext: unknown } | null>, mode: RequestNoticeOrigin = 'configured', recordMode: RequestNoticeRecordMode = requestOnlyPilotMode) {
  if (!input.rowVersion) return null;
  const prepared = prepareRequestStatusIssuance(input, siteUrl, mode, recordMode);
  if (!prepared) return null;
  try {
    const committed = await compareAndSave({
      reference: input.reference, expectedContext: input.savedContext,
      expectedRowVersion: input.rowVersion, patch: prepared.patch,
    });
    if (!committed || committed.reference !== input.reference) return null;
    return prepareSavedRequestCustomerNotice({
      reference: committed.reference, savedContext: committed.savedContext, token: prepared.token,
    }, siteUrl, mode, recordMode);
  } catch {
    // A lost response could mean the digest was saved; never send or silently
    // replace it. Explicit renewal is required to recover an unknown token.
    return null;
  }
}

// This second step requires the saved digest, not merely a prepared issuance.
// It cannot activate delivery or create an account claim.
export function prepareSavedRequestCustomerNotice(input: {
  reference: string; savedContext: unknown; token: string;
}, siteUrl: string | undefined, mode: RequestNoticeOrigin = 'configured', recordMode: RequestNoticeRecordMode = requestOnlyPilotMode) {
  const saved = readStagedRequestNotice(input.savedContext, recordMode);
  if (!saved) return null;
  const plan = prepareScopedVisitNotice({
    reference: input.reference, event: 'request_received',
    trackingCapability: { token: input.token, tracking: saved.tracking, arrivalTracking: saved.arrivalTracking },
  }, siteUrl, mode);
  return plan?.find(entry => entry.audience === 'customer') ?? null;
}

export function prepareSavedRequestOwnerNotice(input: {
  reference: string; savedContext: unknown;
}, siteUrl: string | undefined) {
  if (!readStagedRequestNotice(input.savedContext)) return null;
  const links = configuredVisitEmailLinks(siteUrl, input.reference);
  if (!links.review) return null;
  return { audience: 'owner' as const, template: 'owner_request' as const,
    links: { review: links.review },
    operationKey: savedRequestNoticeKey(input.reference, 'owner'),
  };
}

// The dispatcher supplies the saved request and verified pinned owner mailbox.
export async function prepareOperationalOwnerRequestAlert(input: {
  reference: string; savedContext: unknown;
  verifiedOwnerEmail: string; configuredOwnerEmail: string | undefined;
}, siteUrl: string | undefined) {
  const saved = readStagedRequestNotice(input.savedContext, operationalVisitMode);
  const normalize = z.string().trim().email().transform(value => value.toLowerCase());
  const mailbox = normalize.safeParse(input.configuredOwnerEmail);
  const verified = normalize.safeParse(input.verifiedOwnerEmail);
  const links = configuredVisitEmailLinks(siteUrl, input.reference);
  if (!saved || saved.workflow.revision !== 0 || saved.workflow.state !== 'received'
    || !mailbox.success || !verified.success || mailbox.data !== verified.data
    || mailbox.data.endsWith('.invalid') || !links.review) return null;
  const requestPath = operationalOwnerRequestPath(input.reference);
  if (!requestPath) return null;
  const review = new URL(requestPath, links.review).href;
  const operationKey = savedRequestNoticeKey(input.reference, 'owner');
  return {
    ...await renderVisitEmail('owner_request', { review }, false),
    to: mailbox.data, projectId: input.reference, operationKey, domainReference: operationKey,
  };
}

// Render the existing saved-request notices for the durable email boundary.
// Recipient addresses come only from a trusted row or server configuration.
// Nothing is queued or sent here, and a missing recipient fails closed.
export async function prepareSavedRequestEmail(input: {
  reference: string; savedContext: unknown; audience: 'customer' | 'owner';
  customerEmail?: string; ownerEmail?: string; token?: string;
}, siteUrl: string | undefined) {
  const recipient = z.string().trim().email().safeParse(
    input.audience === 'owner' ? input.ownerEmail : input.customerEmail,
  );
  if (!recipient.success) return null;
  const plan = input.audience === 'owner'
    ? prepareSavedRequestOwnerNotice(input, siteUrl)
    : input.token ? prepareSavedRequestCustomerNotice({ ...input, token: input.token }, siteUrl) : null;
  if (!plan) return null;
  return {
    ...await renderVisitEmail(plan.template, plan.links, false),
    to: recipient.data,
    projectId: input.reference,
    operationKey: plan.operationKey,
    domainReference: plan.operationKey,
  };
}

// The ordinary intake record can exercise its first release of a status
// link locally. The fake transport receives a link only after saved readback;
// callers receive an outcome, never the token or rendered email.
export async function simulateOperationalRequestStatusNotice(input: {
  reference: string; savedContext: unknown; rowVersion: string; savedEmail: string;
}, compareAndSave: Parameters<typeof commitPreparedRequestStatus>[2]): Promise<'simulated' | 'disabled' | 'needs_review'> {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  const email = z.email().safeParse(input.savedEmail);
  if (!email.success || !visitTestCanSimulateEmail(email.data) || process.env.SKIP_EMAILS !== 'true'
    || process.env.STRIPE_INVOICE_PROVIDER !== 'disabled'
    || !requestNoticeLinks(siteUrl, input.reference, 'disposable').review) return 'disabled';
  try {
    // Resolve the fake delivery boundary before creating a new capability.
    const { sendDurableTransactionalEmail } = await import('@/lib/transactional-email-service');
    const plan = await commitPreparedRequestStatus(input, siteUrl, compareAndSave, 'disposable', operationalVisitMode);
    if (!plan) return 'needs_review';
    const content = await renderVisitEmail(plan.template, plan.links, true);
    const accepted = await sendDurableTransactionalEmail({
      ...content, to: email.data, projectId: input.reference, operationKey: plan.operationKey,
      domainReference: plan.operationKey,
    });
    return accepted ? 'simulated' : 'needs_review';
  } catch {
    return 'needs_review';
  }
}

// Rehearse the exact new request operation keys through the existing durable
// ledger. Never accept a hosted origin, real recipient or live provider.
// Owner and customer attempts are independent; only the customer needs a
// token that matches the saved status digest. A lost token is not regenerated.
export async function replaySavedRequestNotice(input: {
  reference: string; savedContext: unknown; audience: 'customer' | 'owner';
  customerEmail: string; token?: string;
}): Promise<'simulated' | 'disabled' | 'needs_review'> {
  if (!visitTestCanSimulateEmail(input.customerEmail)) return 'disabled';
  const saved = readStagedRequestNotice(input.savedContext);
  if (!saved) return 'needs_review';
  const path = input.audience === 'customer' && input.token
    ? verifiedVisitTrackingPath({ reference: input.reference, tracking: saved.tracking, arrivalTracking: saved.arrivalTracking }, input.token, 'status')
    : null;
  const links = testVisitEmailLinks(process.env.NEXT_PUBLIC_SITE_URL, path ?? undefined, undefined, input.reference);
  if (!links.review) return 'disabled';
  if (input.audience === 'customer' && !links.tracking) return 'needs_review';
  const key = savedRequestNoticeKey(input.reference, input.audience);
  try {
    const { sendDurableTransactionalEmail } = await import('@/lib/transactional-email-service');
    const content = await renderVisitEmail(input.audience === 'customer' ? 'customer_received' : 'owner_request', links, true);
    const accepted = await sendDurableTransactionalEmail({
      ...content, to: input.audience === 'owner' ? 'owner@example.invalid' : input.customerEmail,
      projectId: input.reference, operationKey: key, domainReference: key,
    });
    return accepted ? 'simulated' : 'needs_review';
  } catch {
    return 'needs_review';
  }
}

// Reuse the durable transactional ledger. These calls cannot send live email.
export async function sendVisitTestNotifications(input: {
  reference: string;
  email: string;
  event: VisitTestNotice;
  trackingCapability?: { token: string; tracking?: unknown; arrivalTracking?: unknown };
  claimPath?: string;
  revision?: number;
  issuanceId?: string;
}): Promise<'simulated' | 'disabled' | 'failed'> {
  if (!visitTestCanSimulateEmail(input.email)) return 'disabled';
  const trackingPurpose = input.event === 'request_received' ? 'status'
    : input.event === 'arrived' || input.event === 'metered_arrived' ? 'arrival' : null;
  const capability = input.trackingCapability;
  const trackingPath = trackingPurpose && capability ? verifiedVisitTrackingPath({
    reference: input.reference, tracking: capability.tracking, arrivalTracking: capability.arrivalTracking,
  }, capability.token, trackingPurpose) : null;
  if (trackingPurpose && !trackingPath) return 'failed';
  const links = testVisitEmailLinks(process.env.NEXT_PUBLIC_SITE_URL, trackingPath ?? undefined, input.claimPath, input.reference);
  if (!links.portal) return 'disabled';
  if (input.event.startsWith('metered_') && !visitMeteredConsentTestEnabled()) return 'disabled';
  if (input.event === 'receipt') {
    if (!visitBillingConsentTestEnabled()) return 'disabled';
    if (!links.portal || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.reference)) return 'failed';
    links.portal = new URL('#receipt-' + input.reference, links.portal).href;
  }
  if ((input.event === 'account_invite' || input.event === 'account_invite_reissued') && !links.claim) return 'failed';
  if (input.event === 'account_invite_reissued' && !/^[0-9a-f-]{36}$/.test(input.issuanceId ?? '')) return 'failed';
  if ((input.event === 'arrived' || input.event === 'metered_arrived' || input.event === 'request_received') && !links.tracking) return 'failed';
  if (input.event === 'request_received' && !links.review) return 'failed';
  if ((input.event === 'time_suggested' || input.event === 'metered_quote_ready' || input.event === 'metered_confirmed') && !links.suggestion) return 'failed';
  if (input.event === 'metered_confirmed') links.portal = links.suggestion;
  const revisionNotice = ['rescheduled', 'time_suggested', 'metered_quote_ready', 'metered_confirmed'].includes(input.event);
  if (revisionNotice && (typeof input.revision !== 'number' || !Number.isSafeInteger(input.revision) || input.revision < 1)) return 'failed';
  try {
    const { sendDurableTransactionalEmail } = await import('@/lib/transactional-email-service');
    const outcomes = await Promise.allSettled(Object.entries(templates[input.event]).map(async ([audience, template]) => {
      const eventKey = revisionNotice ? input.event + '-' + input.revision
        : input.event === 'account_invite_reissued' ? input.event + '-' + input.issuanceId : input.event;
      const key = 'visit-test:' + input.reference + ':' + eventKey + ':' + audience;
      const content = await renderVisitEmail(template, links, true);
      return sendDurableTransactionalEmail({
        ...content,
        to: audience === 'owner' ? 'owner@example.invalid' : input.email,
        projectId: input.reference,
        operationKey: key,
        domainReference: key,
      });
    }));
    return outcomes.every(outcome => outcome.status === 'fulfilled' && Boolean(outcome.value)) ? 'simulated' : 'failed';
  } catch { return 'failed'; }
}
