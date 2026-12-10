import { isDeepStrictEqual } from 'node:util';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalStripeTestOperatorRegistration, operationalStripeTestOperatorSettings } from '@/lib/operational-stripe-test-operator-settings';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { confirmOperationalBookedStripeTestIntent, createOperationalBookedStripeTestIntent, findOperationalBookedStripeTestIntent, localStripeTestPreBookingCardSettings, reconcileOperationalBookedStripeTestIntent } from '@/lib/operational-pre-booking-stripe-test';
import { localOperationalVisitTestPaymentConsentSettings } from '@/lib/operational-visit-test-payment-consent';
import { planOperationalBookedStripeTestAttempt, planOperationalBookedStripeTestConfirmation, planOperationalBookedStripeTestIntent } from '@/lib/operational-visit-booked-stripe-test-attempt';
import { prepareOperationalBookedStripeTestCheckout } from '@/lib/operational-visit-booked-stripe-test-checkout';
import { readOperationalReceipt, receiptRow, type ReceiptRow } from '@/lib/operational-visit-receipt';
import { readRecordedOperationalVisitStripeTestResult, recordVerifiedOperationalVisitStripeTestLink } from '@/lib/operational-visit-stripe-test-ledger';
import { readStagedOperationalVisitCheckoutScope } from '@/lib/operational-visit-test-settlement';
import { getSupabaseAdmin } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

const operation = z.enum(['register', 'verify', 'inspect_booked_checkout', 'stage_booked_checkout', 'prepare_booked_intent', 'confirm_booked_intent', 'reconcile_booked_intent', 'recover_booked_intent_link']);

const fields = 'id,user_id,email,updated_at,visit_scheduled_start,visit_scheduled_end,visit_change_request,intake_context';

const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ result: 'unavailable', payment: 'not_collected' }, 404);

