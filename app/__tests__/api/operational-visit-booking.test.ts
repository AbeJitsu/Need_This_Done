import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialVisitWorkflow } from '@/lib/visit-workflow';
import { readOperationalBookingAlternate, readOperationalBookingContext } from '@/lib/operational-visit-booking';
import { visitMeteredRates } from '@/lib/visit-pricing';

const owner = '10000000-0000-4000-8000-000000000001';
const customer = '10000000-0000-4000-8000-000000000002';
const reference = '10000000-0000-4000-8000-000000000003';
const email = 'customer@example.com';
const origin = 'https://needthisdone.com';
const url = `${origin}/api/visit-requests/operational/booking/${reference}`;
const params = { params: Promise.resolve({ reference }) };
const { verifyAdmin, verifyAuth, getSupabaseAdmin, checkVisitReservation, selectRow, write, equalities } = vi.hoisted(() => ({
  verifyAdmin: vi.fn(), verifyAuth: vi.fn(), getSupabaseAdmin: vi.fn(), checkVisitReservation: vi.fn(),
  selectRow: vi.fn(), write: vi.fn(), equalities: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin, verifyAuth }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin }));
vi.mock('@/lib/visit-reservation-check', () => ({ checkVisitReservation }));
vi.mock('@/lib/operational-visit-access', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/operational-visit-access')>(),
  operationalVisitAccessSettings: () => ({ ownerId: owner, origin }),
}));

import { GET, POST } from '@/app/api/visit-requests/operational/booking/[reference]/route';

const context = () => ({ kind: 'visit_request', requestMode: 'operational_visit_v1',
  workflow: initialVisitWorkflow('2026-01-01T00:00:00Z'), goals: 'Help tidy the kitchen.', estimatedMinutes: 50,
  unrelated: { preserved: true } });
const row = () => ({ id: reference, updated_at: '2026-01-01T00:00:00Z', intake_context: context(), email,
  user_id: customer, visit_scheduled_start: null, visit_scheduled_end: null, visit_change_request: null });
const proposed = { action: 'propose', revision: 0, date: '2026-01-08', time: '12:30',
  quotedTravelMinutes: 15, caps: { travel: 20, work: 75 } };
