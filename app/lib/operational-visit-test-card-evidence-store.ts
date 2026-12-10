import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { verifyOperationalVisitTestCardSetup } from '@/lib/operational-visit-test-card-setup';

export const operationalVisitTestCardSetupKey = 'operationalVisitTestCardSetup';

export const operationalVisitTestCardSetupMarker = z.object({
  visitId: z.uuid(),
  userId: z.uuid(),
  bookingId: z.uuid(),
  agreementId: z.uuid(),
  approvalRevision: z.number().int().positive(),
  rateVersion: z.string().min(1).max(64),
  mode: z.literal('test_setup_only'),
}).strict();

const savedRow = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  email: z.email(),
  updated_at: z.string().refine(value => Number.isFinite(Date.parse(value))),
  visit_scheduled_start: z.string(),
  visit_scheduled_end: z.string(),
  visit_change_request: z.null(),
  intake_context: z.record(z.string(), z.unknown()),
});

export type OperationalVisitTestCardEvidenceRow = z.infer<typeof savedRow>;

// The adapter must atomically compare ALL prior fields, including the exact
// intake context (and therefore its workflow revision) and booked slot. Return
// the actual saved/read-back row, never a copy of the proposed patch. A failed
// comparison or uncertain result must return null; no speculative retry.
export type CompareAndSaveOperationalVisitTestCardEvidence = (
  previous: OperationalVisitTestCardEvidenceRow,
  nextContext: OperationalVisitTestCardEvidenceRow['intake_context'],
) => Promise<unknown>;

/** Store an offline-only marker, not any provider/card identifier or payment. */
export async function saveOperationalVisitTestCardEvidence(
  input: Parameters<typeof verifyOperationalVisitTestCardSetup>[0],
  expectedSessionId: Parameters<typeof verifyOperationalVisitTestCardSetup>[1],
  evidence: Parameters<typeof verifyOperationalVisitTestCardSetup>[2],
  store: CompareAndSaveOperationalVisitTestCardEvidence,
): Promise<{ outcome: 'verified' | 'unverified' | 'conflict' }> {
  const previous = savedRow.safeParse(input.row);
  if (!previous.success) return { outcome: 'unverified' };
  const row = previous.data;
  const verified = verifyOperationalVisitTestCardSetup({ ...input, row }, expectedSessionId, evidence);
  const marker = operationalVisitTestCardSetupMarker.safeParse(verified);
  if (!marker.success) return { outcome: 'unverified' };

  if (Object.prototype.hasOwnProperty.call(row.intake_context, operationalVisitTestCardSetupKey)) {
    const stored = operationalVisitTestCardSetupMarker.safeParse(row.intake_context[operationalVisitTestCardSetupKey]);
    return { outcome: stored.success && isDeepStrictEqual(stored.data, marker.data) ? 'verified' : 'conflict' };
  }

  const next = { ...row.intake_context, [operationalVisitTestCardSetupKey]: marker.data };
  try {
    const readback = savedRow.safeParse(await store(structuredClone(row), structuredClone(next)));
    if (!readback.success) return { outcome: 'conflict' };
    const saved = readback.data;
    if (saved.id !== row.id || saved.user_id !== row.user_id || saved.email !== row.email
      || saved.visit_scheduled_start !== row.visit_scheduled_start
      || saved.visit_scheduled_end !== row.visit_scheduled_end
      || !isDeepStrictEqual(saved.intake_context, next)) return { outcome: 'conflict' };
    return { outcome: 'verified' };
  } catch {
    return { outcome: 'conflict' };
  }
}
