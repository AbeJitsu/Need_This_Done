import { afterEach, describe, expect, it, vi } from 'vitest';

const marker = vi.hoisted(() => ({ key: 'operationalBookedStripeTestCard', read: vi.fn(), hostedRead: vi.fn(), hostedSettings: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/operational-pre-booking-stripe-test', () => ({
  operationalBookedStripeTestCardKey: marker.key, readOperationalBookedStripeTestCard: marker.read,
  readHostedPreviewBookedStripeTestCard: marker.hostedRead, hostedStripeTestPreBookingCardSettings: marker.hostedSettings,
}));

import { prepareOperationalBookedStripeTestCheckout } from '@/lib/operational-visit-booked-stripe-test-checkout';
import { planOperationalVisitClock } from '@/lib/operational-visit-clock';
import { readOperationalReceipt, type ReceiptRow } from '@/lib/operational-visit-receipt';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { initialVisitWorkflow } from '@/lib/visit-workflow';
import { visitMeteredRates } from '@/lib/visit-pricing';

const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const visitId = uuid(1), userId = uuid(2), ownerId = uuid(3), bookingId = uuid(4), agreementId = uuid(5);
const binding = { visitId, userId, bookingId, agreementId, approvalRevision: 2, rateVersion: visitMeteredRates.version };
const sessionId = 'cs_test_FictionalCheckout';
const base = Date.parse('2026-12-09T15:00:00Z');
const stamp = (minutes: number) => new Date(base + minutes * 60_000).toISOString();
const now = Date.parse(stamp(32));

function fixture(kind: 'normal' | 'zero' | 'no_answer' = 'normal'): ReceiptRow {
  const match = { start: stamp(-10), end: stamp(60), scope: 'Visit', revision: 2 };
  const offer = prepareTestMeteredOffer({
    estimateMinutes: { travel: 8, work: 30 }, capMinutes: { travel: 10, work: 40 },
  }, match);
  const agreement = snapshotTestMeteredConsent(offer, { agreementId, userId, consentedAt: match.start });
  const row: ReceiptRow = {
    id: visitId, user_id: userId, email: 'customer@example.org', updated_at: stamp(31),
    visit_scheduled_start: match.start, visit_scheduled_end: match.end, visit_change_request: null,
    intake_context: {
      kind: 'visit_request', requestMode: 'operational_visit_v1', operationalBookingPaymentMode: 'no_charge',
      goals: match.scope, workflow: { ...initialVisitWorkflow(match.start), state: 'accepted', revision: 3 },
      timeSuggestion: { id: bookingId, start: match.start, end: match.end, date: '2026-12-09', time: '09:50', reply: 'works' },
      customerBookedSuggestionId: bookingId, billingApprovalRevision: 2,
      meteredBillingOffer: offer, meteredBillingConsentHistory: [agreement],
      [marker.key]: { ...binding, sessionId },
    },
  };
  const steps = kind === 'no_answer' ? (['depart', 'arrive', 'no_answer'] as const) : (['depart', 'arrive', 'with_customer', 'checkout'] as const);
  steps.forEach((step, index) => {
    const times = kind === 'zero' ? [0, 0, 0, 0] : [0, 8, kind === 'no_answer' ? 28 : 9, 20];
    const event = planOperationalVisitClock(row, { step, revision: 3 + index,
      ...(step === 'checkout' ? { confirmCheckout: true } : {}) }, ownerId, Date.parse(stamp(times[index])));
    if (!event) throw new Error('Could not build test checkout clock');
    row.intake_context = event.next;
  });
  return row;
}

afterEach(() => vi.resetAllMocks());

describe('booked Stripe test-only checkout scope', () => {
  it('projects the exact saved clock, receipt and card binding without marking the receipt paid', () => {
    marker.read.mockReturnValue({ sessionId });
    const row = fixture();
    const before = structuredClone(row);
    const receipt = readOperationalReceipt(row, ownerId, now);
    expect(receipt?.payment).toBe('not_collected');
    expect(prepareOperationalBookedStripeTestCheckout(row, ownerId, now)).toEqual({
      scope: { ...binding, endedAtMs: Date.parse(stamp(20)), currency: 'usd',
        travelCents: 800, onSiteCents: 1200, totalCents: 2000 }, sessionId,
    });
    expect(marker.read).toHaveBeenCalledExactlyOnceWith(binding, row.intake_context[marker.key]);
    expect(row).toEqual(before);
    expect(readOperationalReceipt(row, ownerId, now)?.payment).toBe('not_collected');
  });

  it('prepares only the marked exact hosted fixture with the separately bound association', () => {
    const row = fixture();
    marker.hostedSettings.mockReturnValue({ visitId, userId, ownerId });
    marker.hostedRead.mockReturnValue({ sessionId });
    expect(prepareOperationalBookedStripeTestCheckout(row, ownerId, now, 'hosted-preview')).toBeNull();
    row.intake_context.operationalHostedCardTestFixture = true;
    expect(prepareOperationalBookedStripeTestCheckout(row, userId, now, 'hosted-preview')).toBeNull();
    expect(prepareOperationalBookedStripeTestCheckout({ ...row, id: uuid(8) }, ownerId, now, 'hosted-preview')).toBeNull();
    expect(prepareOperationalBookedStripeTestCheckout(row, ownerId, now)).toBeNull();
    expect(marker.read).not.toHaveBeenCalled();
    expect(prepareOperationalBookedStripeTestCheckout(row, ownerId, now, 'hosted-preview')).toEqual({
      lane: 'hosted-preview', scope: { ...binding, endedAtMs: Date.parse(stamp(20)), currency: 'usd',
        travelCents: 800, onSiteCents: 1200, totalCents: 2000 }, sessionId,
    });
    expect(marker.hostedRead).toHaveBeenCalledExactlyOnceWith(binding, row.intake_context[marker.key]);
  });

  it.each(['zero', 'no_answer'] as const)('returns no payment scope for %s before reading any card association', kind => {
    const row = fixture(kind);
    expect(readOperationalReceipt(row, ownerId, now)?.outcome).toBe(kind === 'zero' ? 'completed' : 'no_answer');
    expect(prepareOperationalBookedStripeTestCheckout(row, ownerId, now)).toBeNull();
    expect(marker.read).not.toHaveBeenCalled();
  });

  it('does not accept a missing association, a live session or an invalid clock', () => {
    const row = fixture();
    marker.read.mockReturnValueOnce(null).mockReturnValueOnce({ sessionId: 'cs_live_Refused' });
    expect(prepareOperationalBookedStripeTestCheckout(row, ownerId, now)).toBeNull();
    expect(prepareOperationalBookedStripeTestCheckout(row, ownerId, now)).toBeNull();
    expect(prepareOperationalBookedStripeTestCheckout(row, userId, now)).toBeNull();
    expect(prepareOperationalBookedStripeTestCheckout(row, ownerId, Date.parse(stamp(19)))).toBeNull();
    expect(marker.read).toHaveBeenCalledTimes(2);
  });
});
