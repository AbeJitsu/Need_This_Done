import { permitsExistingVisitRehearsalAction } from '@/lib/existing-visit-rehearsal-guard.mjs';
import { bookingTimeIssue, buildVisitWindow, MIN_VISIT_RESERVATION_MINUTES } from '@/lib/visit-scheduling';
import { bookedTermsSource, hasRehearsalTestCard, matchingTestMeteredConsent, prepareTestMeteredOffer, readTestMeteredOffer, savedTestVisitMeter, snapshotTestMeteredConsent, testMeteredConsentHistory } from '@/lib/visit-billing-consent';
import { buildSuggestedVisitEstimate, buildVisitTimeSuggestion, readPendingRehearsalQuote, readTimeSuggestion } from '@/lib/visit-time-suggestion';
import { canRequestVisitChange, readPendingVisitChange, type VisitChangeKind } from '@/lib/visit-change-request';
import { readVisitMeter, type VisitMeterAction } from '@/lib/visit-meter';
import { buildTestMeteredCheckout } from '@/lib/visit-test-receipt';
import { prepareVisitV2CheckoutHandoff } from '@/lib/visit-v2-checkout-handoff';
import { advanceTestVisit, workflowSchema } from '@/lib/visit-workflow';

type GuardInput = Parameters<typeof permitsExistingVisitRehearsalAction>[1];
type Fixture = NonNullable<GuardInput['row']> & {
  intake_context: { requestMode?: string; kind?: string; workflow?: unknown; estimatedMinutes?: unknown };
};
type Input = Pick<GuardInput, 'request' | 'session'> & {
  fixture: Fixture | null;
  expectedRevision: number;
};

function privateTransition(env: Record<string, string | undefined>, input: Input, operation: 'review' | 'decline_request' | 'propose' | 'decide' | 'request_change' | 'resolve_change' | 'offer_replacement' | 'decide_replacement' | 'offer_terms' | 'consent' | 'meter',
  state: 'received' | 'under_review' | 'accepted') {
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
  return { ok: true, action: 'review', match: plan.match, workflow: next } as const;
}

// Closing a request before booking is distinct from cancelling a visit.
export function planExistingRehearsalDecline(env: Record<string, string | undefined>, input: Omit<Input, 'fixture'> & {
  fixture: BookedFixture | null;
  closedAt: string;
}) {
  const current = workflowSchema.safeParse(input.fixture?.intake_context?.workflow);
  const plan = privateTransition(env, input, 'decline_request', current.success && current.data.state === 'received' ? 'received' : 'under_review');
  if (!plan.ok) return plan;
  const row = input.fixture;
  if (!row || row.visit_scheduled_start !== null || row.visit_scheduled_end !== null || row.visit_change_request !== null
    || ['customerBookedSuggestionId', 'meteredBillingOffer', 'meteredBillingConsentHistory', 'meteredVisitClock', 'billingSandboxAgreement']
      .some(key => row.intake_context[key] != null)) return { ok: false, status: 409 } as const;
  const workflow = advanceTestVisit(plan.workflow, 'decline', input.closedAt, plan.session.userId);
  return workflow ? { ok: true, action: 'decline_request', match: plan.match, workflow } as const
    : { ok: false, status: 409 } as const;
}

// A proposal is not a reservation. It cannot touch the appointment calendar
// or create a payment agreement; customer acceptance must recheck the slot.
export function planExistingRehearsalProposal(env: Record<string, string | undefined>, input: Input & {
  suggestionId: string; date: string; time: string; quotedTravelMinutes: number; driveMinutes?: number; now: number;
}) {
  const plan = privateTransition(env, input, 'propose', 'under_review');
  if (!plan.ok) return plan;
  const proposal = buildProtectedProposal(plan.fixture.intake_context.estimatedMinutes, input);
  if (!proposal.ok) return proposal;
  return { ok: true, action: 'propose', match: plan.match, workflow: { ...plan.workflow, revision: plan.workflow.revision + 1 },
    timeSuggestion: proposal.suggestion } as const;
}

type ProposedTime = { suggestionId: string; date: string; time: string; quotedTravelMinutes: number; driveMinutes?: number; now: number };

function buildProtectedProposal(work: unknown, input: ProposedTime) {
  if (typeof work !== 'number' || !Number.isSafeInteger(work) || work < 1) return { ok: false, status: 409 } as const;
  const window = buildVisitWindow(input.date, input.time, Math.max(MIN_VISIT_RESERVATION_MINUTES, work), input.now);
  if (!window || bookingTimeIssue(input.date, window, input.now)) return { ok: false, status: 400 } as const;
  const suggestion = buildVisitTimeSuggestion({ id: input.suggestionId, date: input.date, time: input.time, ...window,
    ...(input.driveMinutes === undefined ? {} : { driveMinutes: input.driveMinutes }) },
    { travel: input.quotedTravelMinutes, work });
  if (!suggestion) return { ok: false, status: 400 } as const;
  return { ok: true, suggestion } as const;
}

