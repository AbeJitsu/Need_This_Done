import 'server-only';

import { z } from 'zod';
import { projectOperationalSignedInVisitClock } from '@/lib/operational-signed-in-visit-clock';
import type { localOperationalTravelCancellationSettings } from '@/lib/operational-visit-clock';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';
import { workflowSchema } from '@/lib/visit-workflow';

export const travelRehearsalKey = 'operationalTravelCancellationRehearsal';
const travelAmount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const travelRehearsalQuote = z.object({ revision: travelAmount, travelMinutes: travelAmount, travelCents: travelAmount }).strict();
export const travelRehearsalInput = travelRehearsalQuote.extend({
  action: z.literal('simulate_travel_cancellation'), confirmNoCharge: z.literal(true),
}).strict();
export const travelRehearsalSaved = travelRehearsalQuote.extend({
  kind: z.literal('simulated_travel_cancellation'), capturedAt: z.iso.datetime(),
}).strict();
export type TravelRehearsalPin = NonNullable<ReturnType<typeof localOperationalTravelCancellationSettings>>;

// Shared customer and operator projection. The caller already authenticated
// the actor for this exact pinned record.
export function readTravelRehearsal(
  row: Pick<ReceiptRow, 'id' | 'user_id' | 'intake_context' | 'visit_scheduled_start' | 'visit_scheduled_end'> & { email: unknown },
  pin: TravelRehearsalPin, now: number,
) {
  if (row.id !== pin.visitId || row.user_id !== pin.userId || typeof row.email !== 'string' || !row.email.endsWith('.invalid')) return null;
  const workflow = workflowSchema.safeParse(row.intake_context.workflow);
  const clock = projectOperationalSignedInVisitClock(row.intake_context, row, pin.userId, pin.ownerId, now,
    { cancellationPreview: true });
  if (!workflow.success || !clock?.cancellationPreview) return null;
  const quote = travelRehearsalQuote.safeParse({ revision: workflow.data.revision, ...clock.cancellationPreview });
  if (!quote.success) return null;
  const raw = row.intake_context[travelRehearsalKey];
  if (raw === undefined) return { quote: quote.data, snapshot: null };
  const snapshot = travelRehearsalSaved.safeParse(raw);
  if (!snapshot.success || snapshot.data.revision !== quote.data.revision || Date.parse(snapshot.data.capturedAt) > now) return null;
  // Derive even the saved rehearsal snapshot against the authoritative clock.
  const frozen = projectOperationalSignedInVisitClock(row.intake_context, row, pin.userId, pin.ownerId,
    Date.parse(snapshot.data.capturedAt), { cancellationPreview: true })?.cancellationPreview;
  return frozen?.travelMinutes === snapshot.data.travelMinutes && frozen.travelCents === snapshot.data.travelCents
    ? { quote: quote.data, snapshot: snapshot.data } : null;
}