async function writeExactCheckoutContext(db: ReturnType<typeof getSupabaseAdmin>, saved: ReceiptRow,
  next: Record<string, unknown>, now: number) {
  const written = await withTimeout(Promise.resolve(db.from('projects')
    .update({ intake_context: next, updated_at: new Date(now).toISOString() })
    .eq('id', saved.id).eq('user_id', saved.user_id).eq('email', saved.email).eq('service', 'visit-request')
    .eq('status', 'submitted').eq('updated_at', saved.updated_at).eq('intake_context->>requestMode', operationalVisitMode)
    .eq('visit_scheduled_start', saved.visit_scheduled_start).eq('visit_scheduled_end', saved.visit_scheduled_end)
    .is('visit_change_request', null).eq('intake_context', JSON.stringify(saved.intake_context))
    .select(fields).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Save protected checkout state');
  if (written.error) throw new Error('Could not save checkout state.');
  const result = receiptRow.safeParse(written.data);
  return result.success && result.data.id === saved.id && result.data.user_id === saved.user_id
    && result.data.email === saved.email && result.data.visit_scheduled_start === saved.visit_scheduled_start
    && result.data.visit_scheduled_end === saved.visit_scheduled_end
    && isDeepStrictEqual(result.data.intake_context, next) ? result.data : null;
}

export async function POST(request: Request) {
  const settings = operationalStripeTestOperatorSettings();
  if (!settings) return unavailable();
  const { origin, visitId, userId, ownerId } = settings;
  try {
    const url = new URL(request.url);
    if (url.origin !== origin || url.search || request.headers.get('origin') !== origin
      || ![null, 'same-origin'].includes(request.headers.get('sec-fetch-site'))) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== ownerId) return unavailable();
    const action = operation.safeParse(request.headers.get('x-calmer-stripe-test-operation'));
    if (!action.success || request.body !== null) {
      return respond({ error: 'Use a test operation with an empty body.' }, 400);
    }

    const confirmBooked = action.data === 'confirm_booked_intent';
    const reconcileBooked = action.data === 'reconcile_booked_intent';
    const recoverBookedLink = action.data === 'recover_booked_intent_link';
    const preparesIntent = action.data === 'prepare_booked_intent' || recoverBookedLink;
    const handlesIntent = preparesIntent || confirmBooked || reconcileBooked;
    if (action.data === 'inspect_booked_checkout' || action.data === 'stage_booked_checkout' || handlesIntent) {
      const booking = localStripeTestPreBookingCardSettings();
      if (!booking || booking.visitId !== visitId || booking.userId !== userId || booking.ownerId !== ownerId) return unavailable();
    }

    // No runtime value from the browser can choose the customer or provider ID.
    const preset = action.data === 'register' ? operationalStripeTestOperatorRegistration() : null;
    if (action.data === 'register' && !preset) return unavailable();

    if ((action.data === 'stage_booked_checkout' || handlesIntent)
      && (!localOperationalVisitTestPaymentConsentSettings()
        || process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED !== 'true')) return unavailable();

    if (handlesIntent
      && process.env.CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CREATE_ENABLED !== 'true') return unavailable();

    if ((confirmBooked || reconcileBooked) && process.env.CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CONFIRM_ENABLED !== 'true') return unavailable();
    if (recoverBookedLink && process.env.CALMER_OPERATIONAL_TEST_STRIPE_INTENT_LINK_RECOVERY_ENABLED !== 'true') return unavailable();

    const db = getSupabaseAdmin();
    const query = await withTimeout(Promise.resolve(db.from('projects')
      .select(fields)
      .eq('id', visitId).eq('user_id', userId).eq('service', 'visit-request').eq('status', 'submitted')
      .eq('intake_context->>requestMode', operationalVisitMode).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read the pinned local checkout fixture');
    if (query.error) return respond({ result: 'unverified', payment: 'not_collected' }, 503);
    const row = receiptRow.safeParse(query.data);
    if (!row.success || row.data.id !== visitId || row.data.user_id !== userId) return unavailable();

    const now = Date.now();
    if (action.data === 'inspect_booked_checkout') {
      const receipt = readOperationalReceipt(row.data, ownerId, now);
      if (!receipt) return respond({ result: 'unverified', payment: 'not_collected' }, 409);
      if (receipt.outcome === 'no_answer') return respond({ result: 'no_answer', payment: 'not_collected' });
      if (receipt.totalCents === 0) return respond({ result: 'nothing_due', payment: 'not_collected' });
      const prepared = prepareOperationalBookedStripeTestCheckout(row.data, ownerId, now);
      return prepared
        ? respond({ result: 'checkout_amount_verified', totalCents: prepared.scope.totalCents, payment: 'not_collected' })
        : respond({ result: 'setup_unverified', payment: 'not_collected' }, 409);
    }

    if (action.data === 'stage_booked_checkout') {
      const plan = planOperationalBookedStripeTestAttempt(row.data, ownerId, now);
      if (!plan) return respond({ result: 'unverified', payment: 'not_collected' }, 409);
      const staged = { result: 'checkout_attempt_staged', payment: 'not_collected' };
      if (plan.outcome === 'already_staged') return respond(staged);
      const committed = await writeExactCheckoutContext(db, row.data, plan.nextContext, now);
      if (!committed || planOperationalBookedStripeTestAttempt(committed, ownerId, now)?.outcome !== 'already_staged') {
        return respond({ result: 'unverified', payment: 'not_collected' }, 409);
      }
      return respond(staged);
    }

    if (preparesIntent) {
      const plan = planOperationalBookedStripeTestIntent(row.data, ownerId, now);
      const prepared = { result: 'checkout_intent_prepared', payment: 'not_collected' };
      const uncertain = () => respond({ result: 'checkout_intent_in_review', payment: 'not_collected' }, 409);
      if (plan?.outcome === 'already_prepared') return respond(prepared);
      let claimed: ReceiptRow;
      let intent: Awaited<ReturnType<typeof createOperationalBookedStripeTestIntent>>;
      if (recoverBookedLink) {
        // Recover only a previously saved claim. This port cannot create an intent.
        if (plan?.outcome !== 'in_review') return unavailable();
        claimed = row.data;
        intent = await findOperationalBookedStripeTestIntent(plan.prepared, plan.attemptId);
      } else {
        if (plan?.outcome === 'in_review') return uncertain();
        if (plan?.outcome !== 'claim') return respond({ result: 'unverified', payment: 'not_collected' }, 409);
        const savedClaim = await writeExactCheckoutContext(db, row.data, plan.nextContext, now);
        const readback = savedClaim && planOperationalBookedStripeTestIntent(savedClaim, ownerId, now);
        if (!savedClaim || readback?.outcome !== 'in_review' || readback.attemptId !== plan.attemptId) return uncertain();
        claimed = savedClaim;
        intent = await createOperationalBookedStripeTestIntent(plan.prepared, plan.attemptId);
      }
      if (intent.outcome !== 'intent_prepared') return uncertain();
      const linkedAt = Date.now();
      const link = planOperationalBookedStripeTestIntent(claimed, ownerId, linkedAt, { intentId: intent.intentId });
      if (link?.outcome !== 'link') return uncertain();
      const committed = await writeExactCheckoutContext(db, claimed, link.nextContext, linkedAt);
      return committed && planOperationalBookedStripeTestIntent(committed, ownerId, linkedAt)?.outcome === 'already_prepared'
        ? respond(prepared) : uncertain();
    }

    if (confirmBooked || reconcileBooked) {
      const verified = { result: 'checkout_test_payment_verified', payment: 'not_collected' };
      const uncertain = () => respond({ result: 'checkout_confirmation_in_review', payment: 'not_collected' }, 409);
      const plan = planOperationalBookedStripeTestConfirmation(row.data, ownerId, now);
      if (plan.outcome === 'already_verified') return respond(verified);
      let claimed: ReceiptRow;
      let outcome: Awaited<ReturnType<typeof confirmOperationalBookedStripeTestIntent>>;
      if (reconcileBooked) {
        if (plan.outcome !== 'in_review') return unavailable();
        claimed = row.data;
        // Poll only the exact existing claim. This SDK port cannot confirm or create.
        outcome = await reconcileOperationalBookedStripeTestIntent(plan.prepared, plan.attemptId, plan.intentId);
      } else {
        if (plan.outcome === 'in_review') return uncertain();
        if (plan.outcome !== 'claim') return respond({ result: 'unverified', payment: 'not_collected' }, 409);
        const savedClaim = await writeExactCheckoutContext(db, row.data, plan.nextContext, now);
        const binding = { attemptId: plan.attemptId, intentId: plan.intentId };
        if (!savedClaim || planOperationalBookedStripeTestConfirmation(savedClaim, ownerId, now, binding).outcome !== 'verify') {
          return uncertain();
        }
        claimed = savedClaim;
        outcome = await confirmOperationalBookedStripeTestIntent(plan.prepared, plan.attemptId, plan.intentId);
      }
      if (outcome.outcome !== 'test_payment_verified') return uncertain();
      const verifiedAt = Date.now();
      const record = planOperationalBookedStripeTestConfirmation(claimed, ownerId, verifiedAt, {
        attemptId: plan.attemptId, intentId: plan.intentId,
      });
      if (record.outcome !== 'verify') return uncertain();
      const committed = await writeExactCheckoutContext(db, claimed, record.nextContext, verifiedAt);
      return committed && planOperationalBookedStripeTestConfirmation(committed, ownerId, verifiedAt).outcome === 'already_verified'
        ? respond(verified) : uncertain();
    }

    const scope = readStagedOperationalVisitCheckoutScope(row.data, ownerId, now);
    if (!scope) return respond({ result: 'unverified', payment: 'not_collected' }, 409);
    const result = preset
      ? await recordVerifiedOperationalVisitStripeTestLink(scope, { scope, ...preset })
      : await readRecordedOperationalVisitStripeTestResult(scope);
    if (result === 'unavailable') return unavailable();
    return respond({ result, payment: 'not_collected' }, result === 'unverified' ? 409 : 200);
  } catch {
    return respond({ result: 'unverified', payment: 'not_collected' }, 503);
  }
}
