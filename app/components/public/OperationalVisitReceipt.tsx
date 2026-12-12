'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { saveRepeatVisitPreference } from '@/lib/repeat-visit-preference';
import { repeatVisitRequestPath } from '@/lib/visit-link';
import { previewVisitTip, suggestedVisitTipPercent, visitRating, visitRatingLabels, visitRatings, visitReview, visitTipChoice, visitTipOptionalMessage, visitOptionalTipChoices, visitTipPercent, visitTipRates, visitTipThankYou, type VisitRating, type VisitReview, type VisitTipPercent } from '@/lib/visit-feedback';
import { easternVisitDate } from '@/lib/visit-scheduling';
import { runVisitBankVerification } from '@/lib/stripe-visit-bank-verification';
import { stripeOrdinaryTipIssuerVerificationResult, stripeIssuerVerificationResult, stripeTestTipIssuerVerificationResult, visitChargeAuthorizationResult, visitChargeStatusSchema, visitPaymentPrepareResultSchema, visitPaymentReviewSchema } from '@/lib/visit-payment-review';
import { formatVisitPrice, visitBookingHoldPolicy } from '@/lib/visit-pricing';

const amount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const receiptFields = z.object({
  revision: amount, outcome: z.enum(['completed', 'no_answer', 'travel_cancellation']),
  travelMinutes: amount, onSiteMinutes: amount, travelCents: amount, onSiteCents: amount, totalCents: amount,
  payment: z.enum(['not_collected', 'verified_at_checkout']), rating: visitRating.nullable(), review: visitReview.nullable(), tipAllowed: z.boolean(), tip: visitTipChoice.nullable(),
  testPaymentStatus: z.literal('verified').optional(),
  testPaymentApproval: z.enum(['required', 'approved']).optional(),
  rebookingDismissed: z.boolean().default(false),
}).strict();
type PaymentReview = z.infer<typeof visitPaymentReviewSchema>;
const paymentPreparationCopy: Record<NonNullable<PaymentReview['preparation']>, string> = {
  not_prepared: 'Total approved. Payment has not been prepared.',
  preparation_pending: 'Total approved. Payment preparation is not yet verified.',
  prepared: 'Payment prepared. No payment is recorded yet.',
  needs_attention: 'Payment preparation needs attention. No payment is recorded here.',
};

type ReplacementStage = NonNullable<PaymentReview['replacement']>;
const replacementCopy: Record<ReplacementStage, string> = {
  authorize: 'Your total is more than the original booking hold. A new temporary hold is needed for the full total.',
  check_authorization: 'Check whether your new hold was authorized before continuing.',
  verify_bank: 'Your bank needs you to verify the new hold. This does not pay for your visit.',
  ready_to_pay: 'Your new hold is verified. Your original hold will be released without charge before this payment is collected.',
  check_payment: 'Check the payment status before taking another payment action.',
  needs_attention: 'We could not verify the new hold or its payment. Reload your summary for the latest status.',
};

type PaymentStatus = z.infer<typeof visitChargeStatusSchema>['outcome'];
const paymentStatusCopy: Record<PaymentStatus, string> = {
  paid: 'Payment verified.',
  issuer_verification_required: 'Your bank needs you to verify this payment.',
  processing: 'Payment is processing. Check the status before taking another payment action.',
  not_paid: 'Your card did not complete the payment.',
  canceled: 'Payment was canceled.',
  not_confirmed: 'Payment has not been confirmed.',
  unverified: 'Payment status could not be verified. Check the status before taking another payment action.',
};

const ordinaryTestPaymentStatus = z.enum(['verified', 'awaiting_confirmation', 'needs_review', 'not_recorded', 'unavailable']);
const ordinaryTipState = z.object({ percent: visitTipPercent, tipCents: amount.positive(), paymentRevision: amount,
  state: z.enum(['not_authorized', 'authorized', 'preparation_claimed', 'prepared', 'settlement_pending', 'paid']),
  canPrepare: z.literal(true).optional(), canRecover: z.literal(true).optional(),
  canPay: z.literal(true).optional(), canCheck: z.literal(true).optional(), canVerifyWithBank: z.literal(true).optional(),
}).strict().refine(tip => (!tip.canPrepare || tip.state === 'authorized') && (!tip.canRecover || tip.state === 'preparation_claimed')
  && (!tip.canPay || tip.state === 'prepared') && ((!tip.canCheck && !tip.canVerifyWithBank) || tip.state === 'settlement_pending'));
const receiptSchema = receiptFields.extend({ ordinaryTestPaymentStatus: ordinaryTestPaymentStatus.optional(),
  ordinaryTip: ordinaryTipState.optional() }).strict().refine(receipt => (
  receipt.totalCents === receipt.travelCents + receipt.onSiteCents
  && (receipt.payment !== 'verified_at_checkout' || (receipt.outcome !== 'no_answer' && receipt.totalCents > 0
    && !receipt.testPaymentStatus && !receipt.testPaymentApproval && !receipt.ordinaryTestPaymentStatus))
  && (!receipt.ordinaryTip || (receipt.payment === 'verified_at_checkout' && receipt.tip?.percent === receipt.ordinaryTip.percent
    && receipt.tip.cents === receipt.ordinaryTip.tipCents && receipt.ordinaryTip.percent > 0))
  && (!receipt.testPaymentApproval || (receipt.outcome === 'completed' && receipt.totalCents > 0))
  && (!receipt.testPaymentStatus || receipt.testPaymentApproval === 'approved')
  && (!receipt.ordinaryTestPaymentStatus || (receipt.outcome === 'completed' && receipt.totalCents > 0
    && !receipt.testPaymentStatus && !receipt.testPaymentApproval))
  && (receipt.outcome !== 'travel_cancellation' || (receipt.onSiteCents === 0 && receipt.onSiteMinutes === 0
    && receipt.rating === null && receipt.review === null && !receipt.tip && !receipt.ordinaryTip))
  && (!receipt.review || (receipt.rating !== null && receipt.outcome === 'completed'))
  && receipt.tipAllowed === (receipt.outcome === 'completed')
  && (!receipt.rebookingDismissed || (receipt.outcome === 'completed' && (receipt.tip !== null || receipt.payment === 'verified_at_checkout')))
  && (!receipt.tip || (receipt.tipAllowed && receipt.tip.cents === previewVisitTip(receipt.onSiteCents, receipt.tip.percent)))
));
const safeReadOnlyReceipt = (receipt: z.infer<typeof receiptFields>) =>
  receipt.totalCents === receipt.travelCents + receipt.onSiteCents && receipt.payment === 'not_collected' && !receipt.tipAllowed
  && receipt.tip === null && receipt.rating === null && receipt.review === null && !receipt.rebookingDismissed
  && !receipt.testPaymentStatus && !receipt.testPaymentApproval;
const fictionalCheckoutFields = z.object({ revision: amount, totalCents: amount, charge: z.literal('disabled') });
const fictionalNextVisit = z.discriminatedUnion('choice', [
  z.object({ choice: z.literal('not_now') }).strict(),
  z.object({ choice: z.literal('preferred_date'), date: z.iso.date() }).strict(),
]);
const fictionalHoldCheckout = z.union([
  fictionalCheckoutFields.extend({ stage: z.enum(['review_total', 'replacement_required', 'choose_tip']) }).strict(),
  fictionalCheckoutFields.extend({ stage: z.literal('tip_saved'),
    tip: z.object({ percent: visitTipPercent, cents: amount }).strict(), nextVisit: fictionalNextVisit.nullable() }).strict(),
]);
const readOnlyReceiptSchema = receiptFields.extend({ fictionalHoldCheckout: fictionalHoldCheckout.optional() }).strict().refine(receipt => {
  const state = receipt.fictionalHoldCheckout;
  return safeReadOnlyReceipt(receipt) && (!state || (receipt.outcome === 'completed' && state.revision === receipt.revision
    && state.totalCents === receipt.totalCents && state.totalCents > 0
    && (state.stage !== 'tip_saved' || state.tip.cents === previewVisitTip(receipt.onSiteCents, state.tip.percent))));
});
const testHoldPreviewReceiptSchema = receiptFields.extend({
  testHoldCheckout: z.enum(['ready_to_confirm', 'check_payment', 'replacement_required', 'hold_expired',
    'ready_for_replacement', 'check_replacement', 'replacement_recorded',
    'ready_to_settle_replacement', 'check_replacement_settlement']),
}).strict().refine(receipt => safeReadOnlyReceipt(receipt) && receipt.outcome === 'completed' && receipt.totalCents > 0
  && (receipt.testHoldCheckout === 'hold_expired'
    || (receipt.totalCents > visitBookingHoldPolicy.amountCents) === !['ready_to_confirm', 'check_payment'].includes(receipt.testHoldCheckout)));
