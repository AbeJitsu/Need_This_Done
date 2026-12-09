import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
import { planExistingRehearsalConsent, planExistingRehearsalTerms, planExistingRehearsalDecision, planExistingRehearsalProposal, planExistingRehearsalReview } from '@/lib/existing-visit-rehearsal-review';
import { existingVisitRehearsalEmail, existingVisitRehearsalMode } from '@/lib/existing-visit-rehearsal-guard.mjs';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';
import { initialVisitWorkflow } from '@/lib/visit-workflow';
import { visitMeteredRateVersion } from '@/lib/visit-pricing';

const env = {
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feature/calmer-home-services-2026-12-09',
  VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40), VERCEL_URL: 'calmer-commit.vercel.app',
  VERCEL_BRANCH_URL: 'calmer-git-branch.vercel.app', VERCEL_PROJECT_PRODUCTION_URL: 'calmer.vercel.app',
  NEXT_PUBLIC_SITE_URL: 'https://calmer-commit.vercel.app', NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
  CALMER_EXISTING_REHEARSAL_GIT_SHA: 'a'.repeat(40), CALMER_EXISTING_REHEARSAL_PREVIEW_HOST: 'calmer-commit.vercel.app',
  CALMER_EXISTING_REHEARSAL_OWNER_ID: '00000000-0000-4000-8000-000000000001',
  CALMER_EXISTING_REHEARSAL_VISIT_ID: '00000000-0000-4000-8000-000000000002',
  CALMER_EXISTING_REHEARSAL_CUSTOMER_ID: '00000000-0000-4000-8000-000000000003',
  CALMER_EXISTING_REHEARSAL_WRITE_ENABLED: 'true',
  TRANSACTIONAL_RESEND_PROVIDER: 'disabled', PROSPECTING_RESEND_PROVIDER: 'disabled',
  STRIPE_INVOICE_PROVIDER: 'disabled', CALENDAR_PROVIDER: 'disabled', SKIP_EMAILS: 'true', SKIP_CACHE: 'true',
};
const reviewedAt = '2026-12-07T13:00:00.000Z';
const workflow = initialVisitWorkflow('2026-12-07T12:00:00.000Z');
const fixture = { id: env.CALMER_EXISTING_REHEARSAL_VISIT_ID, service: 'visit-request',
  email: existingVisitRehearsalEmail, user_id: env.CALMER_EXISTING_REHEARSAL_CUSTOMER_ID,
  intake_context: { kind: 'visit_request', requestMode: existingVisitRehearsalMode, workflow } };
const request = new Request(env.NEXT_PUBLIC_SITE_URL + '/api/visit-requests/existing-rehearsal/review', {
  method: 'POST', headers: { origin: env.NEXT_PUBLIC_SITE_URL },
});
const input = { request, session: { isAdmin: true, userId: env.CALMER_EXISTING_REHEARSAL_OWNER_ID },
  fixture, expectedRevision: 0, reviewedAt };

describe('single-record private rehearsal review plan', () => {
  it('reuses the existing transition and binds the draft to the exact pre-update record', () => {
    expect(planExistingRehearsalReview(env, input)).toEqual({ ok: true, action: 'review',
      match: { id: fixture.id, service: fixture.service, email: fixture.email, userId: fixture.user_id,
        requestMode: existingVisitRehearsalMode, revision: 0, state: 'received' },
      workflow: { state: 'under_review', revision: 1, events: [...workflow.events,
        { state: 'under_review', action: 'review', at: reviewedAt, actor: input.session.userId }] },
    });
    expect(fixture.intake_context.workflow).toEqual(workflow);
  });

  it('rejects default, live, unauthorized, stale, and unmarked inputs', () => {
    for (const invalid of [
      { CALMER_EXISTING_REHEARSAL_WRITE_ENABLED: undefined }, { VERCEL_ENV: 'production' },
      { STRIPE_INVOICE_PROVIDER: 'active' },
    ]) expect(planExistingRehearsalReview({ ...env, ...invalid }, input)).toEqual({ ok: false, status: 404 });
    expect(planExistingRehearsalReview(env, { ...input, session: { userId: fixture.user_id, isAdmin: false } }))
      .toEqual({ ok: false, status: 404 });
    expect(planExistingRehearsalReview(env, { ...input, fixture: { ...fixture,
      intake_context: { ...fixture.intake_context, requestMode: 'request_only_rehearsal' } } })).toEqual({ ok: false, status: 404 });
    expect(planExistingRehearsalReview(env, { ...input, expectedRevision: 1 })).toEqual({ ok: false, status: 409 });
  });
});

it('plans a priced proposal using saved work minutes, without a booking or payment', () => {
  const proposal = { ...input, expectedRevision: 1,
    fixture: { ...fixture, intake_context: { ...fixture.intake_context, estimatedMinutes: 30,
      workflow: { ...workflow, state: 'under_review', revision: 1 } } },
    suggestionId: '00000000-0000-4000-8000-000000000004',
    date: '2026-12-10', time: '10:00', quotedTravelMinutes: 15, now: Date.parse(reviewedAt) };
  expect(planExistingRehearsalProposal(env, proposal)).toMatchObject({ ok: true,
    match: { id: fixture.id, revision: 1, state: 'under_review' }, workflow: { state: 'under_review', revision: 2 },
    timeSuggestion: { start: '2026-12-10T15:00:00.000Z', end: '2026-12-10T16:00:00.000Z',
      priceEstimate: { travelMinutes: 15, workMinutes: 30, travelCents: 1500, workCents: 3000 } },
  });
  expect(planExistingRehearsalProposal(env, { ...proposal, time: '02:00' })).toEqual({ ok: false, status: 400 });
  expect(planExistingRehearsalProposal(env, { ...proposal, quotedTravelMinutes: -1 })).toEqual({ ok: false, status: 400 });
  expect(planExistingRehearsalProposal(env, { ...proposal, expectedRevision: 0 })).toEqual({ ok: false, status: 409 });
  expect(planExistingRehearsalProposal(env, { ...proposal, session: { userId: fixture.user_id, isAdmin: false } }))
    .toEqual({ ok: false, status: 404 });
});

