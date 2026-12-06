import { permitsExistingVisitRehearsalAction } from '@/lib/existing-visit-rehearsal-guard.mjs';
import { bookingTimeIssue, buildVisitWindow, MIN_VISIT_RESERVATION_MINUTES } from '@/lib/visit-scheduling';
import { buildVisitTimeSuggestion } from '@/lib/visit-time-suggestion';
import { advanceTestVisit, workflowSchema } from '@/lib/visit-workflow';

type GuardInput = Parameters<typeof permitsExistingVisitRehearsalAction>[1];
type Fixture = NonNullable<GuardInput['row']> & {
  intake_context: { requestMode?: string; kind?: string; workflow?: unknown; estimatedMinutes?: unknown };
};
type Input = Pick<GuardInput, 'request' | 'session'> & {
  fixture: Fixture | null;
  expectedRevision: number;
};

function privateTransition(env: Record<string, string | undefined>, input: Input, operation: 'review' | 'propose',
  state: 'received' | 'under_review') {
  const visitId = env.CALMER_EXISTING_REHEARSAL_VISIT_ID ?? '';
  const { request, session, fixture, expectedRevision } = input;
  if (env.CALMER_EXISTING_REHEARSAL_WRITE_ENABLED !== 'true'
    || !fixture || !session || fixture.intake_context?.kind !== 'visit_request'
    || new URL(request.url).search
    || !permitsExistingVisitRehearsalAction(env, { request, session, visitId, row: fixture, operation })) {
    return { ok: false, status: 404 } as const;
  }
  const current = workflowSchema.safeParse(fixture.intake_context.workflow);
  if (!current.success || current.data.revision !== expectedRevision || current.data.state !== state) {
    return { ok: false, status: 409 } as const;
  }
  return { ok: true, session, fixture, workflow: current.data,
    match: { id: visitId, service: fixture.service, email: fixture.email, userId: fixture.user_id,
      requestMode: fixture.intake_context.requestMode, revision: expectedRevision, state },
  } as const;
}

// No database calls. Adapters must enforce row qualifiers and revision in the
// same update, and must not send a notification.
export function planExistingRehearsalReview(env: Record<string, string | undefined>, input: Input & { reviewedAt: string }) {
  const plan = privateTransition(env, input, 'review', 'received');
  if (!plan.ok) return plan;
  const next = advanceTestVisit(plan.workflow, 'review', input.reviewedAt, plan.session.userId);
  if (!next) return { ok: false, status: 409 } as const;
  return { ok: true, match: plan.match, workflow: next } as const;
}

// A proposal is not a reservation. It cannot touch the appointment calendar
// or create a payment agreement; customer acceptance must recheck the slot.
export function planExistingRehearsalProposal(env: Record<string, string | undefined>, input: Input & {
  suggestionId: string; date: string; time: string; quotedTravelMinutes: number; driveMinutes?: number; now: number;
}) {
  const plan = privateTransition(env, input, 'propose', 'under_review');
  if (!plan.ok) return plan;
  const work = plan.fixture.intake_context.estimatedMinutes;
  if (typeof work !== 'number' || !Number.isSafeInteger(work) || work < 1) return { ok: false, status: 409 } as const;
  const window = buildVisitWindow(input.date, input.time, Math.max(MIN_VISIT_RESERVATION_MINUTES, work), input.now);
  if (!window || bookingTimeIssue(input.date, window, input.now)) return { ok: false, status: 400 } as const;
  const suggestion = buildVisitTimeSuggestion({ id: input.suggestionId, date: input.date, time: input.time, ...window,
    ...(input.driveMinutes === undefined ? {} : { driveMinutes: input.driveMinutes }) },
    { travel: input.quotedTravelMinutes, work });
  if (!suggestion) return { ok: false, status: 400 } as const;
  return { ok: true, match: plan.match, workflow: { ...plan.workflow, revision: plan.workflow.revision + 1 },
    timeSuggestion: suggestion } as const;
}
