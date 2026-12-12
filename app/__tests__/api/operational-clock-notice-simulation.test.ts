import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  settings: vi.fn(), fake: vi.fn(), db: vi.fn(), send: vi.fn(), getUser: vi.fn(), row: vi.fn(), ledger: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/operational-visit-clock', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/operational-visit-clock')>(),
  localOperationalClockNoticeSettings: mocks.settings,
}));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: mocks.db }));
vi.mock('@/lib/operational-visit-lifecycle-simulation', () => ({ simulateOperationalVisitLifecycleNotice: mocks.fake }));
vi.mock('@/lib/transactional-email-service', () => ({ sendDurableTransactionalEmail: mocks.send }));
vi.mock('@/lib/visit-notifications', () => ({ visitTestCanSimulateEmail: (email: string) => email.endsWith('.invalid') }));

import { simulateSavedOperationalChangeNotice, simulateSavedOperationalBookingNotice, simulateSavedOperationalClockNotice } from '@/lib/operational-clock-notice-simulation';
import { planOperationalVisitClock } from '@/lib/operational-visit-clock';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { initialVisitWorkflow } from '@/lib/visit-workflow';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';
import type { DurableTransactionalEmail } from '@/lib/transactional-email-service';

const reference = '00000000-0000-4000-8000-000000000001';
const userId = '00000000-0000-4000-8000-000000000002';
const ownerId = '00000000-0000-4000-8000-000000000003';
const otherId = '00000000-0000-4000-8000-000000000004';
const email = 'customer@example.invalid';
const origin = 'http://127.0.0.1:3000';
const input = { reference, userId, ownerId, revision: 3, event: 'arrive' as const };
const context = { kind: 'visit_request', requestMode: 'operational_visit_v1', workflow: { revision: 3 },
  protectedNoticeIntents: [{ revision: 3, event: 'arrive', template: 'customer_arrival_account', delivery: 'disabled' }] };
const row = { id: reference, user_id: userId, email, updated_at: '2026-12-10T14:00:00Z', intake_context: context };
const fakeMessage: DurableTransactionalEmail = {
  to: email, subject: 'Example', text: 'Example', operationKey: 'test-key', domainReference: 'test-key',
};