describe('one protected customer decision', () => {
  const suggestionId = '00000000-0000-4000-8000-000000000004';
  const priceEstimate = { rateVersion: visitMeteredRateVersion, travelMinutes: 15, workMinutes: 30, travelCents: 1500, workCents: 3000 };
  const timeSuggestion = { id: suggestionId, date: '2026-12-10', time: '10:00',
    start: '2026-12-10T15:00:00.000Z', end: '2026-12-10T16:00:00.000Z', priceEstimate };
  const row = {
    ...fixture, visit_scheduled_start: null, visit_scheduled_end: null, visit_change_request: null,
    intake_context: { ...fixture.intake_context, estimatedMinutes: 30, timeSuggestion,
      workflow: { ...workflow, state: 'under_review', revision: 2 } },
  };
  const decision = { ...input, fixture: row, expectedRevision: 2, suggestionId,
    now: Date.parse(reviewedAt), session: { userId: fixture.user_id, isAdmin: false } };

  it('plans booking only for the pinned customer and current quote', () => {
    expect(planExistingRehearsalDecision(env, { ...decision, action: 'book' })).toMatchObject({
      ok: true, action: 'book', match: { suggestionId, revision: 2 }, workflow: { state: 'accepted', revision: 3 },
      date: timeSuggestion.date, window: { start: timeSuggestion.start, end: timeSuggestion.end },
      timeSuggestion: { reply: 'works', priceEstimate },
    });
    expect(planExistingRehearsalDecision(env, { ...decision, action: 'book', session: input.session }))
      .toEqual({ ok: false, status: 404 });
    expect(planExistingRehearsalDecision(env, { ...decision, action: 'book', expectedRevision: 1 }))
      .toEqual({ ok: false, status: 409 });
    expect(planExistingRehearsalDecision(env, { ...decision, action: 'book', suggestionId: fixture.id }))
      .toEqual({ ok: false, status: 409 });
  });

  it('keeps decline unscheduled and open for a replacement proposal', () => {
    const result = planExistingRehearsalDecision(env, { ...decision, action: 'decline' });
    expect(result).toMatchObject({ ok: true, action: 'decline', workflow: { state: 'under_review', revision: 3 },
      timeSuggestion: { reply: 'different', priceEstimate } });
    expect(result).not.toHaveProperty('window');
  });

  it('records only separate explicit assent to the current booked test limits', () => {
    const booked = { ...row, visit_scheduled_start: timeSuggestion.start, visit_scheduled_end: timeSuggestion.end,
      intake_context: { ...row.intake_context, customerBookedSuggestionId: suggestionId, goals: 'Fictional shelf',
        timeSuggestion: { ...timeSuggestion, reply: 'works' }, workflow: { ...workflow, state: 'accepted', revision: 3 } } };
    const offer = planExistingRehearsalTerms(env, { ...decision, session: input.session,
      fixture: booked, expectedRevision: 3, caps: { travel: 20, work: 45 } });
    expect(offer.ok).toBe(true);
    if (!offer.ok) throw new Error('Expected test offer.');
    const consent = { ...decision, fixture: { ...booked, intake_context: { ...booked.intake_context,
      meteredBillingOffer: offer.offer, billingApprovalRevision: 4, workflow: offer.workflow } }, expectedRevision: 4,
      approvalRevision: 4, agreed: true, agreementId: '00000000-0000-4000-8000-000000000005' };
    expect(planExistingRehearsalConsent(env, { ...consent, agreed: false })).toEqual({ ok: false, status: 409 });
    expect(planExistingRehearsalConsent(env, { ...consent, approvalRevision: 3 })).toEqual({ ok: false, status: 409 });
    expect(planExistingRehearsalConsent(env, { ...consent, session: input.session })).toEqual({ ok: false, status: 404 });
    const planned = planExistingRehearsalConsent(env, consent);
    expect(planned).toMatchObject({ ok: true, recorded: false, workflow: { state: 'accepted', revision: 5 },
      history: [{ userId: fixture.user_id, capMinutes: { travel: 20, work: 45 }, approvalRevision: 4 }] });
    if (!planned.ok || planned.recorded) throw new Error('Expected separate assent.');
    const replay = { ...consent, expectedRevision: 5, fixture: { ...consent.fixture, intake_context: {
      ...consent.fixture.intake_context, meteredBillingConsentHistory: planned.history, workflow: planned.workflow,
    } } };
    expect(planExistingRehearsalConsent(env, replay)).toEqual({ ok: true, recorded: true });
  });

  it('refuses unverified price, late acceptance and any legacy billing lane', () => {
    expect(planExistingRehearsalDecision(env, { ...decision, action: 'book', now: Date.parse('2026-12-10T14:00:00Z') }))
      .toEqual({ ok: false, status: 409, reason: 'slot_unavailable' });
    expect(planExistingRehearsalDecision(env, { ...decision, action: 'book', fixture: { ...row,
      intake_context: { ...row.intake_context, billingSandboxAgreement: {} } } }))
      .toEqual({ ok: false, status: 409 });
    expect(planExistingRehearsalDecision(env, { ...decision, action: 'decline', fixture: { ...row,
      intake_context: { ...row.intake_context, timeSuggestion: { ...timeSuggestion, priceEstimate: { ...priceEstimate, workCents: 1 } } } } }))
      .toEqual({ ok: false, status: 409 });
  });
});
