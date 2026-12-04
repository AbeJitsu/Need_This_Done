import { z } from 'zod';
import type { VisitState } from '@/lib/visit-workflow';

export const visitChangeKinds = ['reschedule', 'cancel'] as const;
export type VisitChangeKind = typeof visitChangeKinds[number];
const pendingSchema = z.object({
  id: z.uuid(), kind: z.enum(visitChangeKinds), requestedAt: z.iso.datetime(),
}).strict();

export function readPendingVisitChange(value: unknown) {
  const parsed = pendingSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function canRequestVisitChange(state: VisitState, start: string | null, now = Date.now()) {
  return (state === 'accepted' || state === 'card_ready') && Boolean(start && Date.parse(start) > now);
}
