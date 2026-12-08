import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { getAdminClient } from '@/__tests__/lib/db-security-helpers';
import { existingVisitRehearsalEmail, existingVisitRehearsalMode } from '@/lib/existing-visit-rehearsal-guard.mjs';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';
import { formatVisitStart } from '@/lib/visit-scheduling';
import { prepareProtectedVisitNotice, simulateProtectedVisitNotice, simulateSavedProtectedVisitNotices } from '@/lib/protected-visit-notice-delivery';
import { readVisitV2SimulatedReceipt, recordVisitV2SimulatedReceipt } from '@/lib/visit-v2-disposable-settlement-ledger';
import { matchingTestMeteredConsent, readTestMeteredOffer, savedTestVisitMeter } from '@/lib/visit-billing-consent';
import { readVisitMeter } from '@/lib/visit-meter';
import { buildTestMeteredCheckout } from '@/lib/visit-test-receipt';
import { prepareVisitV2CheckoutHandoff } from '@/lib/visit-v2-checkout-handoff';
import { prepareVisitV2SimulatedSettlement } from '@/lib/visit-v2-simulated-receipt';

const { getSupabaseAdmin, verifyAdmin, verifyAuth } = vi.hoisted(() => ({
  getSupabaseAdmin: vi.fn(), verifyAdmin: vi.fn(), verifyAuth: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin }));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin, verifyAuth }));

import { GET as notificationPreview } from '@/app/api/visit-requests/existing-rehearsal/notification-preview/route';
import { GET as receipt } from '@/app/api/visit-requests/existing-rehearsal/route';
import { POST as review } from '@/app/api/visit-requests/existing-rehearsal/review/route';
import { POST as intake } from '@/app/api/visit-requests/existing-rehearsal/intake/route';
import { POST as feedback } from '@/app/api/visit-requests/existing-rehearsal/feedback/route';
import { POST as meter } from '@/app/api/visit-requests/existing-rehearsal/meter/route';
import { POST as consent } from '@/app/api/visit-requests/existing-rehearsal/consent/route';
import { POST as decide } from '@/app/api/visit-requests/existing-rehearsal/decide/route';

const host = 'calmer-exact-rehearsal.vercel.app';
const origin = 'https://' + host;
const route = origin + '/api/visit-requests/existing-rehearsal';
const post = (suffix: string, body: object) => new Request(route + '/' + suffix, {
  method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body),
});

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