const action = (body: object, requestOrigin = origin) => POST(new Request(url, {
  method: 'POST', headers: { origin: requestOrigin, 'content-type': 'application/json' }, body: JSON.stringify(body),
}), params);
const accepted = (suggestionId: string) => ({ action: 'accept', revision: 1, suggestionId,
  termsVersion: visitMeteredRates.version, acceptNoChargeTerms: true });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED', 'true');
  vi.stubEnv('STRIPE_INVOICE_PROVIDER', 'disabled');
  vi.stubEnv('SKIP_EMAILS', 'true');
  vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
  verifyAdmin.mockResolvedValue({ user: { id: owner } });
  verifyAuth.mockResolvedValue({ user: { id: customer, email, email_confirmed_at: '2025-12-01' } });
  selectRow.mockResolvedValue({ data: row() });
  checkVisitReservation.mockResolvedValue({ ok: true, routeCheck: null });
  getSupabaseAdmin.mockImplementation(() => ({ from: () => {
    let writing = false;
    const query = { select: () => query, eq: (k: string, v: unknown) => { if (writing) equalities(k, v); return query; },
      is: () => query, update: (patch: unknown) => { writing = true; write(patch); return query; },
      maybeSingle: () => writing ? Promise.resolve({ data: { id: reference } }) : selectRow() };
    return query;
  } }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('ordinary visit booking', () => {
  it('is dark by default and denies cross-origin requests before auth or storage', async () => {
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED', '');
    expect((await action(proposed)).status).toBe(404);
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED', 'true');
    expect((await action(proposed, 'https://elsewhere.example')).status).toBe(404);
    expect(verifyAdmin).not.toHaveBeenCalled();
    expect(getSupabaseAdmin).not.toHaveBeenCalled();
  });

  it('saves a pinned owner proposal without reserving; only the linked verified account can see the terms', async () => {
    const response = await action(proposed);
    expect(response.status).toBe(200);
    const proposal = write.mock.calls[0][0].intake_context;
    expect(write.mock.calls[0][0]).not.toHaveProperty('visit_scheduled_start');
    expect(proposal).toMatchObject({ unrelated: { preserved: true }, workflow: { state: 'under_review', revision: 1 },
      protectedNoticeIntents: [{ event: 'quote_ready', delivery: 'disabled' }] });
    expect(equalities).toHaveBeenCalledWith('intake_context', JSON.stringify(row().intake_context));
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: proposal } });
    const get = () => GET(new Request(url), params);
    const current = await get();
    expect(current.status).toBe(200);
    expect(await current.json()).toMatchObject({ revision: 1, capMinutes: { travel: 20, work: 75 }, charge: 'disabled' });
    verifyAuth.mockResolvedValue({ user: { id: customer, email: 'other@example.com', email_confirmed_at: '2025-12-01' } });
    expect((await get()).status).toBe(404);
  });

  it('saves the linked customer’s alternate preference for the owner without reserving a slot', async () => {
    expect((await action(proposed)).status).toBe(200);
    const proposal = write.mock.calls[0][0].intake_context;
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: proposal } });
    const input = { action: 'decline', revision: 1, suggestionId: proposal.timeSuggestion.id };
    expect((await action({ ...input, alternate: { date: '2026-02-30', time: '13:00' } })).status).toBe(400);
    expect(write).toHaveBeenCalledTimes(1);
    const alternate = { date: '2026-01-09', time: '13:00' };
    const response = await action({ ...input, alternate });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ booked: false, revision: 2, alternateRequested: true, charge: 'disabled' });
    const saved = write.mock.calls[1][0];
    expect(saved).not.toHaveProperty('visit_scheduled_start');
    expect(saved).not.toHaveProperty('visit_scheduled_end');
    expect(saved.intake_context.protectedNoticeIntents).toEqual(proposal.protectedNoticeIntents);
    expect(checkVisitReservation).toHaveBeenCalledTimes(1);
    const readback = readOperationalBookingContext(saved.intake_context);
    if (!readback) throw new Error('Could not read the saved customer preference');
    expect(readOperationalBookingAlternate(readback)).toEqual(alternate);
    expect(readOperationalBookingAlternate({ ...readback,
      workflow: { ...readback.workflow, revision: readback.workflow.revision + 1 } })).toBeNull();
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: saved.intake_context } });
    expect((await action({ ...input, alternate })).status).toBe(409);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('atomically reserves only the current accepted proposal and saves the exact no-charge agreement', async () => {
    expect((await action(proposed)).status).toBe(200);
    const proposal = write.mock.calls[0][0].intake_context;
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: proposal } });
    const input = accepted(proposal.timeSuggestion.id);
    expect((await action({ ...input, acceptNoChargeTerms: false })).status).toBe(400);
    expect((await action({ ...input, revision: 0 })).status).toBe(409);
    const response = await action(input);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ booked: true, revision: 2, charge: 'disabled' });
    const saved = write.mock.calls[1][0];
    expect((Date.parse(saved.visit_scheduled_end) - Date.parse(saved.visit_scheduled_start)) / 60_000).toBe(75);
    expect(saved.intake_context).toMatchObject({ workflow: { state: 'accepted' },
      operationalBookingPaymentMode: 'no_charge', customerBookedSuggestionId: proposal.timeSuggestion.id, meteredBillingOffer: proposal.operationalBookingOffer.offer,
      meteredBillingConsentHistory: [{ userId: customer, approvalRevision: 1, startsAt: saved.visit_scheduled_start }],
      protectedNoticeIntents: [{ event: 'quote_ready' }, { event: 'booked', delivery: 'disabled' }] });
  });

  it('never reuses a drive estimate after the other reservation changes', async () => {
    expect((await action(proposed)).status).toBe(200);
    const proposal = write.mock.calls[0][0].intake_context;
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: proposal } });
    checkVisitReservation.mockResolvedValue({ ok: true, routeCheck: {
      neighborId: customer, start: '2026-01-08T19:00:00Z', end: '2026-01-08T20:00:00Z', driveMinutes: 30,
    } });
    expect((await action(accepted(proposal.timeSuggestion.id))).status).toBe(409);
    expect(write).toHaveBeenCalledTimes(1);
  });
});
