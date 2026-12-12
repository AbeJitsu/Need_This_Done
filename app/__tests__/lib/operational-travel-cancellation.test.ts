import { afterEach, expect, it, vi } from 'vitest';
import { operationalTravelCancellationKey, planOperationalTravelCancellation, readOperationalTravelCancellationQuote, readSavedOperationalTravelCancellation } from '@/lib/operational-travel-cancellation';
import { planOperationalVisitClock } from '@/lib/operational-visit-clock';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { projectOperationalSignedInVisitClock } from '@/lib/operational-signed-in-visit-clock';
import { customerApprovedCheckoutMode, visitTotalReviewTermsKey, visitTotalReviewTermsVersion } from '@/lib/visit-payment-review';
import { initialVisitWorkflow } from '@/lib/visit-workflow';
import { normalizeOperationalReceiptRow } from '@/lib/operational-visit-receipt';
import { ordinaryVisitPaymentReview, planOrdinaryVisitPaymentApproval } from '@/lib/ordinary-visit-payment-approval';
import { visitMeteredRates } from '@/lib/visit-pricing';
import { protectedVisitNoticeAtRevision } from '@/lib/protected-visit-notice-intents';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';

vi.mock('server-only', () => ({}));
afterEach(() => vi.unstubAllEnvs());

const uuid = (i: number) => '00000000-0000-4000-8000-00000000000' + i;
const [ownerId, customerId, reference, bookingId, agreementId] = [1, 2, 3, 4, 5].map(uuid);
const origin = 'https://example.invalid';
const verifiedEmail = 'customer@example.com';
const identity = { origin, ownerId, customerId, reference, verifiedEmail };
const env = {
  CALMER_OPERATIONAL_VISIT_TRAVEL_CANCELLATION_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_CHANGE_ENABLED: 'true',
  CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED: 'true', STRIPE_INVOICE_PROVIDER: 'disabled', ENV_TARGET: 'cloud',
  VERCEL_ENV: 'production', NEXT_PUBLIC_SITE_URL: origin, NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
  CALMER_REQUEST_PILOT_OWNER_ID: ownerId, REDIS_URL: 'mock-only',
};
const base = Date.parse('2026-12-12T15:00:00Z');
const minute = 60_000;
const iso = (offset: number) => new Date(base + offset * minute).toISOString();

function inTransit() {
  const match = { start: iso(-10), end: iso(60), scope: 'Organize shelves', revision: 2 };
  const offer = prepareTestMeteredOffer({ estimateMinutes: { travel: 5, work: 30 }, capMinutes: { travel: 10, work: 40 } }, match);
  const consent = snapshotTestMeteredConsent(offer, { agreementId, userId: customerId, consentedAt: match.start });
  const row = { id: reference, user_id: customerId, email: verifiedEmail, updated_at: iso(0),
    visit_scheduled_start: match.start, visit_scheduled_end: match.end, visit_change_request: null,
    intake_context: { kind: 'visit_request', requestMode: 'operational_visit_v1', operationalBookingPaymentMode: 'no_charge',
      goals: match.scope, workflow: { ...initialVisitWorkflow(iso(-11)), state: 'accepted', revision: 3 },
      timeSuggestion: { id: bookingId, start: match.start, end: match.end, date: '2026-12-12', time: '09:50', reply: 'works' },
      customerBookedSuggestionId: bookingId, billingApprovalRevision: 2,
      meteredBillingOffer: offer, meteredBillingConsentHistory: [consent],
    } as Record<string, unknown> };
  const depart = planOperationalVisitClock(row, { step: 'depart', revision: 3 }, ownerId, base);
  if (!depart) throw Error('invalid departure fixture');
  return { ...row, intake_context: { ...depart.next, operationalBookingPaymentMode: customerApprovedCheckoutMode } as Record<string, unknown> };
}
const input = { action: 'cancel_while_traveling', revision: 4, travelMinutes: 3, travelCents: 300, confirmExactTravelAmount: true };