type TestHoldReceipt = z.infer<typeof testHoldPreviewReceiptSchema>;
const exactTestTip = z.object({ percent: visitTipPercent, cents: amount }).strict();
const testTipPreparation = z.enum(['prepare', 'check']).optional();
const testTipConfirmation = z.enum(['ready', 'execute', 'check']).optional();
const testHoldTipReview = z.object({ saved: exactTestTip.nullable(), preparation: testTipPreparation, confirmation: z.enum(['execute', 'check']).optional() }).strict()
  .refine(tip => (!tip.preparation || (tip.saved !== null && tip.saved.percent > 0 && tip.saved.cents > 0))
    && (!tip.confirmation || tip.preparation === 'check'));
const testTipPreparationReply = z.object({
  revision: amount, totalCents: amount, tipCents: amount, charge: z.literal('disabled'),
  outcome: z.enum(['test_hold_tip_prepared', 'test_hold_tip_preparation_unverified', 'test_hold_tip_not_prepared', 'test_hold_tip_confirmation_recorded']),
  confirmation: testTipConfirmation,
}).strict().refine(result => (result.confirmation !== 'ready' || result.outcome === 'test_hold_tip_prepared')
  && (result.outcome !== 'test_hold_tip_confirmation_recorded' || ['execute', 'check'].includes(result.confirmation ?? '')));
const testTipConfirmationReply = z.object({
  revision: amount, totalCents: amount, tipCents: amount, charge: z.literal('disabled'),
  confirmation: z.literal('execute').optional(),
  outcome: z.enum(['test_hold_tip_confirmation_saved', 'test_hold_tip_settlement_verified',
    'test_hold_tip_settlement_unverified', 'test_hold_tip_not_confirmed', 'test_hold_tip_issuer_verification_required']),
}).strict().refine(result => !result.confirmation || result.outcome === 'test_hold_tip_confirmation_saved');
const testTipConfirmationCopy: Record<z.infer<typeof testTipConfirmationReply>['outcome'], string> = {
  test_hold_tip_confirmation_saved: 'Thanks. Your test tip confirmation was saved. No real money was charged.',
  test_hold_tip_settlement_verified: 'Thank you. The test tip payment was verified. No real money was charged.',
  test_hold_tip_settlement_unverified: 'Test tip payment was not verified. You can check its status again.',
  test_hold_tip_issuer_verification_required: 'Your test card needs bank verification. No real money will be collected.',
  test_hold_tip_not_confirmed: 'No saved test tip confirmation was found. Reload your summary before trying again.',
};
const testTipPreparationCopy: Record<z.infer<typeof testTipPreparationReply>['outcome'], string> = {
  test_hold_tip_prepared: 'Your test tip was prepared. No tip was collected.',
  test_hold_tip_confirmation_recorded: 'A test tip confirmation was recorded. Check its payment status.',
  test_hold_tip_preparation_unverified: 'Test tip preparation could not be verified. No tip was collected. You can check its status.',
  test_hold_tip_not_prepared: 'No test tip attempt was found. Reload your summary before trying again.',
};
const savedTestHoldTip = z.object({ revision: amount, totalCents: amount, charge: z.literal('disabled'),
  outcome: z.literal('test_hold_tip_choice_saved'), tipChoice: exactTestTip, preparation: testTipPreparation }).strict();
const testHoldResultFields = z.object({ revision: amount, totalCents: amount, charge: z.literal('disabled') });
const testHoldResult = z.discriminatedUnion('outcome', [
  testHoldResultFields.extend({ outcome: z.literal('test_hold_capture_unverified') }).strict(),
  testHoldResultFields.extend({ outcome: z.literal('test_hold_replacement_unverified') }).strict(),
  testHoldResultFields.extend({ outcome: z.literal('test_hold_replacement_recorded'), canSettle: z.literal(true).optional() }).strict(),
  testHoldResultFields.extend({ outcome: z.literal('test_original_hold_release_verified') }).strict(),
  testHoldResultFields.extend({ outcome: z.literal('test_hold_replacement_capture_verified'), optionalTip: testHoldTipReview.optional() }).strict(),
  testHoldResultFields.extend({ outcome: z.literal('test_hold_replacement_settlement_unverified') }).strict(),
  testHoldResultFields.extend({ outcome: z.literal('test_hold_capture_verified'), releasedRemainderCents: amount, optionalTip: testHoldTipReview.optional() }).strict(),
]);
const previewPaymentStatus = z.enum(['verified', 'unverified', 'unavailable']);
const hostedPreviewFields = receiptFields.extend({
  previewFollowupEnabled: z.literal(true).optional(),
  previewRebookingDate: z.iso.date().nullable().optional(),
}).strict();
const safeHostedFollowupReceipt = (receipt: z.infer<typeof hostedPreviewFields>) =>
  receipt.outcome === 'completed' && receipt.payment === 'not_collected' && receipt.totalCents === receipt.travelCents + receipt.onSiteCents
  && !receipt.tipAllowed && receipt.tip === null && receipt.review === null
  && !receipt.testPaymentStatus && !receipt.testPaymentApproval
  && !(receipt.rebookingDismissed && receipt.previewRebookingDate)
  && (receipt.previewFollowupEnabled === true ? receipt.previewRebookingDate !== undefined
    : receipt.rating === null && !receipt.rebookingDismissed && receipt.previewRebookingDate === undefined);
const hostedPreviewReceiptSchema = hostedPreviewFields.extend({ previewPaymentStatus }).strict().refine(receipt =>
  safeHostedFollowupReceipt(receipt) && (receipt.previewPaymentStatus !== 'verified' || receipt.totalCents > 0));
const savedHostedFollowup = hostedPreviewFields.extend({ previewFollowupEnabled: z.literal(true) }).strict()
  .refine(safeHostedFollowupReceipt);
type Receipt = z.infer<typeof receiptSchema> & {
  previewPaymentStatus?: z.infer<typeof previewPaymentStatus>;
  previewFollowupEnabled?: true;
  previewRebookingDate?: string | null;
  fictionalHoldCheckout?: z.infer<typeof fictionalHoldCheckout>;
};
const ordinaryTestPaymentCopy: Record<z.infer<typeof ordinaryTestPaymentStatus>, string> = {
  awaiting_confirmation: 'A test payment attempt is recorded, but Stripe has not confirmed it here. No real payment was taken.',
  verified: 'Stripe test payment verified for this visit. No real payment was taken.',
  needs_review: 'Stripe test payment needs review. No real payment was taken.',
  not_recorded: 'No Stripe test payment was recorded for this visit. No real payment was taken.',
  unavailable: 'Stripe test payment verification is unavailable. No real payment was taken.',
};
const previewPaymentCopy: Record<NonNullable<Receipt['previewPaymentStatus']>, string> = {
  verified: 'Stripe test payment verified. No real payment was taken.',
  unverified: 'Stripe test payment not verified. No real payment was taken.',
  unavailable: 'Stripe test payment verification is unavailable. No real payment was taken.',
};
const previewDateSchema = z.iso.date();
type Feedback = { action: 'plan_rebooking'; date: string } | { action: 'rating'; rating: VisitRating } | { action: 'review'; review: VisitReview } | { action: 'withdraw_review_permission' } | { action: 'tip'; percent: VisitTipPercent } | { action: 'withdraw_tip' } | { action: 'dismiss_rebooking' } | { action: 'approve_test_payment'; totalCents: number };
const faces = { happy: '🙂', okay: '😐', unhappy: '🙁' };

function VisitSummaryTotals({ totals }: { totals: Pick<PaymentReview, 'travelMinutes' | 'onSiteMinutes' | 'travelCents' | 'onSiteCents' | 'totalCents'> }) {
  return <dl className="space-y-2">
        <div className="flex justify-between gap-2"><dt>Travel · {totals.travelMinutes} min</dt><dd>{formatVisitPrice(totals.travelCents)}</dd></div>
        <div className="flex justify-between gap-2"><dt>On site · {totals.onSiteMinutes} min</dt><dd>{formatVisitPrice(totals.onSiteCents)}</dd></div>
        <div className="flex justify-between gap-2"><dt>Visit total</dt><dd>{formatVisitPrice(totals.totalCents)}</dd></div>
      </dl>;
}

