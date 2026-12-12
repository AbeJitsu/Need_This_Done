import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { planOrdinaryPendingHoldDeclineContext, ordinaryLivePendingHoldReleaseHistoryKey as historyKey,
  ordinaryLivePendingHoldReleaseKey as releaseKey, releaseOrdinaryPendingBookingHoldForDecline,
} from '@/lib/ordinary-live-pending-hold-release';
import { ordinaryLiveBookingHoldAttemptKey as attemptKey, ordinaryLiveBookingHoldConsentKey as consentKey,
  ordinaryLiveBookingHoldDispatchKey as dispatchKey } from '@/lib/ordinary-live-booking-hold-gate';
import { planOperationalProposal, readOperationalBookingContext } from '@/lib/operational-visit-booking';
import { createOrdinaryBookingHoldConsent, planOrdinaryVisitBookingHold } from '@/lib/ordinary-visit-booking-hold';
import { initialVisitWorkflow } from '@/lib/visit-workflow';

const mocks = vi.hoisted(() => ({ card: vi.fn(), read: vi.fn(), cancel: vi.fn(), recover: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/ordinary-stripe-live-card-adapter', () => ({ ordinaryLiveCardProofForReservation: mocks.card }));
vi.mock('@/lib/ordinary-stripe-live-booking-hold', () => ({
  ordinaryLiveBookingHoldReleaseEnabled: () => true, readOrdinaryStripeLiveBookingHold: mocks.read,
  cancelExactOrdinaryStripeLiveBookingHold: mocks.cancel, recoverOrdinaryStripeLiveBookingHold: mocks.recover,
}));

const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const now = Date.parse('2026-12-12T18:00:00.000Z');
const card = { mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' };
const scope = { ownerId: uuid(1), customerId: uuid(2), origin: 'https://example.invalid' };
const request = { action: 'decline', revision: 1, suggestionId: uuid(3), alternate: { date: '2026-12-16', time: '10:00' } };
function fixture() {
  const context = readOperationalBookingContext({ kind: 'visit_request', requestMode: 'operational_visit_v1',
    workflow: initialVisitWorkflow(new Date(now - 86_400_000).toISOString()), goals: 'Visit', estimatedMinutes: 30 });
  if (!context) throw Error('context fixture');
  const proposal = planOperationalProposal(context, { action: 'propose', revision: 0, date: '2026-12-15', time: '10:00',
    quotedTravelMinutes: 8, caps: { travel: 10, work: 60 } }, request.suggestionId, scope.ownerId, now - 3000);
  if (!proposal) throw Error('proposal fixture');
  const currentBooking = { visitId: uuid(4), userId: scope.customerId, proposalId: proposal.suggestion.id,
    quoteRevision: proposal.offer.approvalRevision, startsAtMs: Date.parse(proposal.suggestion.start), card };
  const consent = createOrdinaryBookingHoldConsent(currentBooking, now - 2000);
  const first = planOrdinaryVisitBookingHold({ currentBooking, savedConsent: consent, savedAttempt: undefined,
    providerHold: undefined, now: now - 1000, bookingState: 'pending' });
  if (first.outcome !== 'claim_authorization') throw Error('hold fixture');
  const attempt = { ...first.next, intentId: 'pi_A', captureBeforeMs: now + 86_400_000 };
  const dispatch = { bindingDigest: attempt.bindingDigest, generation: attempt.generation };
  const row = { id: currentBooking.visitId, user_id: currentBooking.userId, email: 'customer@example.org',
    updated_at: new Date(now).toISOString(), visit_scheduled_start: null as unknown, visit_scheduled_end: null as unknown,
    visit_change_request: null as unknown, intake_context: { ...context, workflow: proposal.workflow, timeSuggestion: proposal.suggestion,
      operationalBookingOffer: { offer: proposal.offer, routeCheck: null },
      [consentKey]: consent, [attemptKey]: attempt, [dispatchKey]: dispatch } };
  const held = { ...dispatch, card, intentId: 'pi_A', readAtMs: now, captureMethod: 'manual', amountCents: 5000, currency: 'usd',
    status: 'requires_capture', captureBeforeMs: attempt.captureBeforeMs, amountCapturable: 5000, amountReceived: 0,
    cancellationReason: null, canceledAtMs: null };
  const canceled = { ...held, status: 'canceled', amountCapturable: 0, captureBeforeMs: null,
    cancellationReason: 'requested_by_customer', canceledAtMs: now };
  return { row, first: first.next, held, canceled };
}
type Row = Parameters<typeof releaseOrdinaryPendingBookingHoldForDecline>[0];
function memory(original: Row) {
  let row = original;
  return { saved: () => row, readCurrent: vi.fn(async () => row),
    compareAndSave: vi.fn(async (from, next) => {
      if (from !== row) return false;
      row = { ...row, intake_context: next };
      return true;
    }) };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(now);
  mocks.card.mockResolvedValue(card);
});
afterEach(() => vi.useRealTimers());

describe('obsolete unreserved hold release', () => {
  it('releases an exact valid quote after its slot is lost without owning or checking capacity, then archives proof', async () => {
    const { row, held, canceled } = fixture();
    const db = memory(row);
    mocks.read.mockResolvedValue(held);
    mocks.cancel.mockImplementation(async (_scope, claim) => {
      expect(db.saved().intake_context[releaseKey]).toBeUndefined();
      expect(await claim()).toBe(true);
      return canceled;
    });
    expect(await releaseOrdinaryPendingBookingHoldForDecline(row, scope, request, db)).toMatchObject({ outcome: 'released_without_charge' });
    expect(db.saved().visit_scheduled_start).toBeNull();
    expect(db.saved().intake_context.workflow).toEqual(row.intake_context.workflow);
    const next = planOrdinaryPendingHoldDeclineContext(db.saved(), scope, request, now);
    expect(next?.[attemptKey]).toBeUndefined();
    expect(next?.[historyKey]).toMatchObject([{ release: { decline: request, verified: { canceledAtMs: now } }, attempt: row.intake_context[attemptKey] }]);
    expect(planOrdinaryPendingHoldDeclineContext(db.saved(), scope, { ...request, alternate: undefined }, now)).toBeNull();
  });

  it('recovers a lost original response and reads a lost release reply without another mutation', async () => {
    const { row, first, held, canceled } = fixture();
    const pending = { ...row, intake_context: { ...row.intake_context, [attemptKey]: first } };
    const db = memory(pending);
    mocks.recover.mockResolvedValue(held);
    mocks.read.mockResolvedValue(held);
    mocks.cancel.mockImplementation(async (_scope, claim) => { await claim(); return null; });
    expect(await releaseOrdinaryPendingBookingHoldForDecline(pending, scope, request, db)).toMatchObject({ outcome: 'hold_needs_review' });
    expect(mocks.recover).toHaveBeenCalledOnce();
    expect(mocks.cancel).toHaveBeenCalledOnce();
    mocks.read.mockResolvedValue(canceled);
    expect(await releaseOrdinaryPendingBookingHoldForDecline(db.saved(), scope, request, db)).toMatchObject({ outcome: 'released_without_charge' });
    expect(mocks.cancel).toHaveBeenCalledOnce();
  });

  it('blocks an expired quote, reservation, conflicting card, or already collected funds', async () => {
    const { row, canceled } = fixture();
    const reserved = { ...row, visit_scheduled_start: '2026-12-15T15:00:00Z' };
    expect(await releaseOrdinaryPendingBookingHoldForDecline(reserved, scope, request, memory(reserved))).toMatchObject({ outcome: 'hold_needs_review' });
    vi.setSystemTime(Date.parse('2026-12-15T17:00:00Z'));
    expect(await releaseOrdinaryPendingBookingHoldForDecline(row, scope, request, memory(row))).toMatchObject({ outcome: 'hold_needs_review' });
    vi.setSystemTime(now);
    mocks.card.mockResolvedValueOnce({ ...card, paymentMethodId: 'pm_Other' });
    expect(await releaseOrdinaryPendingBookingHoldForDecline(row, scope, request, memory(row))).toMatchObject({ outcome: 'hold_needs_review' });
    expect(mocks.read).not.toHaveBeenCalled();
    mocks.read.mockResolvedValue({ ...canceled, amountReceived: 1 });
    expect(await releaseOrdinaryPendingBookingHoldForDecline(row, scope, request, memory(row))).toMatchObject({ outcome: 'hold_needs_review' });
    expect(mocks.cancel).not.toHaveBeenCalled();
  });
});
