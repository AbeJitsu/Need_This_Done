import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';
import { existingVisitRehearsalEmail, existingVisitRehearsalMode } from '@/lib/existing-visit-rehearsal-guard.mjs';

const spies = vi.hoisted(() => {
  const get = vi.fn();
  const updateResult = vi.fn();
  const readFilters = { eq: vi.fn(), is: vi.fn(), maybeSingle: get };
  const writeFilters = { eq: vi.fn(), gt: vi.fn(), is: vi.fn(), select: vi.fn(), maybeSingle: updateResult };
  const update = vi.fn((_data: object) => writeFilters);
  const auth = vi.fn();
  const availability = vi.fn();
  const from = vi.fn(() => ({ select: () => readFilters, update }));
  return { get, updateResult, readFilters, writeFilters, auth, from, update, availability };
});
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: spies.auth, verifyAuth: spies.auth }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: spies.from }) }));

vi.mock('@/lib/visit-reservation-check', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/visit-reservation-check')>(), checkVisitReservation: spies.availability,
}));

import { buildVisitTimeSuggestion } from '@/lib/visit-time-suggestion';
import { buildVisitWindow } from '@/lib/visit-scheduling';
import { POST as decide } from '@/app/api/visit-requests/existing-rehearsal/decide/route';
import { POST } from '@/app/api/visit-requests/existing-rehearsal/review/route';

const host = 'calmer-commit.vercel.app';
const preview = 'https://' + host;
const owner = '00000000-0000-4000-8000-000000000001';
const visit = '00000000-0000-4000-8000-000000000002';
const customer = '00000000-0000-4000-8000-000000000003';
const fixture = { id: visit, service: 'visit-request', email: existingVisitRehearsalEmail, user_id: customer,
  updated_at: '2026-12-06T12:00:00Z', visit_scheduled_start: null, visit_scheduled_end: null, visit_change_request: null,
  intake_context: { kind: 'visit_request', requestMode: existingVisitRehearsalMode,
    workflow: { state: 'received', revision: 0, events: [] }, goals: 'Fictional detail' } };
const make = (payload: object = { action: 'review', revision: 0 }, origin = preview) =>
  new Request(preview + '/api/visit-requests/existing-rehearsal/review', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });

beforeEach(() => {
  vi.clearAllMocks();
  spies.readFilters.eq.mockReturnValue(spies.readFilters);
  spies.readFilters.is.mockReturnValue(spies.readFilters);
  spies.writeFilters.eq.mockReturnValue(spies.writeFilters);
  spies.writeFilters.gt.mockReturnValue(spies.writeFilters);
  spies.writeFilters.is.mockReturnValue(spies.writeFilters);
  spies.writeFilters.select.mockReturnValue(spies.writeFilters);
  spies.get.mockResolvedValue({ data: fixture, error: null });
  spies.updateResult.mockResolvedValue({ data: { id: visit }, error: null });
  spies.auth.mockResolvedValue({ user: { id: owner } });
  spies.availability.mockResolvedValue({ ok: true, routeCheck: null });
  const env = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feature/calmer-home-services-2026-12-04',
    VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40), VERCEL_URL: host, VERCEL_BRANCH_URL: 'branch.vercel.app',
    VERCEL_PROJECT_PRODUCTION_URL: 'calmer.vercel.app', NEXT_PUBLIC_SITE_URL: preview,
    NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
    CALMER_EXISTING_REHEARSAL_GIT_SHA: 'a'.repeat(40), CALMER_EXISTING_REHEARSAL_PREVIEW_HOST: host,
    CALMER_EXISTING_REHEARSAL_OWNER_ID: owner, CALMER_EXISTING_REHEARSAL_VISIT_ID: visit,
    CALMER_EXISTING_REHEARSAL_CUSTOMER_ID: customer, CALMER_EXISTING_REHEARSAL_WRITE_ENABLED: 'true',
    TRANSACTIONAL_RESEND_PROVIDER: 'disabled', PROSPECTING_RESEND_PROVIDER: 'disabled',
    STRIPE_INVOICE_PROVIDER: 'disabled', CALENDAR_PROVIDER: 'disabled', SKIP_EMAILS: 'true', SKIP_CACHE: 'true' };
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
});
afterEach(() => vi.unstubAllEnvs());

it('returns without touching auth or data when off, on production, cross-origin, or given a caller-selected record', async () => {
  vi.stubEnv('CALMER_EXISTING_REHEARSAL_WRITE_ENABLED', '');
  expect((await POST(make())).status).toBe(404);
  vi.stubEnv('CALMER_EXISTING_REHEARSAL_WRITE_ENABLED', 'true');
  vi.stubEnv('VERCEL_ENV', 'production');
  expect((await POST(make())).status).toBe(404);
  vi.stubEnv('VERCEL_ENV', 'preview');
  expect((await POST(make(undefined, 'https://example.invalid'))).status).toBe(404);
  expect((await POST(make({ action: 'review', revision: 0, id: visit }))).status).toBe(400);
  expect(spies.auth).not.toHaveBeenCalled();
  expect(spies.from).not.toHaveBeenCalled();
});

