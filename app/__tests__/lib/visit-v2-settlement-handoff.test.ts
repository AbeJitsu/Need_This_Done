import { describe, expect, it, vi } from 'vitest';
import { prepareLoopbackCardSetup } from '@/lib/visit-card-setup';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { readVisitMeter, type VisitMeterAction } from '@/lib/visit-meter';
import { buildTestMeteredCheckout } from '@/lib/visit-test-receipt';
import { prepareVisitV2CheckoutHandoff } from '@/lib/visit-v2-checkout-handoff';
import { prepareDisabledVisitV2Settlement } from '@/lib/visit-v2-settlement-handoff';

vi.mock('server-only', () => ({}));

const user = '10000000-0000-4000-8000-000000000001';
const booking = '20000000-0000-4000-8000-000000000002';
const agreementId = '30000000-0000-4000-8000-000000000003';
const start = '2026-12-10T15:00:00.000Z';
const end = '2026-12-10T16:00:00.000Z';
const epoch = Date.parse(start);
const minute = 60_000;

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
  const meter = readVisitMeter(events, events.at(-1)!.atMs);
  const checkout = buildTestMeteredCheckout(agreement, meter)!;
  const handoff = outcome === 'no_answer' ? null : prepareVisitV2CheckoutHandoff({
    bookingId: booking, checkoutRevision: 10, agreement, meter, checkout,
  });
  const context = {
    workflow: { revision: 11 },
    protectedCheckoutHandoff: handoff,
    meteredCheckoutPreview: checkout,
    meteredVisitClock: { agreementId, events },
  };
  return { context, checkout: { bookingId: booking, checkoutRevision: 10, agreement, meter, checkout }, visitId: user };
}

function setupEvidence(input: ReturnType<typeof savedVisit>) {
  const binding = {
    bookingId: booking, agreementId, approvalRevision: 4, rateVersion: input.checkout.agreement.rates.version,
  };
  const tags = {
    visit_id: input.visitId, visit_agreement_id: agreementId, visit_booking_id: booking,
    visit_approval_revision: '4', visit_rate_version: binding.rateVersion, visit_payment_purpose: 'setup_v2',
  };
  const setup = prepareLoopbackCardSetup({
    visitId: input.visitId, customerId: 'cus_TestCard', tags,
    siteUrl: 'http://localhost:3000', idempotencyKey: 'visit-v2-test-settlement',
  })!;
  const sessionId = 'cs_test_Example';
  const intentId = 'seti_Example';
  const session = {
    id: sessionId, object: 'checkout.session', livemode: false, status: 'complete',
    mode: 'setup', payment_status: 'no_payment_required', payment_intent: null,
    client_reference_id: input.visitId, customer: setup.parameters.customer, setup_intent: intentId, metadata: tags,
  };
  const intent = {
    id: intentId, object: 'setup_intent', livemode: false, status: 'succeeded',
    customer: setup.parameters.customer, payment_method: 'pm_Example', usage: 'off_session', metadata: tags,
  };
  return [{ ...setup, binding }, sessionId, { session, intent }] as const;
}

describe('disabled versioned settlement handoff', () => {
  it('rebuilds the itemization from saved events and binds the checkout and setup without offering to charge', () => {
    const input = savedVisit('completed');
    const evidence = setupEvidence(input);
    const result = prepareDisabledVisitV2Settlement({ ...input, setupEvidence: [...evidence] });
    expect(result).toMatchObject({
      outcome: 'disabled', version: 1,
      requestMetadata: { visit_id: user, agreement_id: agreementId, checkout_revision: 10 },
      summary: { status: 'not_collected', travelCents: 1000, workCents: 2000, totalCents: 3000 },
    });
    expect(JSON.stringify(result)).not.toContain('pm_');
  });

  it('separates missing setup, zero balance and no-answer checkout', () => {
    expect(prepareDisabledVisitV2Settlement(savedVisit('completed'))).toMatchObject({ outcome: 'setup_unverified', summary: { totalCents: 3000 } });
    expect(prepareDisabledVisitV2Settlement(savedVisit('zero'))).toEqual({ outcome: 'nothing_due', totalCents: 0 });
    expect(prepareDisabledVisitV2Settlement(savedVisit('no_answer'))).toEqual({ outcome: 'unverified' });
  });

  it('rejects setup from another visit and mismatched saved totals and revisions', () => {
    const input = savedVisit('completed');
    const evidence = setupEvidence(input);
    expect(prepareDisabledVisitV2Settlement({ ...input, visitId: booking, setupEvidence: [...evidence] }))
      .toMatchObject({ outcome: 'setup_unverified', summary: { totalCents: 3000 } });
    expect(prepareDisabledVisitV2Settlement({
      ...input, context: { ...input.context, workflow: { revision: 9 } },
    })).toEqual({ outcome: 'unverified' });
    expect(prepareDisabledVisitV2Settlement({
      ...input, context: { ...input.context,
        meteredCheckoutPreview: { ...input.context.meteredCheckoutPreview, totalCents: 1 } },
    })).toEqual({ outcome: 'unverified' });
  });
});
