import 'server-only';
import type { verifyAuth } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import {
  existingVisitRehearsalEmail,
  existingVisitRehearsalMode,
} from '@/lib/existing-visit-rehearsal-guard.mjs';
import { readExistingVisitRehearsalReceipt } from '@/lib/existing-visit-rehearsal-read.mjs';
import { canRequestVisitChange, readPendingVisitChange } from '@/lib/visit-change-request';
import { projectProtectedCustomerVisitHistory, projectProtectedVisitHistory } from '@/lib/protected-visit-history';
import { summarizeProtectedVisitNotices } from '@/lib/protected-visit-notice-intents';
import { projectExistingRehearsalMeter } from '@/lib/existing-visit-rehearsal-meter-read';
import { readProtectedCustomerPayment } from '@/lib/existing-visit-rehearsal-payment-read';
import { projectRehearsalTerms } from '@/lib/visit-billing-consent';
import { readPendingRehearsalQuote, readRehearsalQuoteDecision } from '@/lib/visit-time-suggestion';

export function readProtectedVisitReceipt(request: Request, source: { verifiedOwnerId: string } | { authenticate: typeof verifyAuth }) {
  const includeNotices = 'verifiedOwnerId' in source;
  return readExistingVisitRehearsalReceipt(process.env, request, {
    projectNoticeEvents: includeNotices ? (row) => row.noticeIntents === null || row.noticeIntents === undefined ? []
      : summarizeProtectedVisitNotices({ workflow: { revision: row.revision }, protectedNoticeIntents: row.noticeIntents }) : undefined,
    projectMeter: (row, owner) => projectExistingRehearsalMeter(row, Date.now(), owner),
    projectTerms: projectRehearsalTerms,
    projectCustomerHistory: (row) => projectProtectedCustomerVisitHistory(row.workflowEvents, row.clock, Date.now()),
    projectCustomerPayment: (row) => readProtectedCustomerPayment(row, Date.now()),
    projectHistory: (row, verifiedMeter) => projectProtectedVisitHistory(row.workflowEvents, verifiedMeter ? row.clock : null, Date.now()),
    projectChange: (row, start) => {
      if (row.offer != null || row.approvalRevision != null || row.consentHistory != null || row.clock != null
        || !canRequestVisitChange('accepted', start)) return null;
      const pending = readPendingVisitChange(row.changeRequest);
      return row.changeRequest == null || pending ? { pending: pending?.kind ?? null } : null;
    },
    projectReplacement: (row) => {
      const pending = readPendingVisitChange(row.changeRequest);
      const raw = row.replacement;
      if (pending?.kind !== 'reschedule' || !raw || typeof raw !== 'object' || !('changeId' in raw)
        || !('suggestion' in raw) || raw.changeId !== pending.id) return null;
      const quote = readPendingRehearsalQuote(raw.suggestion, Date.now());
      return quote?.workMinutes === row.estimatedMinutes ? quote : null;
    },
    projectDecision: readRehearsalQuoteDecision,
    projectQuote: (value) => readPendingRehearsalQuote(value, Date.now()),
    async getSession(ownerId, customerId) {
      if ('verifiedOwnerId' in source) return source.verifiedOwnerId === ownerId ? { userId: ownerId, isAdmin: true } : null;
      const auth = await source.authenticate();
      if (auth.error || (auth.user.id !== ownerId && auth.user.id !== customerId)) return null;
      const role = await withTimeout(Promise.resolve(getSupabaseAdmin().from('user_roles')
        .select('role').eq('user_id', auth.user.id).eq('role', 'admin').maybeSingle()),
      TIMEOUT_LIMITS.DATABASE, 'Check fictional visit rehearsal role');
      if (role.error) throw new Error('Could not check rehearsal role.');
      return { userId: auth.user.id, isAdmin: role.data?.role === 'admin' };
    },
    async loadFixture(visitId, customerId) {
      const result = await withTimeout(Promise.resolve(getSupabaseAdmin().from('projects')
        .select('id, service, email, user_id, message, estimate:intake_context->estimatedMinutes, request_mode:intake_context->>requestMode, state:intake_context->workflow->>state, revision:intake_context->workflow->revision, workflow_events:intake_context->workflow->events, suggestion:intake_context->timeSuggestion, replacement:intake_context->protectedReplacement, visit_scheduled_start, booked_suggestion_id:intake_context->>customerBookedSuggestionId, visit_scheduled_end, visit_change_request, offer:intake_context->meteredBillingOffer, approval_revision:intake_context->billingApprovalRevision, consent_history:intake_context->meteredBillingConsentHistory, card_marker:intake_context->protectedTestCard, clock:intake_context->meteredVisitClock, checkout:intake_context->meteredCheckoutPreview, checkout_handoff:intake_context->protectedCheckoutHandoff, feedback:intake_context->visitFeedback, tip:intake_context->protectedTestTip, notice_intents:intake_context->protectedNoticeIntents')
        .eq('id', visitId).eq('service', 'visit-request').eq('email', existingVisitRehearsalEmail)
        .eq('user_id', customerId).eq('intake_context->>requestMode', existingVisitRehearsalMode).maybeSingle()),
      TIMEOUT_LIMITS.DATABASE, 'Read fictional visit rehearsal receipt');
      if (result.error) throw new Error('Could not read rehearsal receipt.');
      const row = result.data;
      return row ? {
        id: row.id, service: row.service, email: row.email, user_id: row.user_id,
        intake_context: { requestMode: row.request_mode }, state: row.state, revision: row.revision, workflowEvents: row.workflow_events, noticeIntents: includeNotices ? row.notice_intents : undefined, suggestion: row.suggestion,
        goal: row.message, estimatedMinutes: row.estimate,
        scheduledStart: row.visit_scheduled_start, bookedSuggestionId: row.booked_suggestion_id,
        scheduledEnd: row.visit_scheduled_end, offer: row.offer, approvalRevision: row.approval_revision, consentHistory: row.consent_history, cardMarker: row.card_marker,
        clock: row.clock, checkout: row.checkout, checkoutHandoff: row.checkout_handoff, feedback: row.feedback, tip: row.tip, changeRequest: row.visit_change_request, replacement: row.replacement,
      } : null;
    },
  });
}
