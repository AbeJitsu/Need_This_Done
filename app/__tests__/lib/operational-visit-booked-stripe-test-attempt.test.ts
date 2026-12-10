import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ prepare: vi.fn(), consent: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/operational-visit-booked-stripe-test-checkout', () => ({
  prepareOperationalBookedStripeTestCheckout: mocks.prepare,
}));
vi.mock('@/lib/operational-visit-test-payment-consent', () => ({
  hasOperationalVisitTestPaymentConsent: mocks.consent,
}));

import { operationalBookedStripeTestAttemptKey, operationalBookedStripeTestConfirmationKey, operationalBookedStripeTestIntentProgressKey,
  planOperationalBookedStripeTestAttempt, planOperationalBookedStripeTestConfirmation, planOperationalBookedStripeTestIntent } from '@/lib/operational-visit-booked-stripe-test-attempt';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';

const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const ownerId = uuid(1);
const now = Date.parse('2026-12-09T15:31:00Z');
const scope = {
  visitId: uuid(2), userId: uuid(3), bookingId: uuid(4), agreementId: uuid(5), approvalRevision: 2, rateVersion: 'test-v1',
  endedAtMs: now - 60000, currency: 'usd', travelCents: 800, onSiteCents: 1200, totalCents: 2000,
};
const prepared = { scope, sessionId: 'cs_test_FictionalOnly' };
const row: ReceiptRow = {
  id: scope.visitId, user_id: scope.userId, email: 'customer@example.org', updated_at: new Date(now).toISOString(),
  intake_context: { note: 'Preserve this' }, visit_scheduled_start: '2026-12-09T15:00:00Z',
  visit_scheduled_end: '2026-12-09T16:00:00Z', visit_change_request: null,
};
const call = (saved = row) => planOperationalBookedStripeTestAttempt(saved, ownerId, now);

afterEach(() => vi.resetAllMocks());

describe('booked Stripe test checkout attempt', () => {
  it('proposes one across replays without mutating the input or storing raw payment fields', () => {
    mocks.prepare.mockReturnValue(prepared);
    mocks.consent.mockReturnValue(true);
    const result = call();
    if (result?.outcome !== 'staged') throw new Error('Expected a staged marker');
    const marker = result.nextContext[operationalBookedStripeTestAttemptKey];
    expect(result.nextContext.note).toBe(row.intake_context.note);
    expect(row.intake_context).not.toHaveProperty(operationalBookedStripeTestAttemptKey);
    expect(marker).toMatchObject({ mode: 'booked_stripe_test_attempt_only', version: 1, scope });
    expect(JSON.stringify(marker)).not.toContain(prepared.sessionId);
    expect(call()).toEqual(result);
    expect(call({ ...row, intake_context: result.nextContext })).toEqual({ outcome: 'already_staged' });
    expect(mocks.consent).toHaveBeenCalledWith(prepared, row.intake_context);
  });

  it('fails closed on any malformed marker, or a changed scope or session', () => {
    mocks.prepare.mockReturnValue(prepared);
    mocks.consent.mockReturnValue(true);
    const staged = call();
    if (staged?.outcome !== 'staged') throw new Error('Expected a staged marker');
    const saved = { ...row, intake_context: staged.nextContext };
    for (const bad of [null, undefined, {}, { ...(staged.nextContext[operationalBookedStripeTestAttemptKey] as object), card: 'unexpected' }]) {
      expect(call({ ...row, intake_context: { [operationalBookedStripeTestAttemptKey]: bad } })).toBeNull();
    }
    mocks.prepare.mockReturnValue({ ...prepared, scope: { ...scope, onSiteCents: 1201, totalCents: 2001 } });
    expect(call(saved)).toBeNull();
    mocks.prepare.mockReturnValue({ ...prepared, sessionId: 'cs_test_Different' });
    expect(call(saved)).toBeNull();
  });

  it('refuses either missing closed checkout state or missing exact consent, including on replay', () => {
    mocks.prepare.mockReturnValue(null);
    expect(call()).toBeNull();
    expect(mocks.consent).not.toHaveBeenCalled();
    mocks.prepare.mockReturnValue(prepared);
    mocks.consent.mockReturnValueOnce(true).mockReturnValue(false);
    const staged = call();
    if (staged?.outcome !== 'staged') throw new Error('Expected a staged marker');
    expect(call({ ...row, intake_context: staged.nextContext })).toBeNull();
    expect(call()).toBeNull();
  });
});