type DecisionFixture = Fixture & {
  visit_scheduled_start: string | null;
  visit_scheduled_end: string | null;
  visit_change_request: unknown;
  intake_context: Fixture['intake_context'] & {
    timeSuggestion?: unknown;
    billingArrivalClaim?: unknown;
    billingSandboxAgreement?: unknown;
  };
};

// Pure decision for the pinned customer. This is not the database write:
// only the book branch may ask the adapter to recheck and reserve a slot.
export function planExistingRehearsalDecision(env: Record<string, string | undefined>, input: Omit<Input, 'fixture'> & {
  fixture: DecisionFixture | null;
  action: 'book' | 'decline';
  suggestionId: string;
  now: number;
}) {
  const plan = privateTransition(env, input, 'decide', 'under_review');
  if (!plan.ok) return plan;
  const row = input.fixture;
  const context = row?.intake_context;
  if (!row || !context || row.visit_scheduled_start !== null || row.visit_scheduled_end !== null
    || row.visit_change_request !== null || context.billingArrivalClaim !== undefined
    || context.billingSandboxAgreement !== undefined) return { ok: false, status: 409 } as const;
  const suggestion = readTimeSuggestion(context.timeSuggestion);
  const quote = readPendingRehearsalQuote(context.timeSuggestion, input.now);
  if (!quote || !suggestion || quote.id !== input.suggestionId || quote.workMinutes !== context.estimatedMinutes) {
    return { ok: false, status: 409 } as const;
  }

  const match = { ...plan.match, suggestionId: quote.id };
  if (input.action === 'decline') {
    return { ok: true, action: 'decline', match, workflow: { ...plan.workflow, revision: plan.workflow.revision + 1 },
      timeSuggestion: { ...suggestion, reply: 'different' },
    } as const;
  }

  const window = buildVisitWindow(suggestion.date, suggestion.time,
    Math.max(MIN_VISIT_RESERVATION_MINUTES, quote.workMinutes), input.now);
  if (!window || window.start !== suggestion.start || window.end !== suggestion.end
    || bookingTimeIssue(suggestion.date, window, input.now)) {
    return { ok: false, status: 409, reason: 'slot_unavailable' } as const;
  }
  const next = advanceTestVisit(plan.workflow, 'accept_test', new Date(input.now).toISOString(), plan.session.userId);
  if (!next) return { ok: false, status: 409 } as const;
  return { ok: true, action: 'book', match, workflow: next, date: suggestion.date, window,
    timeSuggestion: { ...suggestion, reply: 'works' },
  } as const;
}

type BookedFixture = DecisionFixture & {
  intake_context: DecisionFixture['intake_context'] & Record<string, unknown>;
};

function eligibleChangeBooking(row: BookedFixture | null, now: number) {
  if (!row || !row.visit_scheduled_start || !row.visit_scheduled_end || !Number.isFinite(now)
    || !canRequestVisitChange('accepted', row.visit_scheduled_start, now) || row.intake_context.billingSandboxAgreement !== undefined) return null;
  // Validate the underlying booking independently of the change request, which
  // is separately checked by each action before allowing anything to be written.
  const booked = bookedTermsSource(row.intake_context, 'accepted', { ...row, visit_change_request: null }, now);
  return booked ? { scheduledStart: row.visit_scheduled_start, scheduledEnd: row.visit_scheduled_end, suggestionId: booked.id } : null;
}

// Accept only a pending request before test limits or clock events. Keeping
// the original reservation is intentional: only a future owner flow may act on it.
export function planExistingRehearsalChange(env: Record<string, string | undefined>, input: Omit<Input, 'fixture'> & {
  fixture: BookedFixture | null; kind: VisitChangeKind; requestId: string; now: number;
}) {
  const plan = privateTransition(env, input, 'request_change', 'accepted');
  if (!plan.ok) return plan;
  const row = input.fixture;
  const booking = eligibleChangeBooking(row, input.now);
  if (!row || !booking) return { ok: false, status: 409 } as const;
  const existing = readPendingVisitChange(row.visit_change_request);
  if (row.visit_change_request !== null && !existing) return { ok: false, status: 409 } as const;
  if (existing) {
    return existing?.kind === input.kind ? { ok: true, alreadyPending: true, kind: input.kind } as const
      : { ok: false, status: 409 } as const;
  }
  const pending = readPendingVisitChange({ id: input.requestId, kind: input.kind, requestedAt: new Date(input.now).toISOString() });
  if (!pending) return { ok: false, status: 409 } as const;
  return { ok: true, alreadyPending: false, pending, match: {
    ...plan.match, ...booking,
  } } as const;
}