describe('saved local clock notice', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.settings.mockReturnValue({ visitId: reference, userId, ownerId, origin });
    mocks.row.mockResolvedValue({ data: row });
    mocks.getUser.mockResolvedValue({ data: { user: { id: userId, email, email_confirmed_at: 'now' } } });
    mocks.ledger.mockResolvedValue({ data: [] });
    const q = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
      maybeSingle: mocks.row, limit: mocks.ledger };
    mocks.db.mockReturnValue({ from: vi.fn().mockReturnValue(q), auth: { admin: { getUserById: mocks.getUser } } });
    mocks.send.mockResolvedValue('fake-id');
    mocks.fake.mockImplementation(async (_input, ports) => {
      await ports.readLedger(fakeMessage.operationKey);
      return await ports.sendFake(fakeMessage) ? 'simulated' : 'needs_review';
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it('delivers a saved booking notice only when its separate local switch is enabled', async () => {
    const booked = { ...input, event: 'booked' as const };
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_BOOKING_NOTICE_SIMULATION_ENABLED', '');
    expect(await simulateSavedOperationalBookingNotice(booked)).toBe('disabled');
    expect(mocks.db).not.toHaveBeenCalled();
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_BOOKING_NOTICE_SIMULATION_ENABLED', 'true');
    expect(await simulateSavedOperationalBookingNotice(booked)).toBe('needs_review');
    mocks.row.mockResolvedValue({ data: { ...row, intake_context: {
      ...context, protectedNoticeIntents: [{ revision: 3, event: 'booked', template: 'customer_confirmed', delivery: 'disabled' }],
    } } });
    expect(await simulateSavedOperationalBookingNotice(booked)).toBe('simulated');
    expect(mocks.fake.mock.calls[0][0]).toMatchObject({ expectedEvent: 'booked' });
    expect(mocks.fake.mock.calls[0][0]).not.toHaveProperty('clockMilestone');
  });

  it('checks its own local switch and rereads the canceled revision before delivery', async () => {
    const canceled = { ...input, event: 'canceled' as const };
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_CHANGE_NOTICE_SIMULATION_ENABLED', 'true');
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_CHANGE_ENABLED', '');
    expect(await simulateSavedOperationalChangeNotice(canceled)).toBe('disabled');
    expect(mocks.db).not.toHaveBeenCalled();
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_CHANGE_ENABLED', 'true');
    const canceledRow = { ...row, intake_context: {
      ...context, protectedNoticeIntents: [{ revision: 3, event: 'canceled', template: 'customer_canceled', delivery: 'disabled' }],
    } };
    mocks.row.mockResolvedValueOnce({ data: canceledRow }).mockResolvedValueOnce({ data: row });
    expect(await simulateSavedOperationalChangeNotice(canceled)).toBe('needs_review');
    expect(mocks.send).not.toHaveBeenCalled();
    mocks.row.mockResolvedValue({ data: canceledRow });
    expect(await simulateSavedOperationalChangeNotice(canceled)).toBe('simulated');
  });

  it('does not read a visit when settings are unavailable or identify a different account', async () => {
    expect(await simulateSavedOperationalClockNotice({ ...input, userId: otherId })).toBe('disabled');
    mocks.settings.mockReturnValue(null);
    expect(await simulateSavedOperationalClockNotice(input)).toBe('disabled');
    expect(mocks.db).not.toHaveBeenCalled();
  });

  it('checks the exact latest stage and the currently confirmed account before any simulation', async () => {
    expect(await simulateSavedOperationalClockNotice({ ...input, event: 'depart' })).toBe('needs_review');
    expect(await simulateSavedOperationalClockNotice({ ...input, revision: 2 })).toBe('needs_review');
    mocks.getUser.mockResolvedValue({ data: { user: { id: userId, email: 'mismatch@example.invalid', email_confirmed_at: 'now' } } });
    expect(await simulateSavedOperationalClockNotice(input)).toBe('needs_review');
    expect(mocks.fake).not.toHaveBeenCalled();
  });

  it('reads a bounded provider ledger and hands off only the revalidated saved notice', async () => {
    expect(await simulateSavedOperationalClockNotice(input)).toBe('simulated');
    expect(mocks.fake.mock.calls[0][0]).toEqual({ reference, context, savedEmail: email, accountEmail: email, siteUrl: origin, expectedEvent: input.event, clockMilestone: input.event });
    expect(mocks.ledger).toHaveBeenCalledExactlyOnceWith(2);
    expect(mocks.row).toHaveBeenCalledTimes(2);
    expect(mocks.getUser).toHaveBeenCalledTimes(2);
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(fakeMessage);
  });

  it('hands off a completion notice only for a readable saved receipt, even on the final recheck', async () => {
    const base = Date.parse('2026-12-09T15:00:00Z');
    const stamp = (minute: number) => new Date(base + minute * 60_000).toISOString();
    const slot = { start: stamp(-10), end: stamp(60), scope: 'Visit', revision: 2 };
    const bookingId = '00000000-0000-4000-8000-000000000005';
    const agreementId = '00000000-0000-4000-8000-000000000006';
    const offer = prepareTestMeteredOffer({ estimateMinutes: { travel: 8, work: 30 }, capMinutes: { travel: 10, work: 40 } }, slot);
    const agreement = snapshotTestMeteredConsent(offer, { agreementId, userId, consentedAt: slot.start });
    const completed: ReceiptRow = { ...row, visit_scheduled_start: slot.start, visit_scheduled_end: slot.end,
      visit_change_request: null, intake_context: {
        kind: 'visit_request', requestMode: 'operational_visit_v1', operationalBookingPaymentMode: 'no_charge',
        goals: slot.scope, workflow: { ...initialVisitWorkflow(slot.start), state: 'accepted', revision: 3 },
        timeSuggestion: { id: bookingId, start: slot.start, end: slot.end, date: '2026-12-09', time: '09:50', reply: 'works' },
        customerBookedSuggestionId: bookingId, billingApprovalRevision: 2,
        meteredBillingOffer: offer, meteredBillingConsentHistory: [agreement],
      },
    };
    let revision = 3;
    for (const [i, step] of (['depart', 'arrive', 'with_customer', 'checkout'] as const).entries()) {
      const planned = planOperationalVisitClock(completed, { step, revision, ...(step === 'checkout' ? { confirmCheckout: true } : {}) },
        ownerId, base + [0, 8, 9, 20][i] * 60_000);
      if (!planned) throw new Error('Invalid clock fixture: ' + step);
      completed.intake_context = planned.next;
      revision = planned.revision;
    }
    const checkout = { ...input, event: 'checkout', revision } as const;
    const broken = { ...completed, visit_scheduled_start: stamp(-5) };
    mocks.row.mockResolvedValueOnce({ data: broken });
    expect(await simulateSavedOperationalClockNotice(checkout)).toBe('needs_review');
    expect(mocks.fake).not.toHaveBeenCalled();
    mocks.row.mockResolvedValueOnce({ data: completed }).mockResolvedValueOnce({ data: broken });
    expect(await simulateSavedOperationalClockNotice(checkout)).toBe('needs_review');
    expect(mocks.send).not.toHaveBeenCalled();
    mocks.row.mockResolvedValue({ data: completed });
    expect(await simulateSavedOperationalClockNotice(checkout)).toBe('simulated');
    expect(mocks.fake).toHaveBeenLastCalledWith(expect.objectContaining({ expectedEvent: 'checkout', clockMilestone: 'checkout' }), expect.anything());
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(fakeMessage);
  });

  it('blocks revision, account, or configuration changes occurring during render', async () => {
    mocks.row.mockResolvedValueOnce({ data: row }).mockResolvedValueOnce({ data: {
      ...row, intake_context: { ...context, workflow: { revision: 4 } },
    } });
    expect(await simulateSavedOperationalClockNotice(input)).toBe('needs_review');
    mocks.row.mockResolvedValueOnce({ data: row }).mockResolvedValueOnce({ data: { ...row, updated_at: '2026-12-10T14:01:00Z' } });
    expect(await simulateSavedOperationalClockNotice(input)).toBe('needs_review');
    mocks.getUser.mockResolvedValueOnce({ data: { user: { id: userId, email, email_confirmed_at: 'now' } } })
      .mockResolvedValueOnce({ data: { user: { id: otherId, email, email_confirmed_at: 'now' } } });
    expect(await simulateSavedOperationalClockNotice(input)).toBe('needs_review');
    mocks.settings.mockReturnValueOnce({ visitId: reference, userId, ownerId, origin })
      .mockReturnValueOnce({ visitId: reference, userId, ownerId, origin: 'http://localhost:3000' });
    expect(await simulateSavedOperationalClockNotice(input)).toBe('needs_review');
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
