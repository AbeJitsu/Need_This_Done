import { permitsExistingVisitRehearsalAction } from '@/lib/existing-visit-rehearsal-guard.mjs';
import { advanceTestVisit, workflowSchema } from '@/lib/visit-workflow';

type GuardInput = Parameters<typeof permitsExistingVisitRehearsalAction>[1];
type Fixture = NonNullable<GuardInput['row']> & {
  intake_context: { requestMode?: string; kind?: string; workflow?: unknown };
};
type Input = Pick<GuardInput, 'request' | 'session'> & {
  fixture: Fixture | null;
  expectedRevision: number;
  reviewedAt: string;
};

// No database calls. Future adapters must enforce the returned row qualifiers
// and revision in the same update, and must not send a notification.
export function planExistingRehearsalReview(env: Record<string, string | undefined>, input: Input) {
  const visitId = env.CALMER_EXISTING_REHEARSAL_VISIT_ID ?? '';
  const { request, session, fixture, expectedRevision, reviewedAt } = input;
  if (env.CALMER_EXISTING_REHEARSAL_WRITE_ENABLED !== 'true'
    || !fixture || !session || fixture.intake_context?.kind !== 'visit_request'
    || new URL(request.url).search
    || !permitsExistingVisitRehearsalAction(env, { request, session, visitId, row: fixture, operation: 'review' })) {
    return { ok: false, status: 404 } as const;
  }
  const current = workflowSchema.safeParse(fixture.intake_context.workflow);
  if (!current.success || current.data.revision !== expectedRevision || current.data.state !== 'received') {
    return { ok: false, status: 409 } as const;
  }
  const next = advanceTestVisit(current.data, 'review', reviewedAt, session.userId);
  if (!next) return { ok: false, status: 409 } as const;
  return {
    ok: true,
    match: { id: visitId, service: fixture.service, email: fixture.email, userId: fixture.user_id,
      requestMode: fixture.intake_context.requestMode, revision: expectedRevision, state: 'received' },
    workflow: next,
  } as const;
}