// Owner resolution can keep the reservation or approve an explicit pending
// cancellation. A reschedule cannot release the existing slot on this path.
export function planExistingRehearsalChangeResolution(env: Record<string, string | undefined>, input: Omit<Input, 'fixture'> & {
  fixture: BookedFixture | null; kind: VisitChangeKind; resolution: 'keep_booking' | 'cancel_booking'; now: number;
}) {
  const plan = privateTransition(env, input, 'resolve_change', 'accepted');
  if (!plan.ok) return plan;
  const booking = eligibleChangeBooking(input.fixture, input.now);
  const pending = readPendingVisitChange(input.fixture?.visit_change_request);
  const cancel = input.resolution === 'cancel_booking';
  if (!booking || !pending || pending.kind !== input.kind || (cancel && pending.kind !== 'cancel')) {
    return { ok: false, status: 409 } as const;
  }
  const workflow = cancel ? advanceTestVisit(plan.workflow, 'cancel_test', new Date(input.now).toISOString(), plan.session.userId)
    : { ...plan.workflow, revision: plan.workflow.revision + 1 };
  if (!workflow) return { ok: false, status: 409 } as const;
  return { ok: true, cancel, workflow, match: { ...plan.match, ...booking, pendingId: pending.id, pendingKind: pending.kind } } as const;
}

// A replacement quote lives alongside the original booking; only accepting
// the exact quote may change the reserved window.
export function planExistingRehearsalReplacementOffer(env: Record<string, string | undefined>, input: Omit<Input, 'fixture'> &
  ProposedTime & { fixture: BookedFixture | null }) {
  const plan = privateTransition(env, input, 'offer_replacement', 'accepted');
  if (!plan.ok) return plan;
  const row = input.fixture;
  const booking = eligibleChangeBooking(row, input.now);
  const pending = readPendingVisitChange(row?.visit_change_request);
  if (!row || !booking || pending?.kind !== 'reschedule') return { ok: false, status: 409 } as const;
  const proposal = buildProtectedProposal(row.intake_context.estimatedMinutes, input);
  if (!proposal.ok) return proposal;
  if (Date.parse(proposal.suggestion.start) === Date.parse(booking.scheduledStart)) return { ok: false, status: 400 } as const;
  return { ok: true, workflow: { ...plan.workflow, revision: plan.workflow.revision + 1 },
    replacement: { changeId: pending.id, suggestion: proposal.suggestion },
    match: { ...plan.match, ...booking, pendingId: pending.id } } as const;
}

export function planExistingRehearsalReplacementDecision(env: Record<string, string | undefined>, input: Omit<Input, 'fixture'> & {
  fixture: BookedFixture | null; action: 'accept_replacement' | 'decline_replacement'; suggestionId: string; now: number;
}) {
  const plan = privateTransition(env, input, 'decide_replacement', 'accepted');
  if (!plan.ok) return plan;
  const row = input.fixture;
  const booking = eligibleChangeBooking(row, input.now);
  const pending = readPendingVisitChange(row?.visit_change_request);
  if (!row || !booking || pending?.kind !== 'reschedule') return { ok: false, status: 409 } as const;
  const raw = row.intake_context.protectedReplacement;
  const replacement = raw && typeof raw === 'object' && 'changeId' in raw && 'suggestion' in raw && raw.changeId === pending.id
    ? readTimeSuggestion(raw.suggestion) : null;
  if (!replacement || replacement.id !== input.suggestionId || replacement.reply || !replacement.priceEstimate
    || replacement.priceEstimate.workMinutes !== row.intake_context.estimatedMinutes) return { ok: false, status: 409 } as const;
  const match = { ...plan.match, ...booking, pendingId: pending.id, replacementId: replacement.id };
  if (input.action === 'decline_replacement') {
    return { ok: true, action: input.action, match, workflow: { ...plan.workflow, revision: plan.workflow.revision + 1 } } as const;
  }
  const quote = readPendingRehearsalQuote(replacement, input.now);
  const window = quote && buildVisitWindow(replacement.date, replacement.time,
    Math.max(MIN_VISIT_RESERVATION_MINUTES, quote.workMinutes), input.now);
  if (!window || window.start !== replacement.start || window.end !== replacement.end
    || Date.parse(window.start) === Date.parse(booking.scheduledStart) || bookingTimeIssue(replacement.date, window, input.now)) {
    return { ok: false, status: 409, reason: 'slot_unavailable' } as const;
  }
  const workflow = advanceTestVisit(plan.workflow, 'reschedule_test', new Date(input.now).toISOString(), plan.session.userId);
  if (!workflow) return { ok: false, status: 409 } as const;
  return { ok: true, action: input.action, match, workflow, date: replacement.date, window,
    suggestion: { ...replacement, reply: 'works' } } as const;
}

