import { expect, it, vi } from 'vitest';
import { ordinaryStripeCustomerLinkQuery, prepareOrdinaryStripeCustomerLink, readOrdinaryStripeCustomerLink } from '@/lib/ordinary-booking-stripe-customer-link';

vi.mock('server-only', () => ({}));

const userId = '10000000-0000-4000-8000-000000000001';
const otherUser = '10000000-0000-4000-8000-000000000002';
const scope = { userId, stripeAccountId: 'acct_Fictional', mode: 'test' };
const providerCustomer = {
  id: 'cus_Fictional', object: 'customer', livemode: false, email: 'not-needed@example.invalid',
  metadata: { booking_customer_account_id: userId, booking_customer_purpose: 'ordinary_booking_stripe_customer_link_v1' },
};
const assemble = (evidence: unknown = providerCustomer, account: unknown = scope.stripeAccountId, id: unknown = providerCustomer.id) =>
  prepareOrdinaryStripeCustomerLink(scope, account, id, evidence);

it('keeps test, live, merchant and customer link keys distinct', () => {
  const sources = [scope, { ...scope, mode: 'live' }, { ...scope, stripeAccountId: 'acct_Other' }, { ...scope, userId: otherUser }];
  expect(new Set(sources.map(value => ordinaryStripeCustomerLinkQuery(value)?.key)).size).toBe(sources.length);
  expect(ordinaryStripeCustomerLinkQuery({ ...scope, mode: 'preview' })).toBeNull();
});

it('prepares and rereads only minimal verified link fields', () => {
  const row = assemble();
  expect(readOrdinaryStripeCustomerLink(scope, row)).toEqual({ customerId: providerCustomer.id });
  expect(JSON.stringify(row)).not.toContain(providerCustomer.email);
  expect(readOrdinaryStripeCustomerLink({ ...scope, userId: otherUser }, row)).toBeNull();
  expect(readOrdinaryStripeCustomerLink({ ...scope, mode: 'live' }, row)).toBeNull();
  expect(readOrdinaryStripeCustomerLink({ ...scope, stripeAccountId: 'acct_Other' }, row)).toBeNull();
  expect(readOrdinaryStripeCustomerLink(scope, { ...row, status: 'pending' })).toBeNull();
  expect(readOrdinaryStripeCustomerLink(scope, { ...row, provider_reference: 'pm_Fictional' })).toBeNull();
});

it('rejects the wrong merchant or customer and does not match by email', () => {
  expect(assemble(providerCustomer, 'acct_Other')).toBeNull();
  expect(assemble(providerCustomer, scope.stripeAccountId, 'cus_Other')).toBeNull();
  expect(assemble({ ...providerCustomer, livemode: true })).toBeNull();
  expect(assemble({ ...providerCustomer, deleted: true })).toBeNull();
  expect(assemble({ ...providerCustomer, metadata: {} })).toBeNull();
  expect(assemble({ ...providerCustomer, metadata: { ...providerCustomer.metadata, booking_customer_account_id: otherUser } })).toBeNull();
});
