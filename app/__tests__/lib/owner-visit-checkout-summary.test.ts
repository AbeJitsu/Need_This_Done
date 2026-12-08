import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { summarizeOwnerVisitCheckouts } from '@/lib/owner-visit-checkout-summary';
import { existingVisitRehearsalMode } from '@/lib/existing-visit-rehearsal-guard.mjs';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { readVisitMeter, type VisitMeterAction } from '@/lib/visit-meter';
import { buildTestMeteredCheckout } from '@/lib/visit-test-receipt';
import { buildVisitTimeSuggestion } from '@/lib/visit-time-suggestion';
import { prepareVisitV2CheckoutHandoff } from '@/lib/visit-v2-checkout-handoff';

const user = '10000000-0000-4000-8000-000000000001';
const booking = '20000000-0000-4000-8000-000000000002';
const agreementId = '30000000-0000-4000-8000-000000000003';
const start = '2026-12-10T15:00:00.000Z';
const end = '2026-12-10T16:00:00.000Z';
const epoch = Date.parse(start);
const minute = 60_000;
const now = epoch + 60 * minute;
const scope = 'Fictional shelf organization';

function savedVisit(outcome: 'completed' | 'zero' | 'no_answer') {
  const offer = prepareTestMeteredOffer({
    estimateMinutes: { travel: 10, work: 30 }, capMinutes: { travel: 15, work: 40 },
  }, { revision: 4, scope, start, end })!;
  const agreement = snapshotTestMeteredConsent(offer, { agreementId, userId: user, consentedAt: '2026-12-09T15:00:00.000Z' })!;
  const steps: [VisitMeterAction, number][] = outcome === 'no_answer'
    ? [['depart', 0], ['arrive', 10], ['no_answer', 30]]
    : [['depart', 0], ['arrive', outcome === 'zero' ? 0 : 10],
      ['with_customer', outcome === 'zero' ? 0 : 10], ['checkout', outcome === 'zero' ? 0 : 30]];
  const events = steps.map(([action, offset]) => ({ action, actorId: user, atMs: epoch + offset * minute }));
  const meter = readVisitMeter(events, now);
  const checkout = buildTestMeteredCheckout(agreement, meter)!;
  const handoff = outcome === 'no_answer' ? null : prepareVisitV2CheckoutHandoff({
    bookingId: booking, checkoutRevision: 10, agreement, meter, checkout,
  });
  const suggestion = buildVisitTimeSuggestion({ id: booking, date: '2026-12-10', time: '10:00', start, end }, { travel: 10, work: 30 })!;
  return {
    id: '40000000-0000-4000-8000-000000000004', user_id: user, visit_scheduled_start: start, visit_scheduled_end: end, request_mode: existingVisitRehearsalMode,
    kind: 'visit_request', goals: scope, approval_revision: 4, offer, booking_id: booking,
    suggestion: { ...suggestion, reply: 'works' }, consent_history: [agreement], clock: { agreementId, events },
    checkout, handoff, workflow_revision: 12,
  };
}

describe('owner visit checkout summary', () => {
  it('verifies fictional amounts without reporting collected revenue', () => {
    const summary = summarizeOwnerVisitCheckouts([savedVisit('completed'), savedVisit('zero'), savedVisit('no_answer')], now);
    expect(summary).toEqual({
      notCollected: 1, nothingDue: 1, noAnswer: 1, needsReview: 0,
      travelCents: 1000, workCents: 2000, totalCents: 3000,
    });
  });

  it('excludes tampered amounts, future handoff revisions and unknown evidence', () => {
    const row = savedVisit('completed');
    expect(summarizeOwnerVisitCheckouts([
      { ...row, checkout: { ...row.checkout, totalCents: 1 } },
      { ...row, workflow_revision: 9 },
      { ...row, request_mode: 'unknown' },
      { ...row, id: 'invalid-visit-id' },
      { ...row, checkout: null, handoff: null },
    ], now)).toEqual({
      notCollected: 0, nothingDue: 0, noAnswer: 0, needsReview: 4,
      travelCents: 0, workCents: 0, totalCents: 0,
    });
  });
});