describe('booked Stripe test checkout intent progress', () => {
  const plan = (saved = row, result?: { intentId: string }) => planOperationalBookedStripeTestIntent(saved, ownerId, now, result);
  const intentId = 'pi_FictionalTest';

  function stagedRow() {
    mocks.prepare.mockReturnValue(prepared);
    mocks.consent.mockReturnValue(true);
    const staged = call();
    if (staged?.outcome !== 'staged') throw new Error('Expected a staged marker');
    return { ...row, intake_context: staged.nextContext };
  }

  it('only links a trusted result to an already saved claim and never claims again', () => {
    const staged = stagedRow();
    expect(plan()).toBeNull();
    expect(plan(staged, { intentId })).toBeNull();
    const claim = plan(staged);
    if (claim?.outcome !== 'claim') throw new Error('Expected a claim plan');
    expect(claim.prepared).toEqual(prepared);
    expect(claim.attemptId).toMatch(/^[0-9a-f]{64}$/);
    expect(staged.intake_context).not.toHaveProperty(operationalBookedStripeTestIntentProgressKey);
    expect(JSON.stringify(claim.nextContext)).not.toContain(prepared.sessionId);
    const claimed = { ...staged, intake_context: claim.nextContext };

    expect(plan(claimed)).toMatchObject({ outcome: 'in_review', prepared, attemptId: claim.attemptId });
    expect(plan(claimed, { intentId: 'not-an-intent' })).toBeNull();
    expect(plan(claimed, { intentId, fetched: true } as { intentId: string })).toBeNull();
    const link = plan(claimed, { intentId });
    if (link?.outcome !== 'link') throw new Error('Expected an intent link plan');
    const linked = { ...claimed, intake_context: link.nextContext };
    expect(plan(linked)).toEqual({ outcome: 'already_prepared' });
    expect(plan(linked, { intentId })).toBeNull();
    expect(plan(linked, { intentId: 'pi_Conflicting' })).toBeNull();
    expect(call(linked)).toEqual({ outcome: 'already_staged' });
    expect(linked.intake_context[operationalBookedStripeTestIntentProgressKey]).toMatchObject({
      stage: 'linked', intentId, attempt: { scope, attemptId: claim.attemptId },
    });
  });

  it('refuses inconsistent progress, a missing original marker, changed binding, or withdrawn consent', () => {
    const staged = stagedRow();
    const claim = plan(staged);
    if (claim?.outcome !== 'claim') throw new Error('Expected a claim plan');
    const claimed = { ...staged, intake_context: claim.nextContext };
    const key = operationalBookedStripeTestIntentProgressKey;
    const corrupted = { ...claimed, intake_context: { ...claimed.intake_context, [key]: {
      ...claimed.intake_context[key] as object, attempt: {},
    } } };
    expect(plan(corrupted)).toBeNull();
    expect(plan(corrupted, { intentId })).toBeNull();
    expect(call(corrupted)).toBeNull();
    const missingStage = { ...row, intake_context: { [key]: claimed.intake_context[key] } };
    expect(plan(missingStage)).toBeNull();
    expect(call(missingStage)).toBeNull();
    mocks.prepare.mockReturnValue({ ...prepared, sessionId: 'cs_test_Other' });
    expect(plan(claimed, { intentId })).toBeNull();
    mocks.prepare.mockReturnValue(prepared);
    mocks.consent.mockReturnValue(false);
    expect(plan(claimed)).toBeNull();
    expect(plan(claimed, { intentId })).toBeNull();
  });
});