it('prevents other accounts and stale revisions from reaching the update', async () => {
  spies.auth.mockResolvedValueOnce({ user: { id: customer } });
  expect((await POST(make())).status).toBe(404);
  expect(spies.from).not.toHaveBeenCalled();
  expect((await POST(make({ action: 'review', revision: 1 }))).status).toBe(409);
  expect(spies.update).not.toHaveBeenCalled();
});

it('updates only the matching fictional row and rejects a lost revision race', async () => {
  const result = await POST(make());
  expect(result.status).toBe(200);
  expect(result.headers.get('cache-control')).toBe('private, no-store');
  expect(await result.json()).toEqual({ state: 'under_review', revision: 1, testMode: true });
  expect(spies.update).toHaveBeenCalledExactlyOnceWith({ intake_context: {
    ...fixture.intake_context, workflow: { state: 'under_review', revision: 1, events: [
      { state: 'under_review', at: expect.any(String), actor: owner, action: 'review' },
    ] },
  } });
  for (const [column, value] of [['id', visit], ['email', fixture.email], ['user_id', customer],
    ['updated_at', fixture.updated_at], ['intake_context->workflow->>revision', '0']]) {
    expect(spies.writeFilters.eq).toHaveBeenCalledWith(column, value);
  }
  spies.updateResult.mockResolvedValueOnce({ data: null, error: null });
  expect((await POST(make())).status).toBe(409);
});

it('saves the priced proposal without reserving the slot or making any payment change', async () => {
  const date = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
  const pending = { ...fixture, intake_context: { ...fixture.intake_context, estimatedMinutes: 30,
    workflow: { state: 'under_review', revision: 1, events: [] } } };
  spies.get.mockResolvedValue({ data: pending, error: null });
  const proposal = { action: 'propose', revision: 1, date, time: '10:00',
    quotedTravelMinutes: 15, driveMinutes: 25 };
  expect((await POST(make({ ...proposal, time: '02:00' }))).status).toBe(400);
  expect(spies.update).not.toHaveBeenCalled();
  spies.availability.mockResolvedValueOnce({ ok: false, status: 409, error: 'Private conflict details are not returned.' });
  const unavailable = await POST(make(proposal));
  expect(unavailable.status).toBe(409);
  expect(await unavailable.json()).toEqual({ reason: 'slot_unavailable', slot: 'not_available', error: 'Choose another day for this test quote.' });
  expect(spies.update).not.toHaveBeenCalled();
  expect(spies.availability).toHaveBeenCalledWith(expect.anything(), {
    reference: visit, date, window: expect.objectContaining({ start: expect.any(String), end: expect.any(String) }),
    now: expect.any(Number), suggesting: true,
  });
  const result = await POST(make(proposal));
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ state: 'under_review', revision: 2, proposed: true, testMode: true });
  expect(spies.update).toHaveBeenCalledExactlyOnceWith({ intake_context: {
    ...pending.intake_context, workflow: { state: 'under_review', revision: 2, events: [] },
    protectedNoticeIntents: [{ revision: 2, event: 'quote_ready', template: 'customer_quote_ready', delivery: 'disabled' }],
    timeSuggestion: { id: expect.any(String), date, time: '10:00', start: expect.any(String), end: expect.any(String),
      driveMinutes: 25, priceEstimate: { rateVersion: 'visit-travel-work-v2', travelMinutes: 15, workMinutes: 30,
        travelCents: 1500, workCents: 3000 } },
  } });
  expect(spies.writeFilters.eq).toHaveBeenCalledWith('intake_context->workflow->>state', 'under_review');
  expect(spies.writeFilters.is).toHaveBeenCalledWith('visit_scheduled_start', null);
});

function decisionFixture() {
  const date = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
  const time = '10:00';
  const window = buildVisitWindow(date, time, 60, Date.now())!;
  const suggestionId = '00000000-0000-4000-8000-000000000004';
  const timeSuggestion = buildVisitTimeSuggestion({ id: suggestionId, date, time, ...window }, { travel: 15, work: 30 });
  const pending = { ...fixture, visit_scheduled_start: null, visit_scheduled_end: null, visit_change_request: null,
    intake_context: { ...fixture.intake_context, timeSuggestion, estimatedMinutes: 30,
      workflow: { state: 'under_review', revision: 2, events: [] } } };
  spies.auth.mockResolvedValue({ user: { id: customer } });
  spies.get.mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: pending, error: null });
  const request = (action: string) => new Request(preview + '/api/visit-requests/existing-rehearsal/decide', {
    method: 'POST', headers: { origin: preview, 'content-type': 'application/json' },
    body: JSON.stringify({ action, revision: 2, suggestionId }),
  });
  return { request, date, window, suggestionId };
}

