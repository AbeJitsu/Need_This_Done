import { existingVisitRehearsalConfigIssues } from './existing-visit-rehearsal-profile.mjs';
/** @typedef {{ id: string, start: string, travelMinutes: number, workMinutes: number, travelCents: number, workCents: number }} ReceiptQuote */
import { existingVisitRehearsalSample, matchesExistingVisitRehearsalOrigin, permitsExistingVisitRehearsalAction } from './existing-visit-rehearsal-guard.mjs';

/**
 * Read one private receipt, without accepting IDs or modes from the browser.
 * Callbacks are server-only. loadFixture may read only the configured row.
 * @param {Record<string, string | undefined>} env
 * @param {Request} request
 * @param {{
 *  getSession: (ownerId: string, customerId: string) => Promise<{userId: string,isAdmin: boolean}|null>,
 *  loadFixture: (visitId: string, customerId: string) => Promise<(NonNullable<Parameters<typeof permitsExistingVisitRehearsalAction>[1]['row']> & { state: unknown, revision: unknown, workflowEvents?: unknown, noticeIntents?: unknown, goal?: unknown, estimatedMinutes?: unknown, suggestion?: unknown, scheduledStart?: unknown, bookedSuggestionId?: unknown, scheduledEnd?: unknown, offer?: unknown, approvalRevision?: unknown, consentHistory?: unknown, cardMarker?: unknown, clock?: unknown, checkout?: unknown, checkoutHandoff?: unknown, feedback?: unknown, tip?: unknown, changeRequest?: unknown, replacement?: unknown }) | null>,
 *  projectDecision?: (row: { state: unknown, suggestion?: unknown, scheduledStart?: unknown, bookedSuggestionId?: unknown }) => { status: 'booked', start: string } | { status: 'declined' } | null,
 *  projectTerms?: (row: { offer?: unknown, approvalRevision?: unknown, consentHistory?: unknown, cardMarker?: unknown, bookedSuggestionId?: unknown, scheduledStart?: unknown, scheduledEnd?: unknown, user_id: string }) => { approvalRevision: number, estimateMinutes: { travel: number, work: number }, capMinutes: { travel: number, work: number }, recorded: boolean, cardReady?: boolean } | null,
 *  projectNoticeEvents?: (row: { revision: unknown, noticeIntents?: unknown }) => readonly { revision: number, event: string }[] | null,
 *  projectHistory?: (row: { workflowEvents?: unknown, clock?: unknown }, verifiedMeter: boolean) => readonly { kind: string, at: string }[],
 *  projectCustomerHistory?: (row: { workflowEvents?: unknown, clock?: unknown }) => readonly { kind: string, at: string }[],
 *  projectCustomerPayment?: (row: { id: string, user_id: string, state: unknown, revision: unknown, bookedSuggestionId?: unknown, goal?: unknown, offer?: unknown, approvalRevision?: unknown, consentHistory?: unknown, clock?: unknown, scheduledStart?: unknown, scheduledEnd?: unknown, checkout?: unknown, checkoutHandoff?: unknown }) => Promise<string>,
 *  projectMeter?: (row: { user_id: string }, owner: boolean) => { checkout?: object } | null,
 *  projectChange?: (row: { offer?: unknown, approvalRevision?: unknown, consentHistory?: unknown, clock?: unknown, changeRequest?: unknown }, start: string) => { pending: 'reschedule' | 'cancel' | null } | null,
 *  projectQuote?: (value: unknown) => ReceiptQuote | null,
 *  projectReplacement?: (row: { replacement?: unknown, changeRequest?: unknown, estimatedMinutes?: unknown }) => ReceiptQuote | null,
 * }} deps
 */
