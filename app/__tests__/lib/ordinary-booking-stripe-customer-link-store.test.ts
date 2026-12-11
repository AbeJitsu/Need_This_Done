import { describe, expect, it, vi } from 'vitest';
import { prepareOrdinaryStripeCustomerLink } from '@/lib/ordinary-booking-stripe-customer-link';
import { storeOrdinaryStripeCustomerLink } from '@/lib/ordinary-booking-stripe-customer-link-store';

vi.mock('server-only', () => ({}));

const userId = '00000000-0000-4000-8000-000000000001';
const scope = { userId, stripeAccountId: 'acct_A', mode: 'live' };
const evidence = { id: 'cus_A', object: 'customer', livemode: true, metadata: {
  booking_customer_account_id: userId, booking_customer_purpose: 'ordinary_booking_stripe_customer_link_v1',
} };
const row = prepareOrdinaryStripeCustomerLink(scope, scope.stripeAccountId, evidence.id, evidence)!;

function setup() {
  const query = { insert: vi.fn().mockResolvedValue({ error: null }),
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }) };
  const from = vi.fn().mockReturnValue(query);
  const db = { from } as unknown as Parameters<typeof storeOrdinaryStripeCustomerLink>[0];
  const save = () => storeOrdinaryStripeCustomerLink(db, scope, scope.stripeAccountId, evidence.id, evidence);
  return { query, from, db, save };
}

describe('insert-only ordinary booking Stripe customer links', () => {
  it('requires exact persisted readback without returning customer details', async () => {
    const { query, save } = setup();
    expect(await save()).toBe('saved');
    expect(query.insert).toHaveBeenCalledWith(row);
    expect(query.eq).toHaveBeenCalledWith('idempotency_key', row.idempotency_key);
  });

  it('rejects a test customer for live scope without touching storage', async () => {
    const { db, from } = setup();
    expect(await storeOrdinaryStripeCustomerLink(db, scope, scope.stripeAccountId, evidence.id,
      { ...evidence, livemode: false })).toBe('invalid');
    expect(from).not.toHaveBeenCalled();
  });

  it('recognizes an exact concurrent retry without overwriting', async () => {
    const { query, save } = setup();
    query.insert.mockResolvedValue({ error: { code: '23505' } });
    expect(await save()).toBe('saved');
  });

  it('fails closed if the existing association is a different customer', async () => {
    const { query, save } = setup();
    query.insert.mockResolvedValue({ error: { code: '23505' } });
    query.maybeSingle.mockResolvedValue({ data: { ...row, provider_reference: 'cus_B' }, error: null });
    expect(await save()).toBe('conflict');
    expect(query.insert).toHaveBeenCalledTimes(1);
  });

  it('does not treat a write with no readback as saved', async () => {
    const { query, save } = setup();
    query.maybeSingle.mockResolvedValue({ data: null, error: null });
    expect(await save()).toBe('unavailable');
  });

  it('does not retry an uncertain write or claim success', async () => {
    const { query, save } = setup();
    query.insert.mockRejectedValue(new Error('connection lost'));
    expect(await save()).toBe('unavailable');
    expect(query.insert).toHaveBeenCalledTimes(1);
    expect(query.maybeSingle).not.toHaveBeenCalled();
  });
});