// A priced booking is not customer consent. Create only a test offer bound to
// the current persisted booking; never alter the schedule or start the clock.
export function planExistingRehearsalTerms(env: Record<string, string | undefined>, input: Omit<Input, 'fixture'> & {
  fixture: BookedFixture | null;
  caps: Parameters<typeof prepareTestMeteredOffer>[0]['capMinutes'];
  now: number;
}) {
  const plan = privateTransition(env, input, 'offer_terms', 'accepted');
  if (!plan.ok) return plan;
  const row = input.fixture;
  if (!row || !Number.isFinite(input.now) || row.intake_context.billingSandboxAgreement !== undefined) {
    return { ok: false, status: 409 } as const;
  }
  const context = row.intake_context;
  const suggestion = bookedTermsSource(context, plan.workflow.state, row, input.now);
  if (!suggestion || !row.visit_scheduled_start || !row.visit_scheduled_end) return { ok: false, status: 409 } as const;
  const { travelMinutes: travel, workMinutes: work, travelCents, workCents } = suggestion.priceEstimate;
  const estimate = buildSuggestedVisitEstimate(travel, work);
  if (!estimate || estimate.travelCents !== travelCents || estimate.workCents !== workCents
    || work !== context.estimatedMinutes) return { ok: false, status: 409 } as const;
  const workflow = { ...plan.workflow, revision: plan.workflow.revision + 1 };
  const offer = prepareTestMeteredOffer({ estimateMinutes: { travel, work }, capMinutes: input.caps },
    { revision: workflow.revision, scope: context.goals, start: suggestion.start, end: suggestion.end });
  if (!offer) return { ok: false, status: 400 } as const;
  return { ok: true, action: 'offer_terms', workflow, offer, match: { ...plan.match, suggestionId: suggestion.id,
    scheduledStart: row.visit_scheduled_start, scheduledEnd: row.visit_scheduled_end } } as const;
}

// Bind explicit assent to the exact offer saved on the booked fictional visit.
// The adapter must still compare-and-write the pinned row. No card or timer
// activity, payment authorization, or outbound message follows from this plan.
export function planExistingRehearsalConsent(env: Record<string, string | undefined>, input: Omit<Input, 'fixture'> & {
  fixture: BookedFixture | null;
  approvalRevision: number;
  agreed?: boolean;
  setupTestCard?: boolean;
  agreementId: string;
  now: number;
}) {
  const plan = privateTransition(env, input, 'consent', 'accepted');
  if (!plan.ok) return plan;
  const row = input.fixture;
  const context = row?.intake_context;
  if ((!input.agreed && !input.setupTestCard) || !row || !context || !Number.isFinite(input.now)
    || context.billingSandboxAgreement !== undefined || context.billingArrivalClaim !== undefined
    || context.meteredVisitClock !== undefined || row.visit_change_request !== null || !row.visit_scheduled_start
    || !row.visit_scheduled_end) return { ok: false, status: 409 } as const;
  const offer = readTestMeteredOffer(context, row.visit_scheduled_start, row.visit_scheduled_end);
  const booked = readTimeSuggestion(context.timeSuggestion);
  if (!offer || !booked?.priceEstimate || booked.reply !== 'works' || context.customerBookedSuggestionId !== booked.id
    || offer.startsAt !== booked.start || offer.endsAt !== booked.end || Date.parse(offer.startsAt) <= input.now
    || offer.estimateMinutes.travel !== booked.priceEstimate.travelMinutes
    || offer.estimateMinutes.work !== booked.priceEstimate.workMinutes
    || offer.approvalRevision !== input.approvalRevision) return { ok: false, status: 409 } as const;

  const history = testMeteredConsentHistory.safeParse(context.meteredBillingConsentHistory ?? []);
  if (!history.success) return { ok: false, status: 409 } as const;
  const match = { ...plan.match, suggestionId: booked.id, scheduledStart: row.visit_scheduled_start,
    scheduledEnd: row.visit_scheduled_end, approvalRevision: offer.approvalRevision };
  const agreement = matchingTestMeteredConsent(history.data, plan.session.userId, offer);
  if (input.setupTestCard) {
    if (!agreement) return { ok: false, status: 409 } as const;
    if (hasRehearsalTestCard(context.protectedTestCard, agreement, booked.id)) {
      return { ok: true, recorded: true } as const;
    }
    if (context.protectedTestCard !== undefined) return { ok: false, status: 409 } as const;
    return { ok: true, recorded: false, cardMarker: { agreementId: agreement.agreementId, bookingId: booked.id },
      workflow: { ...plan.workflow, revision: plan.workflow.revision + 1 }, match } as const;
  }
  if (agreement) return { ok: true, recorded: true } as const;
  // One offer, one fictional assent. Do not rewrite a different history.
  if (history.data.length) return { ok: false, status: 409 } as const;
  const record = snapshotTestMeteredConsent(offer, {
    agreementId: input.agreementId, userId: plan.session.userId, consentedAt: new Date(input.now).toISOString(),
  });
  if (!record) return { ok: false, status: 409 } as const;
  return { ok: true, recorded: false, history: [record], workflow: { ...plan.workflow, revision: plan.workflow.revision + 1 },
    match } as const;
}

