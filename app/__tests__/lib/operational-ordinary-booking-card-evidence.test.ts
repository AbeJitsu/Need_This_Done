import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));

import { ordinaryBookingCardSetupMetadata, verifyOrdinaryBookingCardSetup } from '@/lib/operational-ordinary-booking-card-evidence';

const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const scope = { visitId: uuid(1), userId: uuid(2), suggestionId: uuid(3), revision: 3 };
const binding = { ...scope, customerId: 'cus_Fictional', intentId: 'seti_Fictional', mode: 'test' };
const metadata = { visit_id: scope.visitId, visit_customer_account_id: scope.userId, visit_proposal_id: scope.suggestionId,
  visit_approval_revision: '3', visit_payment_purpose: 'ordinary_booking_card_setup_v1' };
const intent = { id: binding.intentId, object: 'setup_intent', livemode: false, status: 'succeeded', usage: 'off_session',
  customer: binding.customerId, payment_method: 'pm_Fictional', metadata, client_secret: 'not returned' };
const method = { id: intent.payment_method, object: 'payment_method', livemode: false, type: 'card', customer: binding.customerId,
  card: { exp_month: 12, exp_year: 2026, last4: '1234' }, billing_details: { name: 'not returned' } };
const now = Date.parse('2026-12-31T23:55:00Z');

describe('ordinary booking card readiness evidence', () => {
  it('uses separate purpose tags and returns only scope for the exact SetupIntent and attached card', () => {
    expect(ordinaryBookingCardSetupMetadata(scope)).toEqual(metadata);
    expect(ordinaryBookingCardSetupMetadata({ ...scope, revision: 0 })).toBeNull();
    expect(verifyOrdinaryBookingCardSetup(binding, intent, method, now))
      .toEqual({ kind: 'ordinary_booking_card_ready_v1', ...scope, mode: 'test' });
    expect(verifyOrdinaryBookingCardSetup({ ...binding, mode: 'live' }, { ...intent, livemode: true }, { ...method, livemode: true }, now))
      .toEqual({ kind: 'ordinary_booking_card_ready_v1', ...scope, mode: 'live' });
  });

  it.each([
    { id: 'seti_Other' }, { customer: 'cus_Other' }, { livemode: true }, { status: 'requires_action' }, { usage: 'on_session' },
    { object: 'payment_intent' }, { payment_method: null },
    { metadata: { ...metadata, visit_id: uuid(4) } }, { metadata: { ...metadata, visit_customer_account_id: uuid(4) } },
    { metadata: { ...metadata, visit_proposal_id: uuid(4) } }, { metadata: { ...metadata, visit_approval_revision: '4' } },
    { metadata: { ...metadata, visit_payment_purpose: 'pre_booking_card_setup_v1' } },
    { metadata: { ...metadata, visit_setup_preview_binding: 'unexpected' } },
  ])('rejects mismatched setup %#', patch => {
    expect(verifyOrdinaryBookingCardSetup(binding, { ...intent, ...patch }, method, now)).toBeNull();
  });

  it.each([
    { id: 'pm_Other' }, { customer: null }, { customer: 'cus_Other' }, { livemode: true }, { type: 'link' },
    { card: { exp_month: 11, exp_year: 2026 } }, { card: { exp_month: 13, exp_year: 2026 } },
  ])('rejects detached, wrong-mode, non-card or expired evidence %#', patch => {
    expect(verifyOrdinaryBookingCardSetup(binding, intent, { ...method, ...patch }, now)).toBeNull();
  });

  it('closes on last-month expiry, invalid time, malformed scope and mode mismatch in either direction', () => {
    expect(verifyOrdinaryBookingCardSetup(binding, intent, method, Date.parse('2027-01-01T00:00:00Z'))).toBeNull();
    expect(verifyOrdinaryBookingCardSetup(binding, intent, method, NaN)).toBeNull();
    expect(verifyOrdinaryBookingCardSetup({ ...binding, mode: 'live' }, intent, { ...method, livemode: true }, now)).toBeNull();
    expect(verifyOrdinaryBookingCardSetup({ ...binding, mode: 'live' }, { ...intent, livemode: true }, method, now)).toBeNull();
    expect(verifyOrdinaryBookingCardSetup({ ...binding, userId: 'unverified' }, intent, method, now)).toBeNull();
    expect(verifyOrdinaryBookingCardSetup({ ...binding, mode: undefined }, intent, method, now)).toBeNull();
  });
});