export default function OperationalVisitReceipt({ reference, readOnly = false, hostedPreview = false, hostedFollowup = false, testHoldPreview = false }: {
  reference: string; readOnly?: boolean; hostedPreview?: boolean; hostedFollowup?: boolean; testHoldPreview?: boolean;
}) {
  const observationOnly = readOnly || hostedPreview || testHoldPreview;
  const endpoint = '/api/visit-requests/operational/receipt/' + encodeURIComponent(reference);
  const [receipt, setReceipt] = useState<Receipt>();
  const [holdReceipt, setHoldReceipt] = useState<TestHoldReceipt>();
  const [holdVerified, setHoldVerified] = useState<number | 'replacement'>();
  const [originalTestHoldReleased, setOriginalTestHoldReleased] = useState(false);
  const [holdTip, setHoldTip] = useState<z.infer<typeof testHoldTipReview>>();
  const [tipConfirmation, setTipConfirmation] = useState<z.infer<typeof testTipConfirmation>>();
  const [tipConfirmationOutcome, setTipConfirmationOutcome] = useState<z.infer<typeof testTipConfirmationReply>['outcome']>();
  const [testTipPreparationOutcome, setTestTipPreparationOutcome] = useState<z.infer<typeof testTipPreparationReply>['outcome']>();
  const [holdTipPercent, setHoldTipPercent] = useState<VisitTipPercent>();
  const [acknowledgeTestHoldOverlap, setAcknowledgeTestHoldOverlap] = useState(false);
  const [acknowledgeLiveHoldOverlap, setAcknowledgeLiveHoldOverlap] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>();
  const [paymentReview, setPaymentReview] = useState<PaymentReview>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [recheck, setRecheck] = useState(0);
  const [ordinaryStatusNeedsReload, setOrdinaryStatusNeedsReload] = useState(false);
  const [percent, setPercent] = useState<VisitTipPercent | null>(null);
  const [previewDate, setPreviewDate] = useState<string>();
  const [nextDate, setNextDate] = useState('');
  const [nextTime, setNextTime] = useState('');
  const [comment, setComment] = useState('');
  const [share, setShare] = useState(false);
  const [named, setNamed] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const reviewChoice = visitReview.safeParse(!share ? { permission: 'private', comment }
    : named ? { permission: 'named', comment, displayName } : { permission: 'anonymous', comment });
  const active = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch(endpoint, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Receipt unavailable');
        const body: unknown = await response.json();
        if (testHoldPreview) {
          const result = testHoldPreviewReceiptSchema.safeParse(body);
          if (!result.success) throw new Error('Unverified test receipt');
          if (!controller.signal.aborted) setHoldReceipt(result.data);
          return;
        }
        const review = !observationOnly && visitPaymentReviewSchema.safeParse(body);
        if (review && review.success) {
          if (!controller.signal.aborted) {
            setReceipt(undefined);
            setPaymentReview(review.data);
            setAcknowledgeLiveHoldOverlap(false);
          }
          return;
        }
        const parsed = (hostedPreview ? hostedPreviewReceiptSchema : observationOnly ? readOnlyReceiptSchema : receiptSchema).safeParse(body);
        if (!parsed.success) throw new Error('Unverified receipt');
        if (!controller.signal.aborted) {
          setPaymentReview(undefined);
          setReceipt(parsed.data);
        }
      } catch {
        if (!controller.signal.aborted) setMessage('Could not verify your visit summary.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void read();
    return () => controller.abort();
  }, [endpoint, hostedPreview, observationOnly, recheck, testHoldPreview]);

  const followupEnabled = hostedPreview && hostedFollowup && receipt?.previewFollowupEnabled === true;

  async function save(choice: Feedback) {
    if (!receipt || active.current || message) return;
    if (choice.action === 'plan_rebooking' && !followupEnabled) return;
    if (observationOnly && (!followupEnabled
      || (choice.action === 'rating' ? receipt.rating !== null
        : choice.action === 'dismiss_rebooking' ? receipt.rebookingDismissed
        : choice.action === 'plan_rebooking' ? !previewDateSchema.safeParse(choice.date).success
          || choice.date === receipt.previewRebookingDate : true))) return;
    active.current = true;
    setBusy(true);
    try {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store',
        ...(followupEnabled ? { credentials: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer' } as const : {}),
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...choice, revision: receipt.revision }) });
      const body: unknown = response.ok ? await response.json() : null;
      if (followupEnabled) {
        const saved = savedHostedFollowup.safeParse(body);
        if (!saved.success || saved.data.revision !== receipt.revision + 1
          || saved.data.travelMinutes !== receipt.travelMinutes || saved.data.onSiteMinutes !== receipt.onSiteMinutes
          || saved.data.travelCents !== receipt.travelCents || saved.data.onSiteCents !== receipt.onSiteCents
          || saved.data.totalCents !== receipt.totalCents
          || (choice.action === 'rating' ? saved.data.rating !== choice.rating
            || saved.data.rebookingDismissed !== receipt.rebookingDismissed || saved.data.previewRebookingDate !== receipt.previewRebookingDate
            : saved.data.rating !== receipt.rating || (choice.action === 'dismiss_rebooking'
              ? !saved.data.rebookingDismissed || saved.data.previewRebookingDate !== null
              : choice.action !== 'plan_rebooking' || saved.data.rebookingDismissed || saved.data.previewRebookingDate !== choice.date))) {
          throw new Error('Unverified test follow-up');
        }
        setReceipt({ ...saved.data, previewPaymentStatus: receipt.previewPaymentStatus });
        setPreviewDate(undefined);
        return;
      }
      const parsed = receiptSchema.safeParse(body);
      if (!parsed.success || parsed.data.payment !== receipt.payment
        || (receipt.payment === 'verified_at_checkout' && (parsed.data.totalCents !== receipt.totalCents
          || parsed.data.travelCents !== receipt.travelCents || parsed.data.onSiteCents !== receipt.onSiteCents))
        || parsed.data.revision < receipt.revision || parsed.data.revision > receipt.revision + 1
        || (choice.action === 'rating' ? parsed.data.rating !== choice.rating
          : choice.action === 'review' ? JSON.stringify(parsed.data.review) !== JSON.stringify(choice.review)
          : choice.action === 'withdraw_review_permission' ? parsed.data.review?.permission !== 'private' || parsed.data.review.comment !== receipt.review?.comment
          : choice.action === 'tip' ? parsed.data.tip?.percent !== choice.percent
          : choice.action === 'withdraw_tip' ? parsed.data.tip?.percent !== 0 || parsed.data.tip.cents !== 0
            || parsed.data.totalCents !== receipt.totalCents || parsed.data.rebookingDismissed !== receipt.rebookingDismissed
          : choice.action === 'approve_test_payment' ? parsed.data.testPaymentApproval !== 'approved'
            || parsed.data.revision !== receipt.revision || parsed.data.totalCents !== choice.totalCents
          : !parsed.data.rebookingDismissed)) {
        throw new Error('Unverified change');
      }
      // A feedback acknowledgement is not a fresh payment-evidence read.
      // Clear prior evidence instead of carrying it into a changed revision.
      if (receipt.ordinaryTestPaymentStatus || parsed.data.ordinaryTestPaymentStatus) setOrdinaryStatusNeedsReload(true);
      setReceipt({ ...parsed.data, ordinaryTestPaymentStatus: undefined });
    } catch {
      setMessage('Could not verify your choice. Reload the summary before trying again.');
    } finally {
      setBusy(false);
      active.current = false;
    }
  }

  async function actOnOrdinaryTip(step: 'authorize' | 'prepare' | 'pay' | 'check' | 'bank') {
    const tip = receipt?.ordinaryTip;
    if (!receipt || !tip || observationOnly || active.current || message) return;
    if (step === 'authorize' ? tip.state !== 'not_authorized'
      : step === 'prepare' ? !tip.canPrepare && !tip.canRecover : step === 'pay' ? !tip.canPay
      : step === 'bank' ? !tip.canVerifyWithBank : !tip.canCheck) return;
    const action = step === 'authorize' ? { action: 'authorize_ordinary_paid_tip', authorizeExactTip: true }
      : step === 'prepare' ? { action: 'prepare_ordinary_paid_tip' }
        : step === 'pay' ? { action: 'execute_ordinary_paid_tip', confirmExactTip: true } : { action: 'read_ordinary_paid_tip' };
    active.current = true;
    setBusy(true);
    const request = async (requested: Record<string, unknown>) => {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', credentials: 'same-origin',
        redirect: 'error', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...requested, percent: tip.percent, tipCents: tip.tipCents, paymentRevision: tip.paymentRevision }),
      });
      return response.ok ? await response.json() : null;
    };
    try {
      if (step === 'bank') {
        const bank = stripeOrdinaryTipIssuerVerificationResult.safeParse(
          await request({ action: 'start_ordinary_paid_tip_bank_verification', confirmExactTip: true }));
        if (!bank.success || bank.data.revision !== tip.paymentRevision || bank.data.totalCents !== receipt.totalCents
          || bank.data.tipCents !== tip.tipCents) throw new Error('Tip bank verification not available');
        try { await runVisitBankVerification(bank.data); } catch { /* Always check the exact saved amount below. */ }
      }
      const next = receiptSchema.safeParse(await request(action));
      if (!next.success || next.data.payment !== 'verified_at_checkout' || next.data.totalCents !== receipt.totalCents
        || next.data.revision !== receipt.revision || !next.data.ordinaryTip
        || (step === 'authorize' ? next.data.ordinaryTip.state !== 'authorized'
          : step === 'prepare' ? next.data.ordinaryTip.state !== 'prepared'
          : !['settlement_pending', 'paid'].includes(next.data.ordinaryTip.state))
        || next.data.ordinaryTip.percent !== tip.percent || next.data.ordinaryTip.tipCents !== tip.tipCents
        || next.data.ordinaryTip.paymentRevision !== tip.paymentRevision) throw new Error('Tip approval not verified');
      setReceipt(next.data);
    } catch { setMessage('Could not verify your tip status. Reload the summary to check.'); }
    finally { active.current = false; setBusy(false); }
  }

  async function approveTotal() {
    if (!paymentReview || paymentReview.funding === 'booking_hold_replacement' || paymentReview.approval !== 'required' || observationOnly || active.current || message) return;
    active.current = true;
    setBusy(true);
    try {
      const { revision, totalCents } = paymentReview;
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', credentials: 'same-origin',
        redirect: 'error', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve_visit_total', revision, totalCents }) });
      const confirmed = visitPaymentReviewSchema.safeParse(response.ok ? await response.json() : null);
      if (!confirmed.success || confirmed.data.approval !== 'approved' || confirmed.data.revision !== revision
        || confirmed.data.totalCents !== totalCents || confirmed.data.travelCents !== paymentReview.travelCents
        || confirmed.data.onSiteCents !== paymentReview.onSiteCents || confirmed.data.travelMinutes !== paymentReview.travelMinutes
        || confirmed.data.onSiteMinutes !== paymentReview.onSiteMinutes) throw new Error('Approval not verified');
      setPaymentReview(confirmed.data);
    } catch {
      setMessage('Could not confirm your approval. Reload before trying again.');
    } finally {
      setBusy(false);
      active.current = false;
    }
  }

  async function preparePayment() {
    if (!paymentReview || paymentReview.funding === 'booking_hold_replacement' || paymentReview.approval !== 'approved' || observationOnly || active.current || message
      || (paymentReview.preparation !== 'not_prepared' && paymentReview.preparation !== 'preparation_pending')) return;
    active.current = true;
    setBusy(true);
    const { revision, totalCents } = paymentReview;
    const current = paymentReview;
    const post = async (action: 'stage_visit_payment' | 'prepare_visit_stripe_payment',
      expected: 'visit_payment_staged' | 'visit_stripe_payment_prepared') => {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', credentials: 'same-origin',
        redirect: 'error', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, revision, totalCents }) });
      const verified = visitPaymentPrepareResultSchema.safeParse(response.ok ? await response.json() : null);
      if (!verified.success || verified.data.outcome !== expected || verified.data.revision !== revision
        || verified.data.totalCents !== totalCents) throw new Error('Preparation not verified');
      return verified.data;
    };
    try {
      if (current.preparation === 'not_prepared') await post('stage_visit_payment', 'visit_payment_staged');
      const prepared = await post('prepare_visit_stripe_payment', 'visit_stripe_payment_prepared');
      setPaymentReview(value => value === current ? { ...current, preparation: 'prepared', checkout: prepared.checkout } : value);
    } catch {
      setMessage('Could not verify payment preparation. Reload your summary before trying again.');
    } finally {
      setBusy(false);
      active.current = false;
    }
  }

  async function advanceHoldReplacement(stage: ReplacementStage) {
    if (!paymentReview || paymentReview.funding !== 'booking_hold_replacement' || paymentReview.approval !== 'approved'
      || paymentReview.replacement !== stage || observationOnly || message || active.current
      || (stage === 'authorize' && !acknowledgeLiveHoldOverlap) || stage === 'needs_attention') return;
    const current = paymentReview;
    const { revision, totalCents } = current;
    const request = async (action: string, consent: object = {}): Promise<unknown> => {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', credentials: 'same-origin',
        redirect: 'error', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, revision, totalCents, ...consent }) });
      return response.ok ? await response.json() : null;
    };
    const exact = (value: { revision: number; totalCents: number }) =>
      value.revision === revision && value.totalCents === totalCents;
    const readReview = (body: unknown) => {
      const result = visitPaymentReviewSchema.safeParse(body);
      if (!result.success || !exact(result.data) || result.data.funding !== 'booking_hold_replacement'
        || !result.data.replacement || result.data.approval !== 'approved'
        || result.data.travelCents !== current.travelCents || result.data.onSiteCents !== current.onSiteCents
        || result.data.travelMinutes !== current.travelMinutes || result.data.onSiteMinutes !== current.onSiteMinutes) {
        throw new Error('Replacement not verified');
      }
      return result.data;
    };

    active.current = true;
    setBusy(true);
    setAcknowledgeLiveHoldOverlap(false);
    try {
      if (stage === 'authorize') {
        const recorded = readReview(await request('authorize_live_booking_hold_replacement', { acknowledgeHoldOverlap: true }));
        const checked = recorded.replacement === 'ready_to_pay'
          ? readReview(await request('read_live_booking_hold_replacement')) : recorded;
        if (checked.replacement === 'authorize') throw new Error('Replacement attempt not verified');
        setPaymentReview(checked);
      } else if (stage === 'verify_bank' || stage === 'check_authorization') {
        if (stage === 'verify_bank') {
          const bank = stripeIssuerVerificationResult.safeParse(await request('verify_live_booking_hold_replacement_with_bank'));
          if (!bank.success || !exact(bank.data)) throw new Error('Bank verification unavailable');
          try { await runVisitBankVerification(bank.data); } catch { /* Only the exact read below decides readiness. */ }
        }
        const checked = readReview(await request('read_live_booking_hold_replacement'));
        if (checked.replacement === 'authorize') throw new Error('Replacement attempt not verified');
        setPaymentReview(checked);
      } else {
        const body = stage === 'ready_to_pay'
          ? await request('pay_live_booking_hold_replacement', { authorizeExactCharge: true })
          : await request('read_live_booking_hold_replacement_payment');
        const result = visitChargeStatusSchema.safeParse(body);
        if (result.success && exact(result.data) && result.data.outcome === 'paid' && result.data.followupReady === true) {
          reloadSummary();
          return;
        }
        const checked = readReview(body);
        // Do not offer another payment after a possibly dispatched payment.
        if (checked.replacement !== 'check_payment' && checked.replacement !== 'needs_attention') {
          throw new Error('Replacement payment status not verified');
        }
        setPaymentReview(checked);
      }
    } catch {
      setPaymentReview(value => value === current ? { ...current, replacement:
        stage === 'ready_to_pay' || stage === 'check_payment' ? 'check_payment' : 'check_authorization' } : value);
    } finally {
      setBusy(false);
      active.current = false;
    }
  }

  async function checkout(action: 'pay' | 'check' | 'bank') {
    if (!paymentReview || paymentReview.funding === 'booking_hold_replacement' || observationOnly || active.current || message || !paymentReview.checkout
      || (action === 'pay' && (paymentReview.checkout !== 'ready_to_pay' || paymentStatus))
      || (action === 'bank' && paymentStatus !== 'issuer_verification_required')) return;
    active.current = true;
    setBusy(true);
    const { revision, totalCents } = paymentReview;
    const request = async (name: string, attributes: object = {}): Promise<unknown> => {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', credentials: 'same-origin',
        redirect: 'error', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: name, revision, totalCents, ...attributes }) });
      return response.ok ? await response.json() : null;
    };
    const matches = (result: { revision: number; totalCents: number }) => result.revision === revision && result.totalCents === totalCents;
    try {
      if (paymentReview.funding === 'booking_hold') {
        if (action === 'bank') return;
        const status = visitChargeStatusSchema.safeParse(await request(action === 'pay' ? 'capture_live_booking_hold'
          : 'read_live_booking_hold_capture', action === 'pay' ? { authorizeExactCharge: true } : {}));
        if (!status.success || !matches(status.data)) throw new Error('Hold payment status not verified');
        if (status.data.outcome === 'paid' && status.data.followupReady) reloadSummary();
        else setPaymentStatus(status.data.outcome);
        return;
      }
      if (action === 'pay') {
        const authorized = visitChargeAuthorizationResult.safeParse(await request('authorize_prepared_visit_payment', { authorizeExactCharge: true }));
        if (!authorized.success || !matches(authorized.data)) throw new Error('Authorization not verified');
      }
      if (action === 'bank') {
        const bank = stripeIssuerVerificationResult.safeParse(await request('start_visit_bank_verification'));
        if (!bank.success || !matches(bank.data)) throw new Error('Verification unavailable');
        // Even a failed/closed challenge can be followed by a read-only check.
        try { await runVisitBankVerification(bank.data); } catch { /* Server status below is authoritative. */ }
      }
      const status = visitChargeStatusSchema.safeParse(await request(action === 'pay'
        ? 'confirm_authorized_visit_payment' : 'read_authorized_visit_payment'));
      if (!status.success || !matches(status.data)) throw new Error('Status not verified');
      if (status.data.outcome === 'paid' && status.data.followupReady === true) reloadSummary();
      else setPaymentStatus(status.data.outcome);
    } catch {
      setPaymentStatus('unverified');
    } finally {
      setBusy(false);
      active.current = false;
    }
  }

  async function testHoldCheckout() {
    if (!testHoldPreview || !holdReceipt || active.current || message || holdVerified !== undefined) return;
    const { revision, totalCents, testHoldCheckout } = holdReceipt;
    const base = { revision, totalCents };
    const choice = testHoldCheckout === 'ready_to_confirm' ? { ...base, action: 'capture_test_booking_hold', confirmExactTestTotal: true }
      : testHoldCheckout === 'check_payment' ? { ...base, action: 'check_test_booking_hold_capture' }
        : testHoldCheckout === 'ready_for_replacement' && acknowledgeTestHoldOverlap
          ? { ...base, action: 'authorize_test_hold_replacement', confirmExactTestTotal: true, acknowledgeTemporaryOverlap: true }
          : testHoldCheckout === 'check_replacement' ? { ...base, action: 'check_test_hold_replacement' }
            : testHoldCheckout === 'ready_to_settle_replacement'
              ? { ...base, action: 'settle_test_hold_replacement', confirmExactTestTotal: true }
              : testHoldCheckout === 'check_replacement_settlement' ? { ...base, action: 'check_test_hold_replacement_settlement' } : null;
    if (!choice) return;
    const replacement = testHoldCheckout === 'ready_for_replacement' || testHoldCheckout === 'check_replacement';
    const settlement = testHoldCheckout === 'ready_to_settle_replacement' || testHoldCheckout === 'check_replacement_settlement';
    active.current = true;
    setBusy(true);
    try {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(choice) });
      const parsed = testHoldResult.safeParse(response.ok ? await response.json() : null);
      if (!parsed.success || parsed.data.revision !== revision || parsed.data.totalCents !== totalCents) throw new Error('Test checkout unverified');
      if (replacement && parsed.data.outcome === 'test_hold_replacement_recorded') {
        setHoldReceipt({ ...holdReceipt, testHoldCheckout: parsed.data.canSettle ? 'ready_to_settle_replacement' : 'replacement_recorded' });
      } else if (settlement && parsed.data.outcome === 'test_hold_replacement_capture_verified') {
        setHoldVerified('replacement');
        setHoldTip(parsed.data.optionalTip);
        setTipConfirmation(parsed.data.optionalTip?.confirmation);
      } else if (settlement && parsed.data.outcome === 'test_original_hold_release_verified') {
        setOriginalTestHoldReleased(true);
        setHoldReceipt({ ...holdReceipt, testHoldCheckout: 'ready_to_settle_replacement' });
      } else if (!replacement && !settlement && parsed.data.outcome === 'test_hold_capture_verified'
        && parsed.data.releasedRemainderCents === visitBookingHoldPolicy.amountCents - totalCents) {
        setHoldVerified(parsed.data.releasedRemainderCents);
        setHoldTip(parsed.data.optionalTip);
        setTipConfirmation(parsed.data.optionalTip?.confirmation);
      } else throw new Error('Test checkout unverified');
    } catch {
      setMessage(replacement ? 'Replacement test hold not verified. Reload your summary to see whether an attempt was recorded.'
        : 'Test payment not verified. Reload your summary to see whether an attempt was recorded.');
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  const holdTipOptions = holdReceipt ? visitOptionalTipChoices(holdReceipt.onSiteCents) : [];
  const selectedHoldTip = holdTipOptions.find(option => option.percent ===
    (holdTipPercent ?? suggestedVisitTipPercent(holdReceipt?.onSiteCents ?? 0)));

  async function saveHoldTip() {
    if (!testHoldPreview || !holdReceipt || !holdTip || holdTip.saved || holdVerified === undefined
      || !selectedHoldTip || active.current || message) return;
    active.current = true;
    setBusy(true);
    const { revision, totalCents } = holdReceipt;
    const { percent, cents } = selectedHoldTip;
    try {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save_test_hold_tip_choice', confirmChoice: true, revision, totalCents, percent, tipCents: cents }),
      });
      const result = savedTestHoldTip.safeParse(response.ok ? await response.json() : null);
      if (!result.success || result.data.revision !== revision || result.data.totalCents !== totalCents
        || result.data.tipChoice.percent !== percent || result.data.tipChoice.cents !== cents) throw new Error('Test tip choice unverified');
      setHoldTip({ saved: result.data.tipChoice, preparation: percent > 0 && cents > 0 ? result.data.preparation : undefined });
    } catch { setMessage('Could not verify your tip choice. Reload your summary to see what was saved. No tip was collected.'); }
    finally { active.current = false; setBusy(false); }
  }

  async function prepareOrCheckHoldTip() {
    const preparation = holdTip?.preparation;
    const saved = holdTip?.saved;
    if (!testHoldPreview || !holdReceipt || holdVerified === undefined || !preparation || !saved?.cents
      || active.current || message || testTipPreparationOutcome === 'test_hold_tip_not_prepared') return;
    active.current = true;
    setBusy(true);
    // From this point a timeout is ambiguous. The same view can only check.
    setHoldTip({ saved, preparation: 'check' });
    const { revision, totalCents } = holdReceipt;
    try {
      const action = preparation === 'prepare'
        ? { action: 'prepare_test_hold_tip_payment', confirmPreparation: true, percent: saved.percent, tipCents: saved.cents }
        : { action: 'check_test_hold_tip_payment' };
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...action, revision, totalCents }) });
      const parsed = testTipPreparationReply.safeParse(response.ok ? await response.json() : null);
      if (!parsed.success || parsed.data.revision !== revision || parsed.data.totalCents !== totalCents
        || parsed.data.tipCents !== saved.cents) throw new Error('Test tip preparation unverified');
      setTestTipPreparationOutcome(parsed.data.outcome);
      setTipConfirmation(parsed.data.confirmation);
    } catch { setTestTipPreparationOutcome('test_hold_tip_preparation_unverified'); }
    finally { active.current = false; setBusy(false); }
  }

  async function saveOrCheckTipConfirmation(bank = false) {
    const saved = holdTip?.saved;
    if (!testHoldPreview || !holdReceipt || holdVerified === undefined || !saved?.cents
      || !tipConfirmation || active.current || message || tipConfirmationOutcome === 'test_hold_tip_not_confirmed'
      || tipConfirmationOutcome === 'test_hold_tip_settlement_verified'
      || (bank && tipConfirmationOutcome !== 'test_hold_tip_issuer_verification_required')) return;
    const save = tipConfirmation === 'ready';
    const execute = tipConfirmation === 'execute';
    active.current = true;
    setBusy(true);
    setTipConfirmation('check');
    const { revision, totalCents } = holdReceipt;
    try {
      const request = async (action: object) => {
        const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...action, revision, totalCents }) });
        return response.ok ? await response.json() as unknown : null;
      };
      if (bank) {
        const handoff = stripeTestTipIssuerVerificationResult.safeParse(await request({ action: 'start_test_hold_tip_bank_verification',
          confirmExactTestTip: true, percent: saved.percent, tipCents: saved.cents }));
        if (!handoff.success || handoff.data.revision !== revision || handoff.data.totalCents !== totalCents
          || handoff.data.tipCents !== saved.cents) throw new Error('Test tip handoff unverified');
        try { await runVisitBankVerification(handoff.data); } catch { /* Only the server may verify settlement. */ }
      }
      const action = save || execute ? { action: save ? 'save_test_hold_tip_confirmation' : 'execute_test_hold_tip_confirmation', confirmExactTestTip: true,
        percent: saved.percent, tipCents: saved.cents } : { action: 'check_test_hold_tip_settlement' };
      const parsed = testTipConfirmationReply.safeParse(await request(action));
      if (!parsed.success || parsed.data.revision !== revision || parsed.data.totalCents !== totalCents
        || parsed.data.tipCents !== saved.cents || save !== (parsed.data.outcome === 'test_hold_tip_confirmation_saved')) {
        throw new Error('Test tip confirmation unverified');
      }
      if (save && parsed.data.confirmation === 'execute') setTipConfirmation('execute');
      setTipConfirmationOutcome(parsed.data.outcome);
    } catch { setTipConfirmationOutcome('test_hold_tip_settlement_unverified'); }
    finally { active.current = false; setBusy(false); }
  }

  const fictional = readOnly && !hostedPreview && !testHoldPreview ? receipt?.fictionalHoldCheckout : undefined;
  const fictionalTips = fictional?.stage === 'choose_tip' && receipt ? visitOptionalTipChoices(receipt.onSiteCents) : [];
  const fictionalTip = fictionalTips.find(option => option.percent === (holdTipPercent ?? suggestedVisitTipPercent(receipt?.onSiteCents ?? 0)));
  async function saveFictionalCheckout(nextVisit?: z.infer<typeof fictionalNextVisit>) {
    if (!fictional || active.current || message) return;
    const choice = fictional.stage === 'review_total' ? { action: 'simulate_booking_hold_checkout', approveExactTestTotal: true }
      : fictional.stage === 'replacement_required' && acknowledgeTestHoldOverlap
        ? { action: 'simulate_booking_hold_checkout', approveExactTestTotal: true, acknowledgeTemporaryOverlap: true }
      : fictional.stage === 'choose_tip' && fictionalTip ? { action: 'simulate_booking_hold_tip', confirmExactTestTip: true,
        percent: fictionalTip.percent, tipCents: fictionalTip.cents }
        : fictional.stage === 'tip_saved' && !fictional.nextVisit && nextVisit ? { action: 'save_fictional_next_visit', nextVisit } : null;
    if (!choice) return;
    active.current = true;
    setBusy(true);
    try {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...choice, revision: fictional.revision, totalCents: fictional.totalCents }),
      });
      if (!response.ok) throw new Error('Fictional choice unverified');
      reloadSummary();
    } catch { setMessage('Could not verify your test choice. Reload your summary to see what was saved.'); }
    finally { active.current = false; setBusy(false); }
  }

  function reloadSummary() {
    setMessage('');
    setHoldReceipt(undefined);
    setHoldVerified(undefined);
    setOriginalTestHoldReleased(false);
    setHoldTip(undefined);
    setTipConfirmation(undefined);
    setTipConfirmationOutcome(undefined);
    setTestTipPreparationOutcome(undefined);
    setHoldTipPercent(undefined);
    setAcknowledgeTestHoldOverlap(false);
    setReceipt(undefined);
    setPaymentReview(undefined);
    setPaymentStatus(undefined);
    setOrdinaryStatusNeedsReload(false);
    setPreviewDate(undefined);
    setLoading(true);
    setRecheck(value => value + 1);
  }

  const selectedPreviewDate = previewDate ?? receipt?.previewRebookingDate ?? '';
  const selectedTip = percent ?? suggestedVisitTipPercent(receipt?.onSiteCents ?? 0);
  const mayPlanAnotherVisit = receipt?.outcome === 'completed' && receipt.tip && !receipt.rebookingDismissed
    && (receipt.payment !== 'verified_at_checkout' || receipt.tip.percent === 0 || receipt.ordinaryTip?.state === 'paid');
  const ratingControl = receipt?.rating ? <p role="status">Thanks for your feedback: {visitRatingLabels[receipt.rating]}.</p>
    : <fieldset disabled={busy || !!message}>
      <legend>How was your visit? (Optional)</legend>
      <div className="pf-actions">{visitRatings.map(choice => <button type="button" className="pf-button" key={choice}
        onClick={() => { void save({ action: 'rating', rating: choice }); }}><span aria-hidden="true">{faces[choice]}</span> {visitRatingLabels[choice]}</button>)}</div>
    </fieldset>;

  if (loading) return <p role="status">Loading your visit summary…</p>;
  return <section aria-label="Visit summary" className="my-4 space-y-4 rounded border p-4">
    {message && <>
      <p role="alert">{message}</p>
      <button type="button" className="pf-button" onClick={reloadSummary}>Reload summary</button>
    </>}
    {testHoldPreview && holdReceipt && <>
      <h3>Test visit total</h3>
      <p>This uses a Stripe test card. No real money will be collected.</p>
      <VisitSummaryTotals totals={holdReceipt} />
      {holdVerified !== undefined ? <p role="status">Test payment verified.{holdVerified === 'replacement'
        ? ' The original test hold was released without a payment.'
        : holdVerified > 0 ? ' The remaining ' + formatVisitPrice(holdVerified) + ' of the test hold was released.' : ''}</p>
        : holdReceipt.testHoldCheckout === 'replacement_recorded'
          ? <p role="status">Replacement test hold recorded. No payment was collected.</p>
          : holdReceipt.testHoldCheckout === 'replacement_required'
            ? <p>This total is above the {formatVisitPrice(visitBookingHoldPolicy.amountCents)} test hold. A replacement authorization is not available here.</p>
            : holdReceipt.testHoldCheckout === 'hold_expired' ? <p>The test hold window ended. This screen cannot confirm payment.</p>
              : !message && <>
                {holdReceipt.testHoldCheckout === 'ready_for_replacement' && <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-1" checked={acknowledgeTestHoldOverlap} disabled={busy}
                    onChange={event => setAcknowledgeTestHoldOverlap(event.target.checked)} />
                  <span>I understand the original {formatVisitPrice(visitBookingHoldPolicy.amountCents)} test hold and the new test hold may briefly overlap.</span>
                </label>}
                {holdReceipt.testHoldCheckout === 'ready_to_settle_replacement' && <p role="status">{originalTestHoldReleased
                  ? 'Original test hold released. No payment was collected.'
                  : 'The original test hold will be released before the replacement is used for payment.'}</p>}
                <button type="button" className="pf-button"
                  disabled={busy || (holdReceipt.testHoldCheckout === 'ready_for_replacement' && !acknowledgeTestHoldOverlap)}
                  onClick={() => { void testHoldCheckout(); }}>
                  {busy ? 'Checking test checkout…'
                    : holdReceipt.testHoldCheckout === 'check_payment' ? 'Check test payment'
                      : holdReceipt.testHoldCheckout === 'check_replacement' ? 'Check replacement test hold'
                        : holdReceipt.testHoldCheckout === 'check_replacement_settlement' ? 'Check test payment status'
                          : holdReceipt.testHoldCheckout === 'ready_for_replacement' ? 'Authorize ' + formatVisitPrice(holdReceipt.totalCents) + ' test hold'
                            : 'Confirm ' + formatVisitPrice(holdReceipt.totalCents) + ' test payment'}
                </button>
              </>}
      {holdVerified !== undefined && holdTip && holdTipOptions.length > 1 && <>
        <h3>Leave a tip? (Optional)</h3>
        <p>{visitTipThankYou} {visitTipOptionalMessage}</p>
        {holdTip.saved ? <>
          <p role="status">{holdTip.saved.percent === 0 ? 'No tip selected.' : 'Test tip choice saved: ' + formatVisitPrice(holdTip.saved.cents) + '.'}{' '}
            {tipConfirmationOutcome ? testTipConfirmationCopy[tipConfirmationOutcome]
              : tipConfirmation === 'check' ? 'A test tip confirmation was recorded. Check its payment status.'
                : testTipPreparationOutcome ? testTipPreparationCopy[testTipPreparationOutcome] : 'No tip was collected.'}</p>
          {(testTipPreparationOutcome === 'test_hold_tip_not_prepared' || tipConfirmationOutcome === 'test_hold_tip_not_confirmed') &&
            <button type="button" className="pf-button" disabled={busy} onClick={reloadSummary}>Reload summary</button>}
          {holdTip.preparation && !tipConfirmation && !message && testTipPreparationOutcome !== 'test_hold_tip_not_prepared' &&
            <button type="button" className="pf-button" disabled={busy} onClick={() => { void prepareOrCheckHoldTip(); }}>
              {holdTip.preparation === 'prepare' ? 'Prepare ' + formatVisitPrice(holdTip.saved.cents) + ' test tip' : 'Check test tip status'}
            </button>}
          {tipConfirmationOutcome === 'test_hold_tip_issuer_verification_required' && !message &&
            <button type="button" className="pf-button" disabled={busy} onClick={() => { void saveOrCheckTipConfirmation(true); }}>
              Verify test tip with bank
            </button>}
          {tipConfirmation && !message && tipConfirmationOutcome !== 'test_hold_tip_not_confirmed'
            && tipConfirmationOutcome !== 'test_hold_tip_settlement_verified' &&
              <button type="button" className="pf-button" disabled={busy} onClick={() => { void saveOrCheckTipConfirmation(); }}>
                {tipConfirmation === 'ready' ? 'Save ' + formatVisitPrice(holdTip.saved.cents) + ' test tip confirmation' : tipConfirmation === 'execute' ? 'Pay ' + formatVisitPrice(holdTip.saved.cents) + ' test tip' : 'Check test tip payment'}
              </button>}
        </>
          : <fieldset disabled={busy || !!message}>
            <legend>Choose a test tip based on on-site work only</legend>
            <div className="pf-actions">{holdTipOptions.map(option => <label key={option.percent} className="flex items-center gap-2">
              <input type="radio" name="optional-test-tip" checked={option.percent === selectedHoldTip?.percent}
                onChange={() => setHoldTipPercent(option.percent)} />
              {option.percent === 0 ? 'No tip' : option.percent + '% (' + formatVisitPrice(option.cents) + ')'}
            </label>)}</div>
            <button type="button" className="pf-button" disabled={!selectedHoldTip}
              onClick={() => { void saveHoldTip(); }}>Save test tip choice</button>
            <p>No real tip will be charged.</p>
          </fieldset>}
      </>}
    </>}
    {paymentReview && !observationOnly && <>
      <h3>{paymentReview.travelCancellation ? 'Review the travel amount' : 'Review your visit total'}</h3>
      {paymentReview.travelCancellation && <p>Your visit was canceled after travel started. Only completed travel is included.</p>}
      <VisitSummaryTotals totals={paymentReview} />
      {paymentReview.funding === 'booking_hold_replacement' && paymentReview.approval === 'approved' && paymentReview.replacement ? <>
        <p role="status">{busy ? 'Checking the replacement hold…' : replacementCopy[paymentReview.replacement]}</p>
        {paymentReview.replacement === 'authorize' && <label className="flex items-start gap-2">
          <input type="checkbox" checked={acknowledgeLiveHoldOverlap} disabled={busy}
            onChange={event => setAcknowledgeLiveHoldOverlap(event.target.checked)} />
          <span>I understand the original {formatVisitPrice(visitBookingHoldPolicy.amountCents)} hold and the new {formatVisitPrice(paymentReview.totalCents)} hold may briefly appear together. A hold is not a charge.</span>
        </label>}
        {!message && paymentReview.replacement !== 'needs_attention' && <button type="button" className="pf-button"
          disabled={busy || (paymentReview.replacement === 'authorize' && !acknowledgeLiveHoldOverlap)}
          onClick={() => { if (paymentReview.replacement) void advanceHoldReplacement(paymentReview.replacement); }}>
          {paymentReview.replacement === 'authorize' ? 'Authorize ' + formatVisitPrice(paymentReview.totalCents) + ' hold'
            : paymentReview.replacement === 'check_authorization' ? 'Check replacement hold'
              : paymentReview.replacement === 'verify_bank' ? 'Verify new hold with your bank'
                : paymentReview.replacement === 'ready_to_pay' ? 'Pay ' + formatVisitPrice(paymentReview.totalCents)
                  : 'Check payment status'}
        </button>}
        {!message && (paymentReview.replacement === 'needs_attention' || paymentReview.replacement === 'check_authorization'
          || paymentReview.replacement === 'check_payment') &&
          <button type="button" className="pf-button" disabled={busy} onClick={reloadSummary}>Reload summary</button>}
      </> : paymentReview.approval === 'approved' ? <>
        <p role="status">{busy && paymentReview.checkout ? 'Checking payment…' : paymentStatus ? paymentStatusCopy[paymentStatus]
          : paymentReview.checkout === 'check_payment' ? 'A payment attempt is recorded. Check its status.'
          : paymentReview.preparation ? paymentPreparationCopy[paymentReview.preparation] : 'Total approved. No payment was taken.'}</p>
        {!message && paymentReview.checkout && <div className="pf-actions">
          {paymentReview.checkout === 'ready_to_pay' && !paymentStatus && <>
            <p>{paymentReview.funding === 'booking_hold' ? 'Selecting Pay authorizes this exact amount from your booking hold.'
              : 'Selecting Pay authorizes this exact amount on your saved card.'}</p>
            <button type="button" className="pf-button" disabled={busy} onClick={() => { void checkout('pay'); }}>
              Pay {formatVisitPrice(paymentReview.totalCents)}
            </button>
          </>}
          {paymentStatus === 'issuer_verification_required' &&
            <button type="button" className="pf-button" disabled={busy} onClick={() => { void checkout('bank'); }}>Verify with your bank</button>}
          {(paymentReview.checkout === 'check_payment' || paymentStatus) && paymentStatus !== 'paid' &&
            <button type="button" className="pf-button" disabled={busy} onClick={() => { void checkout('check'); }}>Check payment status</button>}
        </div>}
        {!message && (paymentReview.preparation === 'not_prepared' || paymentReview.preparation === 'preparation_pending') && <>
          <p>This checks your saved card. It does not charge you.</p>
          <button type="button" className="pf-button" disabled={busy} onClick={() => { void preparePayment(); }}>
            {busy ? 'Preparing payment…' : paymentReview.preparation === 'preparation_pending' ? 'Continue preparing payment' : 'Prepare payment'}
          </button>
        </>}
        {!message && (paymentReview.preparation === 'preparation_pending' || paymentReview.preparation === 'needs_attention')
          && <button type="button" className="pf-button" disabled={busy} onClick={reloadSummary}>Reload summary</button>}
      </> : <>
        <p>Approving the total saves your choice. It does not charge your card.</p>
        <button type="button" className="pf-button" disabled={busy || !!message}
          onClick={() => { void approveTotal(); }}>Approve {formatVisitPrice(paymentReview.totalCents)} total</button>
      </>}
    </>}
    {receipt && <>
      <h3>{receipt.outcome === 'no_answer' ? 'Visit ended without contact' : receipt.outcome === 'travel_cancellation' ? 'Cancellation receipt' : 'Your visit is complete'}</h3>
      <VisitSummaryTotals totals={receipt} />
      {hostedPreview && receipt.previewPaymentStatus ? <>
        <p role="status">{previewPaymentCopy[receipt.previewPaymentStatus]}</p>
        {!message && <button type="button" className="pf-button" disabled={busy} onClick={reloadSummary}>Reload summary</button>}
      </> : receipt.ordinaryTestPaymentStatus ? <>
        <p role="status">{ordinaryTestPaymentCopy[receipt.ordinaryTestPaymentStatus]}</p>
        {!message && <button type="button" className="pf-button" disabled={busy} onClick={reloadSummary}>Reload summary</button>}
      </> : ordinaryStatusNeedsReload ? <>
        <p role="status">No real payment was taken. Reload the summary to check Stripe test payment evidence.</p>
        {!message && <button type="button" className="pf-button" disabled={busy} onClick={reloadSummary}>Reload summary</button>}
      </> : receipt.payment === 'verified_at_checkout' ? <p role="status">{receipt.outcome === 'travel_cancellation' ? 'Travel payment was verified.' : 'Visit payment was verified at checkout.'}</p>
        : !receipt.testPaymentStatus && <p>No payment was collected.</p>}
      {fictional && <div className="space-y-2 border-t pt-4">
        <h4>Fictional checkout</h4>
        <p>No real money will be collected.</p>
        {fictional.stage === 'replacement_required' && !message && <fieldset disabled={busy}>
          <legend>Confirm the replacement test hold</legend>
          <p>The replacement covers the full {formatVisitPrice(fictional.totalCents)}. The original hold is released without payment before the replacement is settled. This is a simulation.</p>
          <label className="block">
            <input type="checkbox" checked={acknowledgeTestHoldOverlap}
              onChange={event => setAcknowledgeTestHoldOverlap(event.target.checked)} /> I understand that both holds can briefly appear.
          </label>
          <button type="button" className="pf-button" disabled={!acknowledgeTestHoldOverlap} onClick={() => { void saveFictionalCheckout(); }}>
            Simulate {formatVisitPrice(fictional.totalCents)} replacement checkout
          </button>
        </fieldset>}
        {fictional.stage === 'review_total' && !message &&
          <button type="button" className="pf-button" disabled={busy} onClick={() => { void saveFictionalCheckout(); }}>
            Simulate {formatVisitPrice(fictional.totalCents)} checkout
          </button>}
        {fictional.stage === 'choose_tip' && <fieldset disabled={busy || !!message}>
          <legend>Optional test tip</legend>
          <p>{visitTipOptionalMessage}</p>
          <div className="pf-actions">{fictionalTips.map(option => <label key={option.percent} className="flex items-center gap-2">
            <input type="radio" name="fictional-visit-tip" checked={fictionalTip?.percent === option.percent}
              onChange={() => setHoldTipPercent(option.percent)} />
            {option.percent === 0 ? 'No tip' : option.percent + '% (' + formatVisitPrice(option.cents) + ')'}
          </label>)}</div>
          <button type="button" className="pf-button" disabled={!fictionalTip} onClick={() => { void saveFictionalCheckout(); }}>
            Save test tip choice
          </button>
        </fieldset>}
        {fictional.stage === 'tip_saved' && <>
          <p role="status">{visitTipThankYou}{' '}
            {fictional.tip.percent === 0 ? 'No tip was selected.' : formatVisitPrice(fictional.tip.cents) + ' test tip saved.'}
          </p>
          {fictional.nextVisit ? <p role="status">{fictional.nextVisit.choice === 'not_now'
            ? 'No new visit was requested.' : 'Test date saved: ' + fictional.nextVisit.date + '. No visit was booked.'}</p>
            : <fieldset disabled={busy || !!message}>
              <legend>Plan another test visit?</legend>
              <p>This saves a preference only. It doesn’t request or book a visit.</p>
              <label className="block">Preferred test date
                <input className="block" type="date" min={easternVisitDate(new Date().toISOString()) ?? undefined}
                  value={previewDate ?? ''} onChange={event => setPreviewDate(event.target.value)} />
              </label>
              <div className="pf-actions">
                <button type="button" className="pf-button" disabled={!previewDateSchema.safeParse(previewDate).success}
                  onClick={() => { if (previewDate) void saveFictionalCheckout({ choice: 'preferred_date', date: previewDate }); }}>
                  Save preferred date
                </button>
                <button type="button" className="pf-button" onClick={() => { void saveFictionalCheckout({ choice: 'not_now' }); }}>
                  Not for now
                </button>
              </div>
            </fieldset>}
        </>}
      </div>}
      {followupEnabled && <>
        {ratingControl}
        <fieldset className="space-y-2 border-t pt-4" disabled={busy || !!message}>
          <legend>Plan another test visit (optional)</legend>
          {receipt.previewRebookingDate
            ? <p role="status">Test preference saved. No appointment was requested or booked.</p>
            : receipt.rebookingDismissed && <p role="status">No new visit was requested.</p>}
          <p>This only records a preferred date for the test. It can’t open a new request or reserve time.</p>
          <label className="block">Preferred test date (Eastern)
            <input className="block" type="date" min={easternVisitDate(new Date().toISOString()) ?? undefined}
              value={selectedPreviewDate} onChange={event => setPreviewDate(event.target.value)} />
          </label>
          <div className="pf-actions">
            <button type="button" className="pf-button"
              disabled={!previewDateSchema.safeParse(selectedPreviewDate).success || selectedPreviewDate === receipt.previewRebookingDate}
              onClick={() => { void save({ action: 'plan_rebooking', date: selectedPreviewDate }); }}>Save test date</button>
            {!receipt.rebookingDismissed && <button type="button" className="pf-button"
              onClick={() => { void save({ action: 'dismiss_rebooking' }); }}>Not for now</button>}
          </div>
        </fieldset>
      </>}
      {!observationOnly && <>{receipt.testPaymentStatus === 'verified' && <p role="status">Test payment verified. No real money was collected.</p>}
      {receipt.testPaymentApproval === 'required' && <div className="space-y-2">
        <p>This is a test. Approving this exact amount won’t charge your card.</p>
        <button className="pf-button" type="button" disabled={busy || !!message}
          onClick={() => { void save({ action: 'approve_test_payment', totalCents: receipt.totalCents }); }}>
          Approve {formatVisitPrice(receipt.totalCents)} in test mode
        </button>
      </div>}
      {receipt.testPaymentApproval === 'approved' && !receipt.testPaymentStatus && <p role="status">Test payment approval saved. No charge was made.</p>}
      {receipt.outcome !== 'travel_cancellation' && ratingControl}
      {receipt.outcome === 'completed' && receipt.rating && (receipt.review
        ? <div className="space-y-2">
          <p role="status">{receipt.review.permission === 'private' ? 'Private feedback saved.' : 'Feedback and sharing permission saved. Nothing was published automatically.'}</p>
          {receipt.review.permission !== 'private' && <button type="button" className="pf-button" disabled={busy || !!message}
            onClick={() => { void save({ action: 'withdraw_review_permission' }); }}>Make my feedback private</button>}
        </div>
        : <details>
          <summary>Leave a comment (optional)</summary>
          <fieldset className="space-y-2" disabled={busy || !!message}>
            <legend className="sr-only">Optional review</legend>
            <label className="block">Your comment
              <textarea className="block w-full rounded border p-2" rows={3} maxLength={500} value={comment}
                onChange={event => setComment(event.target.value)} />
            </label>
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={share} onChange={event => {
                setShare(event.target.checked); setNamed(false); setDisplayName('');
              }} /> You may share this review on your website or social media.
            </label>
            {share && <>
              <p>Your review stays anonymous unless you choose a display name.</p>
              <label className="flex gap-2">
                <input type="checkbox" checked={named} onChange={event => {
                  setNamed(event.target.checked); setDisplayName('');
                }} /> Use a display name
              </label>
              {named && <label className="block">Public display name
                <input className="block w-full rounded border p-2" maxLength={40} value={displayName}
                  onChange={event => setDisplayName(event.target.value)} />
              </label>}
            </>}
            <button type="button" className="pf-button" disabled={!reviewChoice.success}
              onClick={() => { if (reviewChoice.success) void save({ action: 'review', review: reviewChoice.data }); }}>Save comment</button>
          </fieldset>
        </details>)}
      {receipt.tipAllowed && (receipt.tip
        ? <>
          <p role="status">{receipt.tip.percent ? 'Tip choice saved: ' + formatVisitPrice(receipt.tip.cents) : 'No tip selected'}. {receipt.payment === 'verified_at_checkout' ? (receipt.ordinaryTip?.state === 'settlement_pending' || receipt.ordinaryTip?.state === 'paid' ? '' : 'No tip was charged.') : 'No payment was collected.'}</p>
          {receipt.ordinaryTip?.state === 'not_authorized' && <button type="button" className="pf-button" disabled={busy || !!message}
            onClick={() => { void actOnOrdinaryTip('authorize'); }}>Approve {formatVisitPrice(receipt.ordinaryTip.tipCents)} tip</button>}
          {receipt.ordinaryTip?.state === 'authorized' && <p role="status">Tip approval saved. No tip was charged.</p>}
          {receipt.ordinaryTip?.canPrepare && <button type="button" className="pf-button" disabled={busy || !!message}
            onClick={() => { void actOnOrdinaryTip('prepare'); }}>Prepare tip payment</button>}
          {receipt.ordinaryTip?.state === 'prepared' && <p role="status">Tip payment prepared. No tip was charged.</p>}
          {receipt.ordinaryTip?.state === 'preparation_claimed' && <p role="status">Tip preparation is awaiting verification.</p>}
          {receipt.ordinaryTip?.canRecover && <button type="button" className="pf-button" disabled={busy || !!message}
            onClick={() => { void actOnOrdinaryTip('prepare'); }}>Check tip preparation</button>}
          {receipt.ordinaryTip?.canPay && <button type="button" className="pf-button" disabled={busy || !!message}
            onClick={() => { void actOnOrdinaryTip('pay'); }}>Pay {formatVisitPrice(receipt.ordinaryTip.tipCents)} tip</button>}
          {receipt.ordinaryTip?.state === 'settlement_pending' && <p role="status">Tip payment is awaiting verification.</p>}
          {receipt.ordinaryTip?.canVerifyWithBank && <button type="button" className="pf-button" disabled={busy || !!message}
            onClick={() => { void actOnOrdinaryTip('bank'); }}>Verify tip with your bank</button>}
          {receipt.ordinaryTip?.canCheck && <button type="button" className="pf-button" disabled={busy || !!message}
            onClick={() => { void actOnOrdinaryTip('check'); }}>Check tip payment</button>}
          {receipt.ordinaryTip?.state === 'paid' && <p role="status">Thank you. Your tip payment was verified.</p>}
          {receipt.tip.percent > 0 && (!receipt.ordinaryTip || ['authorized', 'not_authorized'].includes(receipt.ordinaryTip.state)) && <button type="button" className="pf-button" disabled={busy || !!message}
            onClick={() => { void save({ action: 'withdraw_tip' }); }}>Remove tip choice</button>}
        </>
        : <>
          <details>
            <summary>Optional tip</summary>
            <p>{visitTipThankYou}</p>
            <p>{visitTipOptionalMessage}</p>
            <p>Tips are based on on-site work, not travel. Saving a choice does not charge you.</p>
            <fieldset disabled={busy || !!message}>
              <legend>Choose a tip amount</legend>
              {visitTipRates.map(rate => <label key={rate} className="flex min-h-11 items-center gap-2">
                <input type="radio" name={'ordinary-tip-' + reference} checked={rate === selectedTip} onChange={() => setPercent(rate)} />
                {rate === 0 ? 'No tip' : rate + '% (' + formatVisitPrice(previewVisitTip(receipt.onSiteCents, rate)) + ')'}
              </label>)}
              <button type="button" className="pf-button"
                onClick={() => { void save({ action: 'tip', percent: selectedTip }); }}>Save tip choice</button>
            </fieldset>
          </details>
          <button type="button" className="pf-button" disabled={busy || !!message}
            onClick={() => { void save({ action: 'tip', percent: 0 }); }}>Continue without a tip</button>
        </>)}
      {mayPlanAnotherVisit && <div className="space-y-2 border-t pt-4">
        <p>Want to plan another visit?</p>
        <details>
          <summary>Enter a preferred time now (optional)</summary>
          <label>Next visit date
            <input type="date" min={easternVisitDate(new Date().toISOString()) ?? undefined} value={nextDate}
              onChange={event => { setNextDate(event.target.value); setNextTime(''); }} />
          </label>
          {nextDate && <label>Next visit time (Eastern)
            <input type="time" value={nextTime} onChange={event => setNextTime(event.target.value)} />
          </label>}
          <p>You can review or change it in the new request. It does not reserve a time.</p>
        </details>
        <div className="pf-actions">
          <Link className="pf-button pf-button--green" href={repeatVisitRequestPath}
            onClick={event => {
              if (!event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                saveRepeatVisitPreference({ date: nextDate, preferredTime: nextTime });
              }
            }}>Choose a date and time</Link>
          <button type="button" className="pf-button" disabled={busy || !!message}
            onClick={() => { void save({ action: 'dismiss_rebooking' }); }}>Not for now</button>
        </div>
      </div>}
      {receipt.outcome === 'travel_cancellation' && <Link className="pf-button" href="/booking">Request another visit</Link>}
      {receipt.rebookingDismissed && <p role="status">No new visit was requested.</p>}</>}
    </>}
  </section>;
}