// The host has no real providers. Only the pinned owner can append one
// server-timestamped event after matching the pinned customer's saved assent.
export function planExistingRehearsalMeter(env: Record<string, string | undefined>, input: Omit<Input, 'fixture'> & {
  fixture: BookedFixture | null;
  step: VisitMeterAction;
  now: number;
}) {
  const plan = privateTransition(env, input, 'meter', 'accepted');
  if (!plan.ok) return plan;
  const row = input.fixture;
  const context = row?.intake_context;
  if (!row || !context || context.billingSandboxAgreement !== undefined || context.billingArrivalClaim !== undefined
    || context.meteredCheckoutPreview !== undefined || row.visit_change_request !== null
    || !row.visit_scheduled_start || !row.visit_scheduled_end) return { ok: false, status: 409 } as const;
  const offer = readTestMeteredOffer(context, row.visit_scheduled_start, row.visit_scheduled_end);
  const booked = readTimeSuggestion(context.timeSuggestion);
  if (!offer || !booked?.priceEstimate || booked.reply !== 'works' || context.customerBookedSuggestionId !== booked.id
    || booked.start !== offer.startsAt || booked.end !== offer.endsAt) return { ok: false, status: 409 } as const;
  const agreement = matchingTestMeteredConsent(context.meteredBillingConsentHistory, row.user_id, offer);
  if (!agreement) return { ok: false, status: 409, reason: 'agreement_required' } as const;
  // Old in-progress rehearsals may still finish; only new departures require setup.
  if (context.meteredVisitClock === undefined && !hasRehearsalTestCard(context.protectedTestCard, agreement, booked.id)) {
    return { ok: false, status: 409, reason: 'test_card_required' } as const;
  }
  const prior = savedTestVisitMeter.safeParse(context.meteredVisitClock);
  if (context.meteredVisitClock !== undefined && (!prior.success || prior.data.agreementId !== agreement.agreementId)) {
    return { ok: false, status: 409 } as const;
  }
  const clock = savedTestVisitMeter.safeParse({ agreementId: agreement.agreementId,
    events: [...(prior.success ? prior.data.events : []), { action: input.step, atMs: input.now, actorId: plan.session.userId }] });
  if (!clock.success) return { ok: false, status: 409 } as const;
  const meter = readVisitMeter(clock.data.events, input.now);
  if (!meter) return { ok: false, status: 409 } as const;
  const terminal = input.step === 'checkout' || input.step === 'no_answer';
  const checkout = terminal ? buildTestMeteredCheckout(agreement, meter) : null;
  if (terminal && !checkout) return { ok: false, status: 409 } as const;
  const revision = plan.workflow.revision + 1;
  const checkoutHandoff = input.step === 'checkout' ? prepareVisitV2CheckoutHandoff({
    bookingId: booked.id, checkoutRevision: revision, agreement, meter, checkout,
  }) : null;
  if (input.step === 'checkout' && !checkoutHandoff) return { ok: false, status: 409 } as const;
  return { ok: true, clock: clock.data, meter, checkout, checkoutHandoff, workflow: { ...plan.workflow, revision },
    match: { ...plan.match, suggestionId: booked.id, scheduledStart: row.visit_scheduled_start,
      scheduledEnd: row.visit_scheduled_end, approvalRevision: offer.approvalRevision } } as const;
}