describe('booked Stripe test checkout confirmation', () => {
  const confirm = (saved = row, result?: { attemptId: string; intentId: string }) =>
    planOperationalBookedStripeTestConfirmation(saved, ownerId, now, result);
  const intentId = 'pi_FictionalTest';
  const key = operationalBookedStripeTestConfirmationKey;

  function linkedRow() {
    mocks.prepare.mockReturnValue(prepared);
    mocks.consent.mockReturnValue(true);
    const staged = call();
    if (staged?.outcome !== 'staged') throw new Error('Expected a staged attempt');
    const intentClaim = planOperationalBookedStripeTestIntent({ ...row, intake_context: staged.nextContext }, ownerId, now);
    if (intentClaim?.outcome !== 'claim') throw new Error('Expected an intent claim');
    const intentLink = planOperationalBookedStripeTestIntent({ ...row, intake_context: intentClaim.nextContext }, ownerId, now, { intentId });
    if (intentLink?.outcome !== 'link') throw new Error('Expected a linked intent');
    return { linked: { ...row, intake_context: intentLink.nextContext }, attemptId: intentClaim.attemptId };
  }

  it('allows one durable claim and accepts only an exact verified result after claim readback', () => {
    const { linked, attemptId } = linkedRow();
    expect(confirm()).toEqual({ outcome: 'not_ready' });
    expect(confirm(linked, { attemptId, intentId })).toEqual({ outcome: 'not_ready' });
    const claim = confirm(linked);
    if (claim.outcome !== 'claim') throw new Error('Expected a confirmation claim');
    expect(claim).toMatchObject({ intentId, attemptId, prepared });
    expect(linked.intake_context).not.toHaveProperty(key);
    expect(JSON.stringify(claim.nextContext)).not.toContain(prepared.sessionId);
    const claimed = { ...linked, intake_context: claim.nextContext };
    expect(confirm(claimed)).toMatchObject({ outcome: 'in_review', attemptId: claim.attemptId, intentId: claim.intentId });
    expect(confirm(claimed, { attemptId, intentId: 'pi_Mismatched' })).toEqual({ outcome: 'not_ready' });
    expect(confirm(claimed, { attemptId: 'a'.repeat(64), intentId })).toEqual({ outcome: 'not_ready' });
    const verification = confirm(claimed, { attemptId, intentId });
    if (verification.outcome !== 'verify') throw new Error('Expected confirmation verification');
    const verified = { ...claimed, intake_context: verification.nextContext };
    expect(verified.intake_context[key]).toMatchObject({ stage: 'verified', linked: { intentId, attempt: { attemptId, scope } } });
    expect(confirm(verified)).toEqual({ outcome: 'already_verified' });
    expect(confirm(verified, { attemptId, intentId })).toEqual({ outcome: 'not_ready' });
  });

  it('holds corrupt, orphaned or changed confirmation claims rather than planning another write', () => {
    const { linked, attemptId } = linkedRow();
    const claim = confirm(linked);
    if (claim.outcome !== 'claim') throw new Error('Expected a confirmation claim');
    const claimed = { ...linked, intake_context: claim.nextContext };
    const missingLink = { ...claimed, intake_context: { ...claimed.intake_context } };
    delete missingLink.intake_context[operationalBookedStripeTestIntentProgressKey];
    expect(confirm(missingLink)).toEqual({ outcome: 'not_ready' });
    expect(planOperationalBookedStripeTestIntent(missingLink, ownerId, now)).toBeNull();
    const corrupt = { ...claimed, intake_context: { ...claimed.intake_context, [key]: { stage: 'claimed' } } };
    expect(confirm(corrupt)).toEqual({ outcome: 'not_ready' });
    expect(confirm(corrupt, { attemptId, intentId })).toEqual({ outcome: 'not_ready' });
    mocks.prepare.mockReturnValue({ ...prepared, sessionId: 'cs_test_Changed' });
    expect(confirm(claimed)).toEqual({ outcome: 'not_ready' });
    mocks.prepare.mockReturnValue(prepared);
    mocks.consent.mockReturnValue(false);
    expect(confirm(claimed, { attemptId, intentId })).toEqual({ outcome: 'not_ready' });
  });
});