it('requires explicit exact amount, caps elapsed travel, preserves the hold and stages the existing disabled cancellation notice', () => {
  const row = inTransit();
  row.intake_context.operationalOrdinaryLiveHoldAttempt = { fixtureOnly: true };
  const now = base + 3 * minute;
  expect(projectOperationalSignedInVisitClock(row.intake_context, row, customerId, ownerId, now, { cancellationPreview: true })?.cancellationPreview).toBeUndefined();
  expect(readOperationalTravelCancellationQuote(row, identity, now, env)?.quote).toEqual({
    revision: 4, travelMinutes: 3, travelCents: 300,
  });
  expect(readOperationalTravelCancellationQuote(row, identity, base + 15 * minute, env)?.quote).toEqual({
    revision: 4, travelMinutes: 10, travelCents: 1000,
  });
  const result = planOperationalTravelCancellation(row, identity, input, now, env);
  expect(result?.view).toEqual({ outcome: 'canceled_while_traveling', revision: 5, travelMinutes: 3, travelCents: 300,
    charge: 'not_collected', tipAllowed: false });
  expect(result?.next[operationalTravelCancellationKey]).toEqual({ kind: 'operational_travel_cancellation_v1',
    revision: 4, travelMinutes: 3, travelCents: 300, canceledAt: iso(3), currency: 'usd',
    scheduledStart: iso(-10), scheduledEnd: iso(60) });
  expect(result?.next.operationalVisitClock).toBe(row.intake_context.operationalVisitClock);
  expect(result?.next.operationalOrdinaryLiveHoldAttempt).toBe(row.intake_context.operationalOrdinaryLiveHoldAttempt);
  expect(protectedVisitNoticeAtRevision(result?.next, 5)).toMatchObject({ event: 'canceled', delivery: 'disabled' });
  expect(result?.next).not.toHaveProperty('operationalVisitTip');
  expect(planOperationalTravelCancellation(row, identity, input, base + 4 * minute, env)).toBeNull();
  if (!result) throw Error('missing plan');
  expect(planOperationalTravelCancellation({ ...row, intake_context: result.next }, identity, input, now, env)).toBeNull();
});

it('rejects when disabled, after arrival, for a pending change, wrong identity/context, stale revision or unapproved amount', () => {
  const row = inTransit(), now = base + 3 * minute;
  const arrival = planOperationalVisitClock(row, { step: 'arrive', revision: 4 }, ownerId, now);
  if (!arrival) throw Error('invalid arrival fixture');
  expect(planOperationalTravelCancellation({ ...row, intake_context: arrival.next }, identity,
    { ...input, revision: 5 }, now, env)).toBeNull();
  expect(planOperationalTravelCancellation(row, identity, input, now, { ...env, CALMER_OPERATIONAL_VISIT_TRAVEL_CANCELLATION_ENABLED: '' })).toBeNull();
  for (const scope of [{ ...identity, reference: uuid(6) }, { ...identity, customerId: uuid(7) },
    { ...identity, verifiedEmail: 'different@example.com' }, { ...identity, origin: 'https://elsewhere.invalid' }]) {
    expect(planOperationalTravelCancellation(row, scope, input, now, env)).toBeNull();
  }
  for (const changed of [{ revision: 3 }, { travelMinutes: 2 }, { travelCents: 299 }, { confirmExactTravelAmount: false }]) {
    expect(planOperationalTravelCancellation(row, identity, { ...input, ...changed }, now, env)).toBeNull();
  }
  expect(planOperationalTravelCancellation({ ...row, visit_change_request: {} } as unknown as typeof row, identity, input, now, env)).toBeNull();
  expect(planOperationalTravelCancellation({ ...row, intake_context: { ...row.intake_context,
    operationalOrdinaryCardTestEligible: true } }, identity, input, now, env)).toBeNull();
});


