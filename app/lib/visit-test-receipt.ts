import { z } from 'zod';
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