export async function readExistingVisitRehearsalReceipt(env, request, deps) {
  const unavailable = { status: 404, body: { error: 'Rehearsal unavailable.' } };
  if (env.CALMER_EXISTING_REHEARSAL_READ_ENABLED !== 'true'
    || existingVisitRehearsalConfigIssues(env).length !== 0
    || !matchesExistingVisitRehearsalOrigin(env, request, 'GET')
    || new URL(request.url).search) return unavailable;

  const owner = env.CALMER_EXISTING_REHEARSAL_OWNER_ID ?? '';
  const customer = env.CALMER_EXISTING_REHEARSAL_CUSTOMER_ID ?? '';
  const visitId = env.CALMER_EXISTING_REHEARSAL_VISIT_ID ?? '';
  try {
    const session = await deps.getSession(owner, customer);
    if (!session) return unavailable;
    const operation = session.userId === owner && session.isAdmin === true ? 'owner_read'
      : session.userId === customer && session.isAdmin === false ? 'customer_read' : null;
    if (!operation) return unavailable;
    const row = await deps.loadFixture(visitId, customer);
    if (!permitsExistingVisitRehearsalAction(env, { request, operation, visitId, session, row })) {
      return unavailable;
    }
    if (!row || (row.state !== 'received' && row.state !== 'under_review' && row.state !== 'declined' && row.state !== 'accepted' && row.state !== 'canceled')
      || typeof row.revision !== 'number' || !Number.isSafeInteger(row.revision) || row.revision < 0) {
      return { status: 503, body: { error: 'Rehearsal could not be verified.' } };
    }
    if ((row.state === 'declined' || row.state === 'canceled') && (row.scheduledStart !== null || row.scheduledEnd !== null || row.changeRequest !== null)) {
      return { status: 503, body: { error: 'Rehearsal could not be verified.' } };
    }
    const outcome = row.state === 'declined' ? null : deps.projectDecision?.(row);
    if (row.state === 'accepted' && outcome?.status !== 'booked') {
      return { status: 503, body: { error: 'Rehearsal could not be verified.' } };
    }
    const decision = outcome?.status === 'booked' ? { status: outcome.status, start: outcome.start }
      : outcome?.status === 'declined' ? { status: outcome.status } : null;
    const requestChange = decision?.status === 'booked' ? deps.projectChange?.(row, decision.start) : null;
    const offer = decision?.status === 'booked' ? deps.projectTerms?.(row) : null;
    const terms = offer ? { approvalRevision: offer.approvalRevision, recorded: offer.recorded, ...(offer.cardReady ? { cardReady: true } : {}),
      estimateMinutes: { travel: offer.estimateMinutes.travel, work: offer.estimateMinutes.work },
      capMinutes: { travel: offer.capMinutes.travel, work: offer.capMinutes.work } } : null;
    const meter = terms?.recorded && (offer?.cardReady || row.clock != null) ? deps.projectMeter?.(row, operation === 'owner_read') : null;
    const history = operation === 'owner_read' ? deps.projectHistory?.(row, meter != null) : undefined;
    const customerHistory = operation === 'customer_read' && meter?.checkout
      ? deps.projectCustomerHistory?.(row) : undefined;
    const customerPayment = operation === 'customer_read' && meter?.checkout
      ? await deps.projectCustomerPayment?.(row) : undefined;
    const noticeEvents = operation === 'owner_read' ? deps.projectNoticeEvents?.(row) : undefined;
    const replacement = requestChange?.pending === 'reschedule' ? deps.projectReplacement?.(row) : null;
    const replacementQuote = replacement ? { id: replacement.id, start: replacement.start,
      travelMinutes: replacement.travelMinutes, workMinutes: replacement.workMinutes,
      travelCents: replacement.travelCents, workCents: replacement.workCents } : null;
    const proposed = row.state === 'under_review' ? deps.projectQuote?.(row.suggestion) : null;
    // Explicitly allowlist the public fields even if the adapter returns more.
    const quote = proposed ? { id: proposed.id, start: proposed.start,
      travelMinutes: proposed.travelMinutes, workMinutes: proposed.workMinutes,
      travelCents: proposed.travelCents, workCents: proposed.workCents } : null;
    // Return the known sample only after the saved values match it. Never echo a row's raw message.
    const requestSummary = operation === 'owner_read' && (row.state === 'received' || row.state === 'under_review')
      && row.goal === existingVisitRehearsalSample.goal && row.estimatedMinutes === existingVisitRehearsalSample.estimatedMinutes
      ? existingVisitRehearsalSample : null;
    return { status: 200, body: { reference: visitId, state: row.state, revision: row.revision,
      testMode: true, ...(noticeEvents !== undefined ? { noticeEvents } : {}), ...(history?.length ? { history } : {}), ...(customerHistory?.length ? { customerHistory } : {}), ...(customerPayment ? { customerPayment } : {}), ...(requestSummary ? { requestSummary } : {}), ...(decision ? { decision } : {}), ...(requestChange ? { requestChange: { pending: requestChange.pending } } : {}), ...(replacementQuote ? { replacementQuote } : {}), ...(terms ? { terms } : {}), ...(meter ? { meter } : {}), ...(quote && !decision ? { quote } : {}) } };
  } catch {
    return { status: 503, body: { error: 'Rehearsal could not be verified.' } };
  }
}
