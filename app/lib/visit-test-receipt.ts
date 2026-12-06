import { z } from 'zod';
import type { snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import type { readVisitMeter } from '@/lib/visit-meter';
import { calculateMeteredVisit } from '@/lib/visit-pricing';
import { calculateVisitSettlement, type VisitWorkflow } from '@/lib/visit-workflow';

const receiptSchema = z.object({
  kind: z.literal('simulated_visit_receipt'),
  currency: z.literal('usd'),
  billableMinutes: z.number().int().nonnegative(),
  laborCents: z.number().int().nonnegative(),
  arrivalCents: z.literal(10000),
  finalCents: z.number().int().nonnegative(),
  endedAt: z.iso.datetime(),
}).strict();

export function buildTestVisitReceipt(workflow: VisitWorkflow, verifiedFinalCents: number) {
  if (workflow.state !== 'completed' || !workflow.startedAt || !workflow.endedAt
    || workflow.simulatedArrivalCents !== 10000 || workflow.simulatedFinalCents !== verifiedFinalCents) return null;
  const settlement = calculateVisitSettlement(workflow.startedAt, workflow.endedAt);
  if (!settlement || settlement.finalCents !== verifiedFinalCents) return null;
  const parsed = receiptSchema.safeParse({
    kind: 'simulated_visit_receipt', currency: 'usd', ...settlement, endedAt: workflow.endedAt,
  });
  return parsed.success ? parsed.data : null;
}

export function readTestVisitReceipt(value: unknown, workflow: VisitWorkflow) {
  const receipt = receiptSchema.safeParse(value);
  if (!receipt.success) return null;
  const expected = buildTestVisitReceipt(workflow, receipt.data.finalCents);
  if (!expected || expected.endedAt !== receipt.data.endedAt
    || expected.billableMinutes !== receipt.data.billableMinutes || expected.laborCents !== receipt.data.laborCents) return null;
  return receipt.data;
}


const checkoutPreviewSchema = z.object({
  kind: z.literal('fictional_metered_checkout'),
  outcome: z.literal('no_answer').optional(),
  agreementId: z.uuid(),
  endedAtMs: z.number().int().nonnegative(),
  travelMinutes: z.number().int().nonnegative(),
  onSiteMinutes: z.number().int().nonnegative(),
  travelCents: z.number().int().nonnegative(),
  onSiteCents: z.number().int().nonnegative(),
  totalCents: z.number().int().nonnegative(),
}).strict();

type MeteredAgreement = NonNullable<ReturnType<typeof snapshotTestMeteredConsent>>;

// An explicitly no-charge preview, not a paid receipt or provider operation.
// A no-answer receipt is anchored to the clock's contact deadline and
// itemizes waiting separately in the UI. Neither receipt authorizes a charge.
export function buildTestMeteredCheckout(agreement: MeteredAgreement, meter: ReturnType<typeof readVisitMeter>) {
  if (!meter || (meter.stage !== 'checked_out' && meter.stage !== 'no_answer') || meter.endedAtMs === null) return null;
  const quote = calculateMeteredVisit(agreement.rates, agreement.capMinutes, {
    travelSeconds: meter.travelSeconds, workSeconds: meter.onSiteSeconds,
  });
  if (!quote) return null;
  const preview = checkoutPreviewSchema.safeParse({
    kind: 'fictional_metered_checkout', ...(meter.stage === 'no_answer' ? { outcome: 'no_answer' } : {}), agreementId: agreement.agreementId, endedAtMs: meter.endedAtMs,
    travelMinutes: quote.minutes.travel, onSiteMinutes: quote.minutes.work,
    travelCents: quote.travelCents, onSiteCents: quote.workCents, totalCents: quote.totalCents,
  });
  return preview.success ? preview.data : null;
}

export function readTestMeteredCheckout(value: unknown, agreement: MeteredAgreement, meter: ReturnType<typeof readVisitMeter>) {
  const saved = checkoutPreviewSchema.safeParse(value);
  const expected = buildTestMeteredCheckout(agreement, meter);
  if (!saved.success || !expected || saved.data.outcome !== expected.outcome) return null;
  const keys = Object.keys(expected) as Array<keyof typeof expected>;
  return keys.every(key => saved.data[key] === expected[key]) ? saved.data : null;
}