it('declines without a calendar check, reservation or billing change', async () => {
  const { request } = decisionFixture();
  const result = await decide(request('decline'));
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ booked: false, reply: 'different', revision: 3, testMode: true });
  expect(spies.availability).not.toHaveBeenCalled();
  expect(spies.update).toHaveBeenCalledOnce();
  expect(Object.keys(spies.update.mock.calls[0][0])).toEqual(['intake_context']);
  expect(spies.update.mock.calls[0][0]).toMatchObject({ intake_context: {
    timeSuggestion: { reply: 'different' }, workflow: { state: 'under_review', revision: 3 },
  } });
});

it('reserves the test slot and marks the accepted quote in the same qualified update', async () => {
  const { request, date, window, suggestionId } = decisionFixture();
  spies.availability.mockResolvedValueOnce({ ok: true, routeCheck: null });
  const result = await decide(request('book'));
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ booked: true, reply: 'works', revision: 3, testMode: true });
  expect(spies.availability).toHaveBeenCalledWith(expect.anything(), { reference: visit, date, window, now: expect.any(Number) });
  expect(spies.update.mock.calls[0][0]).toMatchObject({ visit_scheduled_start: window.start, visit_scheduled_end: window.end,
    visit_route_check: null, intake_context: { customerBookedSuggestionId: suggestionId,
      workflow: { state: 'accepted', revision: 3 } } });
  expect(spies.writeFilters.eq).toHaveBeenCalledWith('intake_context->timeSuggestion->>id', suggestionId);
  expect(spies.writeFilters.eq).toHaveBeenCalledWith('updated_at', fixture.updated_at);
});

it('keeps an unavailable slot unbooked, and a database race answers as unavailable', async () => {
  const first = decisionFixture();
  spies.availability.mockResolvedValueOnce({ ok: false, status: 409 });
  const taken = await decide(first.request('book'));
  expect(taken.status).toBe(409);
  expect(await taken.json()).toMatchObject({ reason: 'slot_unavailable' });
  expect(spies.update).not.toHaveBeenCalled();
  const second = decisionFixture();
  spies.availability.mockResolvedValueOnce({ ok: true, routeCheck: null });
  spies.updateResult.mockResolvedValueOnce({ data: null, error: { code: '23P01' } });
  const race = await decide(second.request('book'));
  expect(race.status).toBe(409);
  expect(await race.json()).toMatchObject({ reason: 'slot_unavailable' });
});

it('records only a pending change for the linked future booking and does not replace it', async () => {
  const date = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
  const time = '10:00';
  const window = buildVisitWindow(date, time, 60, Date.now())!;
  const id = '00000000-0000-4000-8000-000000000004';
  const proposal = buildVisitTimeSuggestion({ id, date, time, ...window }, { travel: 15, work: 30 })!;
  const booked = { ...fixture, visit_scheduled_start: window.start, visit_scheduled_end: window.end,
    intake_context: { ...fixture.intake_context, timeSuggestion: { ...proposal, reply: 'works' }, customerBookedSuggestionId: id,
      workflow: { state: 'accepted', revision: 5, events: [] } } };
  spies.auth.mockResolvedValue({ user: { id: customer } });
  const request = (kind: string, revision = 5) => new Request(preview + '/api/visit-requests/existing-rehearsal/decide', {
    method: 'POST', headers: { origin: preview, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'request_change', revision, kind }),
  });
  const load = (row: object) => spies.get.mockResolvedValueOnce({ data: null, error: null })
    .mockResolvedValueOnce({ data: row, error: null });
  load(booked);
  const saved = await decide(request('reschedule'));
  expect(saved.status).toBe(201);
  expect(await saved.json()).toEqual({ pending: 'reschedule', testMode: true });
  expect(spies.update).toHaveBeenCalledExactlyOnceWith({ visit_change_request: {
    kind: 'reschedule', id: expect.any(String), requestedAt: expect.any(String),
  } });
  expect(spies.writeFilters.eq).toHaveBeenCalledWith('visit_scheduled_start', window.start);
  expect(spies.writeFilters.gt).toHaveBeenCalledWith('visit_scheduled_start', expect.any(String));
  expect(spies.availability).not.toHaveBeenCalled();

  const pending = { ...booked, visit_change_request: { id, kind: 'reschedule', requestedAt: new Date().toISOString() } };
  load(pending);
  expect((await decide(request('reschedule'))).status).toBe(200);
  load(pending);
  expect((await decide(request('cancel'))).status).toBe(409);
  load(booked);
  expect((await decide(request('cancel', 4))).status).toBe(409);
  load({ ...booked, intake_context: { ...booked.intake_context, meteredBillingOffer: {} } });
  expect((await decide(request('cancel'))).status).toBe(409);
  expect(spies.update).toHaveBeenCalledTimes(1);
});