it.each(['completed', 'no_answer', 'change_requested', 'rescheduled', 'declined_by_owner'])('joins the protected fictional visit through %s on disposable Supabase', async outcome => {
  // Capture and verify the actual transport before stubbing the configuration
  // guard's preview metadata. Route auth is simulated; all queries are real.
  expect(process.env.ENV_TARGET).toBe('local');
  expect(process.env.NEXT_PUBLIC_SUPABASE_URL).toBe('http://127.0.0.1:54321');
  const db = getAdminClient();
  getSupabaseAdmin.mockReturnValue(db);
  const reference = randomUUID();
  const busyFixture = randomUUID();
  const customer = await db.auth.admin.createUser({
    email: existingVisitRehearsalEmail, password: randomUUID() + 'A1!', email_confirm: true,
  });
  expect(customer.error).toBeNull();
  const linked = customer.data.user!;
  let operatorId: string | undefined;
  try {
    const owner = await db.auth.admin.createUser({
      email: 'owner-' + reference + '@example.invalid', password: randomUUID() + 'A1!', email_confirm: true,
    });
    expect(owner.error).toBeNull();
    operatorId = owner.data.user!.id;
    expect((await db.from('user_roles').upsert({ user_id: operatorId, role: 'admin' })).error).toBeNull();
    const env = {
      VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feature/calmer-home-services-2026-12-04',
      VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40), VERCEL_URL: host, VERCEL_BRANCH_URL: 'moving-branch.vercel.app',
      VERCEL_PROJECT_PRODUCTION_URL: 'calmer.vercel.app', NEXT_PUBLIC_SITE_URL: origin,
      NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL, CALMER_EXISTING_REHEARSAL_GIT_SHA: 'a'.repeat(40),
      CALMER_EXISTING_REHEARSAL_PREVIEW_HOST: host, CALMER_EXISTING_REHEARSAL_OWNER_ID: operatorId,
      CALMER_EXISTING_REHEARSAL_VISIT_ID: reference, CALMER_EXISTING_REHEARSAL_CUSTOMER_ID: linked.id,
      CALMER_EXISTING_REHEARSAL_READ_ENABLED: 'true', CALMER_EXISTING_REHEARSAL_WRITE_ENABLED: 'true',
      TRANSACTIONAL_RESEND_PROVIDER: 'disabled', PROSPECTING_RESEND_PROVIDER: 'disabled',
      STRIPE_INVOICE_PROVIDER: 'disabled', CALENDAR_PROVIDER: 'disabled', SKIP_EMAILS: 'true', SKIP_CACHE: 'true',
      VISIT_REQUEST_TEST_MODE: 'false', VISIT_REQUEST_ONLY_REHEARSAL: 'false',
      VISIT_BILLING_CONSENT_TEST_MODE: 'false', VISIT_METERED_CONSENT_TEST_MODE: 'false',
    };
    Object.entries(env).forEach(([key, value]) => vi.stubEnv(key, value));
    verifyAdmin.mockResolvedValue({ user: owner.data.user });
    verifyAuth.mockResolvedValue({ user: { id: randomUUID() } });
    expect((await receipt(new Request(route))).status).toBe(404);

    const newRequest = () => new Request(route + '/intake', { method: 'POST', headers: { origin } });
    expect((await intake(newRequest())).status).toBe(404);
    verifyAuth.mockResolvedValue({ user: linked });
    expect((await receipt(new Request(route))).status).toBe(404);
    expect((await intake(post('intake', { reference }))).status).toBe(400);

    // A pin collision must fail without replacing the pre-existing row.
    if (outcome === 'completed') {
      expect((await db.from('projects').insert({
        id: reference, service: 'visit-request', name: 'Unrelated fictional row', email: 'other-fixture@example.invalid',
        message: 'Do not overwrite this fixture',
      })).error).toBeNull();
      expect((await intake(newRequest())).status).toBe(409);
      const untouched = await db.from('projects').select('email,message').eq('id', reference).single();
      expect(untouched.data).toEqual({ email: 'other-fixture@example.invalid', message: 'Do not overwrite this fixture' });
      expect((await db.from('projects').delete().eq('id', reference)).error).toBeNull();
    }

    const sent = await Promise.all([intake(newRequest()), intake(newRequest())]);
    expect(sent.map(response => response.status).sort()).toEqual([200, 201]);
    for (const response of sent) expect(await response.json()).toEqual({ reference, testMode: true });
    const initial = await db.from('projects').select('email,user_id,visit_claim_digest,visit_scheduled_start,intake_context')
      .eq('id', reference).single();
    expect(initial.error).toBeNull();
    expect(initial.data).toMatchObject({ email: existingVisitRehearsalEmail, user_id: linked.id,
      visit_claim_digest: null, visit_scheduled_start: null,
      intake_context: { requestMode: existingVisitRehearsalMode, phone: null, serviceAddress: null,
        workflow: { state: 'received', revision: 0 } } });
    expect(initial.data?.intake_context).not.toHaveProperty('tracking');

    expect(await (await receipt(new Request(route))).json()).toEqual({ reference, state: 'received', revision: 0, testMode: true });
    verifyAuth.mockResolvedValue({ user: owner.data.user });
    expect(await (await receipt(new Request(route))).json()).toEqual({ reference, state: 'received', revision: 0, testMode: true,
      requestSummary: { goal: 'Organize one fictional shelf', estimatedMinutes: 30 },
      history: [{ kind: 'request_received', at: expect.any(String) }] });
    verifyAuth.mockResolvedValue({ user: linked });
    expect((await review(post('review', { action: 'review', revision: 0 }))).status).toBe(200);
    expect((await intake(newRequest())).status).toBe(200);
    const date = new Date(Date.now() + 28 * 86_400_000).toISOString().slice(0, 10);
    const proposed = { action: 'propose', date, time: '10:00', quotedTravelMinutes: 15 };
    if (outcome === 'completed') {
      const preview = new Request(route + '/notification-preview');
      verifyAdmin.mockResolvedValueOnce({ user: linked });
      expect((await notificationPreview(preview)).status).toBe(404);
      const beforeQuote = await notificationPreview(preview);
      expect(await beforeQuote.json()).toEqual({ preview: null, revision: 1, noticeCount: 1, noticeEvents: [{ revision: 0, event: 'received' }], testMode: true });
      expect((await db.from('projects').insert({ id: busyFixture, service: 'visit-request', name: 'Fictional reserved slot',
        email: 'busy-fixture@example.invalid', message: 'Keep this slot intact',
        visit_scheduled_start: date + 'T15:00:00.000Z', visit_scheduled_end: date + 'T16:00:00.000Z' })).error).toBeNull();
      const occupied = await review(post('review', { ...proposed, revision: 1 }));
      expect(occupied.status).toBe(409);
      expect(await occupied.json()).toEqual({ reason: 'slot_unavailable', slot: 'overlap', error: 'Choose another day for this test quote.' });
      expect(await (await receipt(new Request(route))).json()).toEqual({ reference, state: 'under_review', revision: 1, testMode: true });
      expect((await db.from('projects').delete().eq('id', busyFixture)).error).toBeNull();
    }
    const checked = await review(post('review', { ...proposed, revision: 1, checkOnly: true }));
    expect(checked.status).toBe(200);
    expect(await checked.json()).toEqual({ checked: true, revision: 1, testMode: true });
    expect(await (await receipt(new Request(route))).json()).toEqual({ reference, state: 'under_review', revision: 1, testMode: true });
    expect((await review(post('review', { ...proposed, revision: 1 }))).status).toBe(200);
    const first = await (await receipt(new Request(route))).json();
    expect(first).toEqual({ reference, state: 'under_review', revision: 2, testMode: true,
      quote: { id: expect.any(String), start: expect.any(String), travelMinutes: 15, workMinutes: 30,
        travelCents: 1500, workCents: 3000 } });
    expect(formatVisitStart(first.quote.start)).toContain('10:00');
    if (outcome === 'completed') {
      const preview = await notificationPreview(new Request(route + '/notification-preview'));
      expect(preview.status).toBe(200);
      const body = await preview.json();
      expect(body).toMatchObject({ revision: 2, noticeCount: 2, testMode: true, preview: {
        subject: '[Test] Your visit quote is ready', action: { path: '/my-visits' },
      } });
      expect(body.noticeEvents).toEqual([{ revision: 0, event: 'received' }, { revision: 2, event: 'quote_ready' }]);
      expect(body.preview.layout).toContain('Content-Security-Policy');
      expect(body.preview.layout).toContain('href="#"');
      expect(body.preview.layout).not.toContain('/my-visits');
      expect(JSON.stringify(body)).not.toContain(existingVisitRehearsalEmail);
    }
    if (outcome === 'declined_by_owner') {
      const close = { action: 'decline_request', revision: 2 };
      verifyAdmin.mockResolvedValueOnce({ user: linked });
      expect((await review(post('review', close))).status).toBe(404);
      expect((await review(post('review', { ...close, revision: 1 }))).status).toBe(409);
      const declinedByOwner = await review(post('review', close));
      expect(declinedByOwner.status).toBe(200);
      expect(await declinedByOwner.json()).toEqual({ state: 'declined', revision: 3, testMode: true });
      expect(await (await receipt(new Request(route))).json()).toEqual({ reference, state: 'declined', revision: 3, testMode: true });
      expect((await decide(post('decide', { action: 'book', revision: 3, suggestionId: first.quote.id }))).status).toBe(409);
      expect((await review(post('review', { ...close, revision: 3 }))).status).toBe(409);
      const closedRow = await db.from('projects').select('visit_scheduled_start,intake_context').eq('id', reference).single();
      expect(closedRow.error).toBeNull();
      expect(closedRow.data?.visit_scheduled_start).toBeNull();
      expect(closedRow.data?.intake_context.workflow.events.at(-1)).toMatchObject({ action: 'decline', state: 'declined', actor: owner.data.user.id });
      return;
    }

    expect((await decide(post('decide', { action: 'decline', revision: 2, suggestionId: first.quote.id }))).status).toBe(200);
    expect(await (await receipt(new Request(route))).json()).toEqual({ reference, state: 'under_review',
      revision: 3, testMode: true, decision: { status: 'declined' } });
    const declined = await db.from('projects').select('visit_scheduled_start,visit_scheduled_end').eq('id', reference).single();
    expect(declined.error).toBeNull();
    expect(declined.data).toEqual({ visit_scheduled_start: null, visit_scheduled_end: null });

    expect((await review(post('review', { ...proposed, time: '11:00', revision: 3 }))).status).toBe(200);
    const latest = await (await receipt(new Request(route))).json();
    expect(latest.quote.id).not.toBe(first.quote.id);
    const choice = { action: 'book', revision: 4, suggestionId: latest.quote.id };
    expect((await decide(post('decide', { ...choice, suggestionId: first.quote.id }))).status).toBe(409);
    const booked = await decide(post('decide', choice));
    expect(booked.status).toBe(200);
    expect(await booked.json()).toEqual({ booked: true, reply: 'works', revision: 5, testMode: true });
    expect((await decide(post('decide', choice))).status).toBe(409);
    const confirmed = { reference, state: 'accepted', revision: 5, testMode: true,
      decision: { status: 'booked', start: latest.quote.start } };
    expect(await (await receipt(new Request(route))).json()).toEqual({ ...confirmed, requestChange: { pending: null } });
    if (outcome === 'rescheduled') {
      const change = { action: 'request_change', kind: 'reschedule' };
      const replacement = { action: 'offer_replacement', date, time: '13:00', quotedTravelMinutes: 20 };
      const beforeRequest = await review(post('review', { ...replacement, revision: 5 }));
      expect(beforeRequest.status).toBe(409);
      const requested = await decide(post('decide', { ...change, revision: 5 }));
      expect(requested.status).toBe(201);
      const checkedReplacement = await review(post('review', { ...replacement, revision: 5, checkOnly: true }));
      expect(await checkedReplacement.json()).toEqual({ checked: true, revision: 5, testMode: true });
      expect(await (await receipt(new Request(route))).json()).toEqual({ ...confirmed, requestChange: { pending: 'reschedule' } });
      const offered = await review(post('review', { ...replacement, revision: 5 }));
      expect(await offered.json()).toEqual({ state: 'accepted', revision: 6, replacementOffered: true, testMode: true });
      const pending = await (await receipt(new Request(route))).json();
      expect(pending).toEqual({ ...confirmed, revision: 6, requestChange: { pending: 'reschedule' },
        replacementQuote: { id: expect.any(String), start: expect.any(String), travelMinutes: 20, workMinutes: 30,
          travelCents: 2000, workCents: 3000 } });
      verifyAuth.mockResolvedValue({ user: owner.data.user });
      expect(await (await receipt(new Request(route))).json()).toMatchObject({ ...pending, history: expect.any(Array) });
      const offeredPreview = await notificationPreview(new Request(route + '/notification-preview'));
      expect(offeredPreview.status).toBe(200);
      expect(await offeredPreview.json()).toMatchObject({ revision: 6, preview: {
        action: { label: 'Review the new time', path: '/my-visits' },
      } });
      verifyAuth.mockResolvedValue({ user: linked });
      const stale = await decide(post('decide', { action: 'accept_replacement', revision: 5, suggestionId: pending.replacementQuote.id }));
      expect(stale.status).toBe(409);
      const declinedReplacement = await decide(post('decide', { action: 'decline_replacement', revision: 6, suggestionId: pending.replacementQuote.id }));
      expect(await declinedReplacement.json()).toEqual({ replacement: 'declined', revision: 7, testMode: true });
      expect(await (await receipt(new Request(route))).json()).toEqual({ ...confirmed, revision: 7, requestChange: { pending: null } });
      const requestedAgain = await decide(post('decide', { ...change, revision: 7 }));
      expect(requestedAgain.status).toBe(201);
      const offeredAgain = await review(post('review', { ...replacement, revision: 7 }));
      expect(offeredAgain.status).toBe(200);
      const active = await (await receipt(new Request(route))).json();
      const accept = { action: 'accept_replacement', revision: 8 };
      const outdatedQuote = await decide(post('decide', { ...accept, suggestionId: pending.replacementQuote.id }));
      expect(outdatedQuote.status).toBe(409);
      const moved = await decide(post('decide', { ...accept, suggestionId: active.replacementQuote.id }));
      expect(await moved.json()).toEqual({ replacement: 'accepted', revision: 9, testMode: true });
      const movedReceipt = { ...confirmed, revision: 9, decision: { status: 'booked', start: active.replacementQuote.start },
        requestChange: { pending: null } };
      expect(await (await receipt(new Request(route))).json()).toEqual(movedReceipt);
      verifyAuth.mockResolvedValue({ user: owner.data.user });
      expect(await (await receipt(new Request(route))).json()).toMatchObject({ ...movedReceipt, history: expect.any(Array) });
      const movedPreview = await notificationPreview(new Request(route + '/notification-preview'));
      expect(movedPreview.status).toBe(200);
      expect(await movedPreview.json()).toMatchObject({ revision: 9, preview: {
        subject: '[Test] Your visit time changed', action: { label: 'See the new time', path: '/my-visits' },
      } });
      const stored = await db.from('projects').select('visit_scheduled_start,visit_change_request,intake_context').eq('id', reference).single();
      expect(stored.error).toBeNull();
      expect(Date.parse(stored.data!.visit_scheduled_start)).toBe(Date.parse(active.replacementQuote.start));
      expect(stored.data).toMatchObject({ visit_change_request: null, intake_context: {
        customerBookedSuggestionId: active.replacementQuote.id, protectedReplacement: null,
      } });
      const termsAfterMove = await review(post('review', { action: 'offer_terms', revision: 9, caps: { travel: 20, work: 45 } }));
      expect(termsAfterMove.status).toBe(200);
      return;
    }
    if (outcome === 'change_requested') {
      const change = { action: 'request_change', revision: 5, kind: 'cancel' };
      const saved = await decide(post('decide', change));
      expect(saved.status).toBe(201);
      expect(await saved.json()).toEqual({ pending: 'cancel', testMode: true });
      expect((await decide(post('decide', change))).status).toBe(200);
      const readback = { ...confirmed, requestChange: { pending: 'cancel' } };
      expect(await (await receipt(new Request(route))).json()).toEqual(readback);
      verifyAuth.mockResolvedValue({ user: owner.data.user });
      expect(await (await receipt(new Request(route))).json()).toMatchObject({ ...readback, history: expect.any(Array) });
      expect((await review(post('review', { action: 'offer_terms', revision: 5, caps: { travel: 20, work: 45 } }))).status).toBe(409);
      const original = await db.from('projects').select('visit_scheduled_start,visit_scheduled_end,visit_change_request')
        .eq('id', reference).single();
      expect(original.error).toBeNull();
      expect(Date.parse(original.data!.visit_scheduled_start)).toBe(Date.parse(latest.quote.start));
      expect(original.data?.visit_scheduled_end).toBeTruthy();
      expect(original.data?.visit_change_request).toMatchObject({ kind: 'cancel' });

      const resolve = { action: 'resolve_change', revision: 5, kind: 'cancel' };
      expect((await review(post('review', { ...resolve, kind: 'reschedule', resolution: 'cancel_booking' }))).status).toBe(409);
      const kept = await review(post('review', { ...resolve, resolution: 'keep_booking' }));
      expect(kept.status).toBe(200);
      expect(await kept.json()).toEqual({ state: 'accepted', revision: 6, resolved: 'kept', testMode: true });
      expect(await (await receipt(new Request(route))).json()).toMatchObject({ ...confirmed, revision: 6, requestChange: { pending: null }, history: expect.any(Array) });
      verifyAuth.mockResolvedValue({ user: linked });
      const requestedAgain = await decide(post('decide', { ...change, revision: 6 }));
      expect(requestedAgain.status).toBe(201);
      expect((await review(post('review', { ...resolve, resolution: 'cancel_booking' }))).status).toBe(409);
      const canceled = await review(post('review', { ...resolve, revision: 6, resolution: 'cancel_booking' }));
      expect(canceled.status).toBe(200);
      expect(await canceled.json()).toEqual({ state: 'canceled', revision: 7, resolved: 'canceled', testMode: true });
      const canceledReceipt = { reference, state: 'canceled', revision: 7, testMode: true };
      expect(await (await receipt(new Request(route))).json()).toEqual(canceledReceipt);
      verifyAuth.mockResolvedValue({ user: owner.data.user });
      expect(await (await receipt(new Request(route))).json()).toMatchObject({ ...canceledReceipt, history: expect.any(Array) });
      const released = await db.from('projects').select('visit_scheduled_start,visit_scheduled_end,visit_change_request,visit_route_check')
        .eq('id', reference).single();
      expect(released.error).toBeNull();
      expect(released.data).toEqual({ visit_scheduled_start: null, visit_scheduled_end: null, visit_change_request: null, visit_route_check: null });
      const actions = await db.from('provider_operations').select('id').like('idempotency_key', '%' + reference + '%');
      expect(actions.error).toBeNull();
      expect(actions.data).toEqual([]);
      return;
    }
    verifyAuth.mockResolvedValue({ user: owner.data.user });
    expect(await (await receipt(new Request(route))).json()).toMatchObject({ ...confirmed, requestChange: { pending: null }, history: expect.any(Array) });

    const terms = { action: 'offer_terms', revision: 5, caps: { travel: 20, work: 45 } };
    expect((await review(post('review', { ...terms, caps: { travel: 14, work: 45 } }))).status).toBe(400);
    const offered = await review(post('review', terms));
    expect(offered.status).toBe(200);
    expect(await offered.json()).toEqual({ state: 'accepted', revision: 6, offered: true, testMode: true });
    expect((await review(post('review', { ...terms, revision: 6 }))).status).toBe(409);
    expect(await (await receipt(new Request(route))).json()).toMatchObject({ ...confirmed, revision: 6, history: expect.any(Array), terms: {
      approvalRevision: 6, estimateMinutes: { travel: 15, work: 30 }, capMinutes: { travel: 20, work: 45 }, recorded: false,
    } });
    expect((await meter(post('meter', { step: 'depart', revision: 6 }))).status).toBe(409);
    const limits = { revision: 6, approvalRevision: 6, agreed: true };
    expect((await consent(post('consent', limits))).status).toBe(404);
    verifyAuth.mockResolvedValue({ user: linked });
    expect((await consent(post('consent', { revision: 6, approvalRevision: 6, setupTestCard: true }))).status).toBe(409);
    expect((await consent(post('consent', { ...limits, agreed: false }))).status).toBe(400);
    expect((await consent(post('consent', { ...limits, approvalRevision: 5 }))).status).toBe(409);
    const assent = await consent(post('consent', limits));
    expect(assent.status).toBe(200);
    expect(await assent.json()).toEqual({ recorded: true, testMode: true });
    expect((await consent(post('consent', { ...limits, revision: 7 }))).status).toBe(200);
    expect(await (await receipt(new Request(route))).json()).toEqual({ ...confirmed, revision: 7, terms: {
      approvalRevision: 6, estimateMinutes: { travel: 15, work: 30 }, capMinutes: { travel: 20, work: 45 }, recorded: true,
    } });
    const final = await db.from('projects').select('intake_context,visit_scheduled_start,visit_scheduled_end').eq('id', reference).single();
    expect(final.error).toBeNull();
    expect(Date.parse(final.data?.visit_scheduled_start)).toBe(Date.parse(latest.quote.start));
    expect(Date.parse(final.data?.visit_scheduled_end) - Date.parse(latest.quote.start)).toBe(60 * 60_000);
    expect(final.data?.intake_context).toMatchObject({ customerBookedSuggestionId: latest.quote.id, workflow: { state: 'accepted', revision: 7 },
      meteredBillingOffer: { approvalRevision: 6, startsAt: latest.quote.start,
        estimateMinutes: { travel: 15, work: 30 }, capMinutes: { travel: 20, work: 45 } } });
    expect(final.data?.intake_context?.meteredBillingConsentHistory).toEqual([expect.objectContaining({
      userId: linked.id, approvalRevision: 6, capMinutes: { travel: 20, work: 45 },
    })]);
    expect(final.data?.intake_context).not.toHaveProperty('meteredVisitClock');
    expect(final.data?.intake_context).not.toHaveProperty('billingSandboxAgreement');
    verifyAdmin.mockResolvedValueOnce({ user: linked });
    expect((await meter(post('meter', { step: 'depart', revision: 7 }))).status).toBe(404);
    expect((await meter(post('meter', { step: 'arrive', revision: 7 }))).status).toBe(409);
    expect((await feedback(post('feedback', { rating: 'happy', revision: 7 }))).status).toBe(404);
    expect((await meter(post('meter', { step: 'depart', revision: 7 }))).status).toBe(409);
    const setup = { revision: 7, approvalRevision: 6, setupTestCard: true };
    expect((await consent(post('consent', { ...setup, approvalRevision: 5 }))).status).toBe(409);
    verifyAuth.mockResolvedValueOnce({ user: owner.data.user });
    expect((await consent(post('consent', setup))).status).toBe(404);
    const ready = await consent(post('consent', setup));
    expect(ready.status).toBe(200);
    expect(await ready.json()).toEqual({ cardReady: true, testMode: true });
    expect((await consent(post('consent', { ...setup, revision: 8 }))).status).toBe(200);
    const readyReceipt = await (await receipt(new Request(route))).json();
    expect(readyReceipt).toMatchObject({ revision: 8, terms: { cardReady: true }, meter: { status: null, elapsedSeconds: 0 } });
    expect(JSON.stringify(readyReceipt)).not.toContain('agreementId');
    const epoch = Date.now();
    const clock = vi.spyOn(Date, 'now');
    try {
      if (outcome === 'no_answer') {
        const events = [['depart', 0, 'travel'], ['arrive', 15, 'waiting']] as const;
        for (const [index, [step, minutes, stage]] of events.entries()) {
          clock.mockReturnValue(epoch + minutes * 60_000);
          const response = await meter(post('meter', { step, revision: 8 + index }));
          expect(response.status).toBe(200);
          expect(await response.json()).toEqual({ stage, revision: 9 + index, testMode: true });
          if (step === 'depart') {
            const departing = (await (await receipt(new Request(route))).json()).meter;
            expect(departing.runningEstimate).toMatchObject({ totalCents: 0, travelAtLimit: false, onSiteAtLimit: false });
            const eta = departing.eta;
            expect(eta.past).toBe(false);
            clock.mockReturnValue(epoch + 29 * 60_000);
            const atLimit = (await (await receipt(new Request(route))).json()).meter.runningEstimate;
            expect(atLimit).toEqual({ travelCents: 2000, onSiteCents: 0, totalCents: 2000, travelAtLimit: true, onSiteAtLimit: false });
            expect(Date.parse(eta.around)).toBe(Math.ceil((epoch + 15 * 60_000) / (5 * 60_000)) * (5 * 60_000));
          } else {
            expect((await (await receipt(new Request(route))).json()).meter).not.toHaveProperty('eta');
          }
        }
        clock.mockReturnValue(epoch + 34 * 60_000);
        expect((await meter(post('meter', { step: 'no_answer', revision: 10 }))).status).toBe(409);
        clock.mockReturnValue(epoch + 45 * 60_000);
        expect((await meter(post('meter', { step: 'with_customer', revision: 10 }))).status).toBe(409);
        const ended = await meter(post('meter', { step: 'no_answer', revision: 10 }));
        expect(ended.status).toBe(200);
        expect(await ended.json()).toEqual({ stage: 'no_answer', revision: 11, testMode: true });
        expect((await meter(post('meter', { step: 'no_answer', revision: 11 }))).status).toBe(409);
        expect((await feedback(post('feedback', { rating: 'happy', revision: 11 }))).status).toBe(404);
        const noAnswer = await (await receipt(new Request(route))).json();
        expect(noAnswer.revision).toBe(11);
        expect(noAnswer.customerPayment).toBe('not_collected');
        expect((await feedback(post('feedback', { revision: 11, tipPercent: 20 }))).status).toBe(404);
        expect(noAnswer.meter).toEqual({ status: 'no_answer', elapsedSeconds: 2100, checkout: {
          outcome: 'no_answer', travelMinutes: 15, onSiteMinutes: 20, travelCents: 1500, onSiteCents: 2000, totalCents: 3500,
        } });
        verifyAuth.mockResolvedValueOnce({ user: owner.data.user });
        const ownerReceipt = await (await receipt(new Request(route))).json();
        expect(ownerReceipt.meter.operator).toMatchObject({ stage: 'no_answer', endedAtMs: epoch + 35 * 60_000 });
        expect(ownerReceipt.meter.checkout).toEqual(noAnswer.meter.checkout);
        verifyAuth.mockResolvedValueOnce({ user: { id: randomUUID() } });
        expect((await receipt(new Request(route))).status).toBe(404);
      } else {
        const events = [
          ['depart', 0, 'travel'], ['arrive', 15, 'waiting'], ['with_customer', 17, 'with_customer'],
          ['pause', 25, 'with_customer'], ['resume', 35, 'with_customer'], ['checkout', 50, 'checked_out'],
        ] as const;
        for (const [index, [step, minutes, stage]] of events.entries()) {
          clock.mockReturnValue(epoch + minutes * 60_000);
          const event = { step, revision: 8 + index };
          if (step === 'checkout') {
            expect((await meter(post('meter', event))).status).toBe(400);
            expect((await (await receipt(new Request(route))).json()).revision).toBe(event.revision);
          }
          const response = await meter(post('meter', step === 'checkout' ? { ...event, confirmCheckout: true } : event));
          expect(await response.json()).toEqual({ stage, revision: 9 + index, testMode: true });
          expect(response.status).toBe(200);
        }
        expect((await meter(post('meter', { step: 'checkout', revision: 14, confirmCheckout: true }))).status).toBe(409);
        const customerReceipt = await (await receipt(new Request(route))).json();
        expect(customerReceipt.meter).toEqual({ status: 'visit_ended', elapsedSeconds: 2400, rating: null, checkout: {
          travelMinutes: 15, onSiteMinutes: 25, travelCents: 1500, onSiteCents: 2500, totalCents: 4000,
        } });
        verifyAuth.mockResolvedValueOnce({ user: owner.data.user });
        const ownerReceipt = await (await receipt(new Request(route))).json();
        expect(ownerReceipt.meter.operator).toMatchObject({ stage: 'checked_out', elapsedSeconds: 2400 });
        expect(ownerReceipt.meter.operator).not.toHaveProperty('events');
        expect(customerReceipt).not.toHaveProperty('history');
        expect(customerReceipt.customerPayment).toBe('not_collected');
        expect(ownerReceipt).not.toHaveProperty('customerPayment');
        expect(customerReceipt.customerHistory.at(-1)).toEqual({
          kind: 'checkout', at: new Date(epoch + 50 * 60_000).toISOString(),
        });
        expect(customerReceipt.customerHistory.map((entry: { kind: string }) => entry.kind))
          .toEqual(['request_received', 'accept_test', 'checkout']);
        expect(ownerReceipt).not.toHaveProperty('customerHistory');
        expect(customerReceipt).not.toHaveProperty('noticeCount');
        expect(customerReceipt).not.toHaveProperty('noticeEvents');
        expect(ownerReceipt.history.map((entry: { kind: string }) => entry.kind).slice(-6))
          .toEqual(['depart', 'arrive', 'with_customer', 'pause', 'resume', 'checkout']);
        expect(ownerReceipt.history.at(-1)).toEqual({ kind: 'checkout', at: new Date(epoch + 50 * 60_000).toISOString() });
        const saveRating = { revision: 14, rating: 'happy' };
        verifyAuth.mockResolvedValueOnce({ user: owner.data.user });
        expect((await feedback(post('feedback', saveRating))).status).toBe(404);
        expect((await feedback(post('feedback', { ...saveRating, tip: 20 }))).status).toBe(400);
        const rated = await feedback(post('feedback', saveRating));
        expect(rated.status).toBe(201);
        expect(await rated.json()).toEqual({ rating: 'happy', testMode: true });
        expect((await feedback(post('feedback', saveRating))).status).toBe(200);
        expect((await feedback(post('feedback', { revision: 15, rating: 'okay' }))).status).toBe(409);
        const ratedReceipt = await (await receipt(new Request(route))).json();
        expect(ratedReceipt.revision).toBe(15);
        expect(ratedReceipt.meter.rating).toBe('happy');
        expect((await feedback(post('feedback', { revision: 15, tipPercent: 30 }))).status).toBe(400);
        const tipInput = { revision: 15, tipPercent: 20 };
        const tipped = await feedback(post('feedback', tipInput));
        expect(tipped.status).toBe(201);
        expect(await tipped.json()).toEqual({ tip: { percent: 20, cents: 500 }, revision: 16, testMode: true });
        expect((await feedback(post('feedback', tipInput))).status).toBe(200);
        expect((await feedback(post('feedback', { revision: 16, tipPercent: 5 }))).status).toBe(409);
        expect((await (await receipt(new Request(route))).json()).meter).toMatchObject({ rating: 'happy', tip: { percent: 20, cents: 500 } });
      }
    } finally {
      clock.mockRestore();
    }
    const receiptRow = await db.from('projects').select('intake_context').eq('id', reference).single();
    expect(receiptRow.error).toBeNull();
    expect(receiptRow.data?.intake_context.meteredCheckoutPreview).toMatchObject(outcome === 'no_answer' ? {
      outcome: 'no_answer', endedAtMs: epoch + 35 * 60_000, travelMinutes: 15, onSiteMinutes: 20,
      travelCents: 1500, onSiteCents: 2000, totalCents: 3500,
    } : { travelMinutes: 15, onSiteMinutes: 25, travelCents: 1500, onSiteCents: 2500, totalCents: 4000 });
    if (outcome === 'no_answer') {
      expect(receiptRow.data?.intake_context).not.toHaveProperty('visitFeedback');
      expect(receiptRow.data?.intake_context).not.toHaveProperty('protectedCheckoutHandoff');
    } else {
      expect(receiptRow.data?.intake_context.protectedCheckoutHandoff).toMatchObject({
        kind: 'visit_v2_checkout_handoff', status: 'not_collected', bookingId: latest.quote.id,
        agreementId: receiptRow.data?.intake_context.meteredCheckoutPreview.agreementId,
        checkoutRevision: 14, approvalRevision: 6, endedAtMs: epoch + 50 * 60_000,
      });
      expect(receiptRow.data?.intake_context.protectedCheckoutHandoff).not.toHaveProperty('totalCents');
    }
    const operations = await db.from('provider_operations').select('id').like('idempotency_key', '%' + reference + '%');
    expect(operations.error).toBeNull();
    expect(operations.data).toEqual([]);

    if (outcome === 'completed') {
      const notice = { reference, revision: 14, savedContext: receiptRow.data?.intake_context };
      expect(await simulateProtectedVisitNotice(notice)).toBe('disabled');
      expect(prepareProtectedVisitNotice(notice, 'https://example.invalid')).toEqual({ outcome: 'disabled' });
      expect(prepareProtectedVisitNotice(notice, 'http://localhost:3000')).toMatchObject({
        outcome: 'prepared', operationKey: 'visit-v2-offline:' + reference + ':14:checkout',
      });
      const afterPreparation = await db.from('provider_operations').select('id').like('idempotency_key', '%' + reference + '%');
      expect(afterPreparation.error).toBeNull();
      expect(afterPreparation.data).toEqual([]);
      // Only after the guarded flow has ended, reconnect its saved record to
      // the original disposable environment and explicitly fake transport.
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
      vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://localhost:3000');
      vi.stubEnv('VISIT_REQUEST_TEST_MODE', 'true');
      vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'fake');
      vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'true');
      expect(await simulateProtectedVisitNotice({ ...notice, revision: 15 })).toBe('failed');
      const replay = await simulateSavedProtectedVisitNotices(notice);
      expect(replay.outcome).toBe('simulated');
      expect(await simulateSavedProtectedVisitNotices(notice)).toEqual(replay);
      const entry = await db.from('provider_operations').select('idempotency_key,status,provider_reference,request_metadata')
        .like('idempotency_key', 'visit-v2-offline:' + reference + ':%');
      expect(entry.error).toBeNull();
      expect(entry.data).toHaveLength(replay.processed);
      const keys = entry.data?.map(row => row.idempotency_key.split(':').pop());
      expect(keys).toEqual(expect.arrayContaining(['quote_ready', 'booked', 'depart', 'arrive', 'checkout']));
      const key = 'visit-v2-offline:' + reference + ':14:checkout';
      expect(entry.data?.find(row => row.idempotency_key === key)).toMatchObject({
        idempotency_key: key, status: 'succeeded', provider_reference: 'fake-resend-' + key,
        request_metadata: { domain_reference: key },
      });
      expect(JSON.stringify(entry.data)).not.toMatch(/@example|\/my-visits/);

      const context = receiptRow.data?.intake_context;
      const scheduledStart = final.data?.visit_scheduled_start;
      const scheduledEnd = final.data?.visit_scheduled_end;
      const offer = readTestMeteredOffer(context, scheduledStart, scheduledEnd);
      const agreement = matchingTestMeteredConsent(context?.meteredBillingConsentHistory, linked.id, offer);
      const savedClock = savedTestVisitMeter.parse(context?.meteredVisitClock);
      if (!agreement || savedClock.agreementId !== agreement.agreementId) throw new Error('Missing the saved V2 agreement.');
      const settlement = {
        setup: { visitId: reference, userId: linked.id, customerId: 'cus_FakeV2' + linked.id.replace(/-/g, ''),
          context, scheduledStart, scheduledEnd, siteUrl: 'http://localhost:3000' },
        handoff: context?.protectedCheckoutHandoff,
        checkout: { bookingId: latest.quote.id, checkoutRevision: 14, agreement,
          meter: readVisitMeter(savedClock.events, epoch + 50 * 60_000), checkout: context?.meteredCheckoutPreview },
      };
      expect(await recordVisitV2SimulatedReceipt(settlement)).toEqual({ outcome: 'unverified' });
      vi.stubEnv('VISIT_BILLING_CONSENT_TEST_MODE', 'true');
      vi.stubEnv('VISIT_METERED_CONSENT_TEST_MODE', 'true');
      expect(await recordVisitV2SimulatedReceipt({
        ...settlement, checkout: { ...settlement.checkout, checkoutRevision: 15 },
      })).toEqual({ outcome: 'unverified' });
      expect(await readVisitV2SimulatedReceipt(settlement)).toEqual({ outcome: 'not_recorded' });
      expect(await readVisitV2SimulatedReceipt({
        ...settlement, setup: { ...settlement.setup, context: { ...context, meteredVisitClock: undefined } },
      })).toEqual({ outcome: 'unverified' });
      const afterRead = await db.from('provider_operations').select('id')
        .eq('provider', 'stripe').eq('idempotency_key', 'visit-v2-offline:' + reference + ':checkout:14');
      expect(afterRead.error).toBeNull();
      expect(afterRead.data).toEqual([]);
      expect(await recordVisitV2SimulatedReceipt({
        ...settlement, setup: { ...settlement.setup, context: { ...context, meteredCheckoutPreview: undefined } },
      })).toEqual({ outcome: 'unverified' });
      expect(await recordVisitV2SimulatedReceipt({
        ...settlement, setup: { ...settlement.setup, context: { ...context, meteredVisitClock: undefined } },
      })).toEqual({ outcome: 'unverified' });
      expect(await recordVisitV2SimulatedReceipt({
        ...settlement, setup: { ...settlement.setup, context: { ...context,
          meteredVisitClock: { ...savedClock, events: savedClock.events.slice(0, -1) } } },
      })).toEqual({ outcome: 'unverified' });
      // One disposable zero-minute fixture, without writing a second visit.
      const closeAtMs = epoch + 50 * 60_000;
      const zeroEvents = savedClock.events.map(event => ({ ...event, atMs: closeAtMs }));
      const zeroMeter = readVisitMeter(zeroEvents, closeAtMs);
      const zeroCheckout = { ...settlement.checkout, checkoutRevision: 18, meter: zeroMeter,
        checkout: buildTestMeteredCheckout(agreement, zeroMeter) };
      const zeroHandoff = prepareVisitV2CheckoutHandoff(zeroCheckout);
      const zero = { ...settlement, handoff: zeroHandoff, checkout: zeroCheckout, setup: { ...settlement.setup,
        context: { ...context, workflow: { ...context.workflow, revision: 18 },
          protectedCheckoutHandoff: zeroHandoff, meteredCheckoutPreview: zeroCheckout.checkout,
          meteredVisitClock: { ...savedClock, events: zeroEvents } },
      } };
      expect(await recordVisitV2SimulatedReceipt(zero)).toEqual({ outcome: 'nothing_due', totalCents: 0, testMode: true });
      expect(await readVisitV2SimulatedReceipt(zero)).toEqual({ outcome: 'nothing_due', totalCents: 0, testMode: true });
      const zeroRecord = await db.from('provider_operations').select('id')
        .eq('provider', 'stripe').eq('idempotency_key', 'visit-v2-offline:' + reference + ':checkout:18');
      expect(zeroRecord.error).toBeNull();
      expect(zeroRecord.data).toEqual([]);
      // Model an interrupted provider attempt on an independent disposable key.
      const pendingCheckout = { ...settlement.checkout, checkoutRevision: 17 };
      const pendingHandoff = prepareVisitV2CheckoutHandoff(pendingCheckout);
      const unresolved = { ...settlement, checkout: pendingCheckout, handoff: pendingHandoff,
        setup: { ...settlement.setup, context: { ...context, workflow: { ...context.workflow, revision: 17 },
          protectedCheckoutHandoff: pendingHandoff } },
      };
      const pending = prepareVisitV2SimulatedSettlement(unresolved);
      if (pending?.kind !== 'fake_operation') throw new Error('Could not stage the interrupted checkout fixture.');
      expect((await db.from('provider_operations').insert({ ...pending.fixture, status: 'pending', response_metadata: {} })).error).toBeNull();
      expect(await readVisitV2SimulatedReceipt(unresolved)).toEqual({ outcome: 'needs_review', testMode: true });
      expect(await recordVisitV2SimulatedReceipt(unresolved)).toEqual({ outcome: 'needs_review', testMode: true });
      const stillPending = await db.from('provider_operations').select('status')
        .eq('provider', pending.fixture.provider).eq('idempotency_key', pending.fixture.idempotency_key);
      expect(stillPending.error).toBeNull();
      expect(stillPending.data).toEqual([{ status: 'pending' }]);
      const simulated = await recordVisitV2SimulatedReceipt(settlement);
      expect(simulated).toMatchObject({ outcome: 'simulated', receipt: {
        kind: 'simulated_visit_v2_receipt', testMode: true, currency: 'usd',
        travelCents: 1500, workCents: 2500, totalCents: 4000,
      } });
      expect(await recordVisitV2SimulatedReceipt(settlement)).toEqual(simulated);
      expect(await readVisitV2SimulatedReceipt(settlement)).toEqual(simulated);
      const { readProtectedCustomerPayment } = await import('@/lib/existing-visit-rehearsal-payment-read');
      const paymentRow = {
        id: reference, user_id: linked.id, state: context.workflow.state, revision: context.workflow.revision,
        bookedSuggestionId: latest.quote.id, goal: context.goals, offer: context.meteredBillingOffer,
        approvalRevision: context.billingApprovalRevision, consentHistory: context.meteredBillingConsentHistory,
        clock: savedClock, scheduledStart, scheduledEnd, checkout: context.meteredCheckoutPreview,
        checkoutHandoff: context.protectedCheckoutHandoff,
      };
      expect(await readProtectedCustomerPayment(paymentRow, closeAtMs)).toBe('simulated_receipt');
      expect(await readProtectedCustomerPayment({ ...paymentRow, checkoutHandoff: undefined }, closeAtMs)).toBe('unavailable');
      expect(await readProtectedCustomerPayment({
        ...paymentRow, revision: 17, checkoutHandoff: pendingHandoff,
      }, closeAtMs)).toBe('needs_review');
      expect(await readProtectedCustomerPayment({
        ...paymentRow, revision: 18, checkoutHandoff: zeroHandoff,
        clock: { ...savedClock, events: zeroEvents }, checkout: zeroCheckout.checkout,
      }, closeAtMs)).toBe('nothing_due');
      const persisted = await db.from('provider_operations').select('operation_type,status')
        .eq('provider', 'stripe').eq('idempotency_key', 'visit-v2-offline:' + reference + ':checkout:14');
      expect(persisted.error).toBeNull();
      expect(persisted.data).toEqual([{ operation_type: 'visit_v2_checkout_simulation', status: 'succeeded' }]);
    }
  } finally {
    const queued = await db.from('provider_operations').select('id').like('idempotency_key', 'visit-v2-offline:' + reference + ':%');
    const noticeIds = (queued.data ?? []).map(row => row.id);
    if (noticeIds.length) {
      await db.from('resend_transactional_messages').delete().in('operation_id', noticeIds);
      await db.from('provider_operations').delete().in('id', noticeIds);
    }
    await db.from('projects').delete().in('id', [reference, busyFixture]);
    await db.auth.admin.deleteUser(linked.id);
    if (operatorId) await db.auth.admin.deleteUser(operatorId);
  }
}, 30_000);
