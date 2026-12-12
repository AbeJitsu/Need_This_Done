import 'server-only';

import { z } from 'zod';
import { projectOperationalSignedInVisitClock } from '@/lib/operational-signed-in-visit-clock';
import type { localOperationalTravelCancellationSettings } from '@/lib/operational-visit-clock';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';
import { savedTestVisitMeter } from '@/lib/visit-billing-consent';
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

type TravelRow = Pick<ReceiptRow, 'id' | 'user_id' | 'intake_context' | 'visit_scheduled_start' | 'visit_scheduled_end'> & { email: unknown };

function matchesFictionalTravelPin(row: TravelRow, pin: TravelRehearsalPin) {
  return row.id === pin.visitId && row.user_id === pin.userId && typeof row.email === 'string' && row.email.endsWith('.invalid');
}

// Shared customer and operator projection. The caller already authenticated
// the actor for this exact pinned record.
export function readTravelRehearsal(
  row: TravelRow,
  pin: TravelRehearsalPin, now: number,
) {
  if (!matchesFictionalTravelPin(row, pin)) return null;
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


/** Owner-only receipt readback after the meter has advanced. The original
 * recorded amount must still match the pre-arrival prefix of this very
 * same clock, which must itself pass the existing full booking checks. */
export function readSavedTravelRehearsalForOwner(row: TravelRow, pin: TravelRehearsalPin, now: number) {
  if (!matchesFictionalTravelPin(row, pin)) return null;
  const current = readTravelRehearsal(row, pin, now)?.snapshot;
  if (current) return current;
  const context = row.intake_context;
  const saved = travelRehearsalSaved.safeParse(context[travelRehearsalKey]);
  const workflow = workflowSchema.safeParse(context.workflow);
  const clock = savedTestVisitMeter.passthrough().safeParse(context.operationalVisitClock);
  if (!saved.success || !workflow.success || !clock.success
    || !projectOperationalSignedInVisitClock(context, row, pin.userId, pin.ownerId, now)) return null;
  const snapshot = saved.data;
  const capturedAt = Date.parse(snapshot.capturedAt);
  if (capturedAt > now || snapshot.revision >= workflow.data.revision) return null;
  const pastEvents = clock.data.events.filter(event => event.atMs <= capturedAt);
  const newerEvents = clock.data.events.length - pastEvents.length;
  if (newerEvents === 0 || workflow.data.revision - snapshot.revision < newerEvents) return null;

  const frozen = projectOperationalSignedInVisitClock({
    ...context,
    workflow: { ...workflow.data, state: 'in_progress', endedAt: undefined },
    operationalVisitClock: { ...clock.data, events: pastEvents },
  }, row, pin.userId, pin.ownerId, capturedAt, { cancellationPreview: true })?.cancellationPreview;
  return frozen?.travelMinutes === snapshot.travelMinutes && frozen.travelCents === snapshot.travelCents ? snapshot : null;
}