it('reads an exact travel-only receipt from the saved canceled row, without restoring its reservation', () => {
  const row = inTransit();
  const now = base + 3 * minute;
  const plan = planOperationalTravelCancellation(row, identity, input, now, env);
  if (!plan) throw Error('invalid canceled fixture');
  const canceled = { ...row, visit_scheduled_start: null, visit_scheduled_end: null, intake_context: plan.next };
  const result = readSavedOperationalTravelCancellation(canceled, identity, now + 600_000, env);
  expect(result).toEqual({ revision: 5, canceledAt: iso(3), canceledAtMs: now, scheduledStart: iso(-10), scheduledEnd: iso(60),
    travelMinutes: 3, travelCents: 300, totalCents: 300, onSiteMinutes: 0, onSiteCents: 0, tipAllowed: false, currency: 'usd',
    bookingId, agreementId });
  expect(canceled.visit_scheduled_start).toBeNull();
  expect(canceled.visit_scheduled_end).toBeNull();
  expect(readSavedOperationalTravelCancellation(canceled, { ...identity, customerId: uuid(8) }, now, env)).toBeNull();
  expect(readSavedOperationalTravelCancellation(canceled, identity, now - 1, env)).toBeNull();
  expect(readSavedOperationalTravelCancellation(canceled, identity, now,
    { ...env, CALMER_OPERATIONAL_VISIT_TRAVEL_CANCELLATION_ENABLED: 'false' })).toBeNull();
  const record = plan.next[operationalTravelCancellationKey];
  for (const changed of [{ travelCents: 400 }, { travelMinutes: 4 }, { revision: 3 }, { currency: 'eur' },
    { canceledAt: iso(4) }, { scheduledStart: iso(-5) }, { scheduledEnd: iso(90) }, { onSiteCents: 1000 }]) {
    expect(readSavedOperationalTravelCancellation({ ...canceled, intake_context: { ...canceled.intake_context,
      [operationalTravelCancellationKey]: { ...record, ...changed },
    } }, identity, now + 600_000, env)).toBeNull();
  }
  expect(readSavedOperationalTravelCancellation({ ...canceled, intake_context: { ...canceled.intake_context,
    protectedNoticeIntents: [],
  } }, identity, now + 600_000, env)).toBeNull();
  const events = [...plan.next.workflow.events.slice(0, -1), { ...plan.next.workflow.events.at(-1), actor: uuid(7) }];
  expect(readSavedOperationalTravelCancellation({ ...canceled, intake_context: { ...canceled.intake_context,
    workflow: { ...plan.next.workflow, events },
  } }, identity, now + 600_000, env)).toBeNull();
});

it('feeds only exact frozen travel to the existing payment approval while keeping raw schedule null', () => {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  const row = inTransit();
  row.intake_context[visitTotalReviewTermsKey] = { version: visitTotalReviewTermsVersion, visitId: reference, userId: customerId,
    bookingId, agreementId, approvalRevision: 2, rateVersion: visitMeteredRates.version, acceptedAt: iso(-10) };
  const now = base + 3 * minute;
  const canceled = planOperationalTravelCancellation(row, identity, input, now, env);
  if (!canceled) throw Error('invalid canceled fixture');
  const raw = { ...row, visit_scheduled_start: null, visit_scheduled_end: null, intake_context: canceled.next };
  expect(normalizeOperationalReceiptRow(raw, ownerId, now, true)).toBeNull();
  vi.stubEnv('CALMER_OPERATIONAL_TRAVEL_CANCEL_CHECKOUT_ENABLED', 'true');
  expect(normalizeOperationalReceiptRow(raw, ownerId, now)).toBeNull();
  const normalized = normalizeOperationalReceiptRow(raw, ownerId, now, true);
  expect(normalized).toMatchObject({ releasedSlot: true, row: { visit_scheduled_start: iso(-10), visit_scheduled_end: iso(60) } });
  if (!normalized) throw Error('missing normalized billing scope');
  expect(normalizeOperationalReceiptRow({ ...raw, visit_scheduled_start: iso(-10), visit_scheduled_end: iso(60) }, ownerId, now, true)).toBeNull();
  expect(ordinaryVisitPaymentReview(normalized.row, ownerId, now)?.view).toMatchObject({ revision: 5,
    travelCancellation: true, travelMinutes: 3, travelCents: 300, onSiteMinutes: 0, onSiteCents: 0, totalCents: 300, approval: 'required' });
  const attempt = { action: 'approve_visit_total', revision: 5, totalCents: 300 } as const;
  expect(planOrdinaryVisitPaymentApproval(normalized.row, ownerId, now, { ...attempt, totalCents: 400 })).toBeNull();
  expect(planOrdinaryVisitPaymentApproval(normalized.row, ownerId, now, attempt)).toMatchObject({ state: 'new' });
  expect(raw.visit_scheduled_start).toBeNull();
});
