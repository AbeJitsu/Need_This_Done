import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { claimOrdinaryStripeLiveCustomer } from '@/lib/ordinary-stripe-live-customer-claim';

const scope = { userId: 'a0000000-0000-4000-8000-000000000002', stripeAccountId: 'acct_Fictional', mode: 'live' };
const current = new Date('2026-12-11T17:18:00Z');
const insert = vi.fn();
const select = vi.fn().mockReturnThis();
const eq = vi.fn().mockReturnThis();
const maybeSingle = vi.fn();
const from = vi.fn(() => ({ insert, select, eq, maybeSingle }));
const db = { from } as unknown as Parameters<typeof claimOrdinaryStripeLiveCustomer>[0];
const getClaim = (input: unknown = scope) => claimOrdinaryStripeLiveCustomer(db, input);

describe('first-time Stripe customer enrollment claims', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(current);
    from.mockReturnValue({ insert, select, eq, maybeSingle });
    select.mockReturnValue({ eq });
    eq.mockReturnValue({ eq, maybeSingle });
    insert.mockResolvedValue({ error: null });
    maybeSingle.mockImplementation(async () => ({ data: { ...insert.mock.lastCall?.[0], created_at: current.toISOString() }, error: null }));
  });
  afterEach(() => vi.useRealTimers());

  it('uses the same private key for duplicate attempts without renewing the window', async () => {
    const first = await getClaim();
    expect(first).toMatchObject({ status: 'ready', expiresAt: current.getTime() + 20 * 3600_000 });
    vi.setSystemTime(current.getTime() + 60_000);
    insert.mockResolvedValueOnce({ error: { code: '23505' } });
    expect(await getClaim({ ...scope, userId: scope.userId.toUpperCase() })).toEqual(first);
    expect(insert.mock.calls[0][0]).toEqual(insert.mock.calls[1][0]);
    expect(insert.mock.calls[0][0]).not.toHaveProperty('created_at');
    expect(insert.mock.calls[0][0].idempotency_key).not.toContain(scope.userId);
  });

  it('never opens a fresh window for an old claim', async () => {
    insert.mockResolvedValueOnce({ error: { code: '23505' } });
    vi.setSystemTime(current.getTime() + 20 * 3600_000);
    expect(await getClaim()).toEqual({ status: 'expired' });
  });

  it('rejects database failures and exact scopes with conflicting saved data', async () => {
    insert.mockResolvedValueOnce({ error: { code: '42501' } });
    expect(await getClaim()).toEqual({ status: 'unavailable' });
    expect(maybeSingle).not.toHaveBeenCalled();
    insert.mockResolvedValueOnce({ error: { code: '23505' } });
    maybeSingle.mockImplementationOnce(async () => ({ data: {
      ...insert.mock.lastCall?.[0], request_metadata: { ...scope, stripeAccountId: 'acct_Other' }, created_at: current.toISOString(),
    } }));
    expect(await getClaim()).toEqual({ status: 'conflict' });
    maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect(await getClaim()).toEqual({ status: 'unavailable' });
  });

  it('rejects non-live and malformed scope without accessing storage', async () => {
    expect(await getClaim({ ...scope, mode: 'test' })).toEqual({ status: 'invalid' });
    expect(await getClaim({ ...scope, customerId: 'cus_Browser' })).toEqual({ status: 'invalid' });
    expect(from).not.toHaveBeenCalled();
  });
});
