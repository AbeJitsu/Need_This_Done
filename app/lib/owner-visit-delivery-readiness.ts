import { z } from 'zod';

const referenceSchema = z.uuid();
const responseSchema = z.object({
  readiness: z.enum(['prepared', 'already_accepted', 'needs_review', 'disabled']),
  revision: z.number().int().nonnegative(),
  delivery: z.literal('disabled'),
}).strict();

const copy: Record<z.infer<typeof responseSchema>['readiness'], string> = {
  prepared: 'The update is ready for delivery. This check did not send it.',
  already_accepted: 'The email provider previously accepted this update. Inbox delivery is not confirmed.',
  needs_review: 'This update needs review before it can be sent.',
  disabled: 'Email readiness is disabled for this update.',
};

export async function readOwnerVisitDeliveryReadiness(
  reference: string,
  expectedRevision: number | undefined,
  signal: AbortSignal,
): Promise<string> {
  const parsedReference = referenceSchema.safeParse(reference);
  if (!parsedReference.success) return 'Readiness is unavailable for this reservation.';

  const response = await fetch(`/api/visit-requests/owner/lifecycle-delivery/${parsedReference.data}`, {
    method: 'GET', cache: 'no-store', credentials: 'same-origin', mode: 'same-origin', redirect: 'error', signal,
  });
  if (response.status === 404) return 'Readiness is unavailable for this reservation.';
  if (!response.ok) throw new Error('Readiness check failed');
  const result = responseSchema.parse(await response.json());
  if (expectedRevision !== undefined && result.revision !== expectedRevision) {
    return 'The visit changed. Refresh this page before checking readiness again.';
  }
  return copy[result.readiness];
}
