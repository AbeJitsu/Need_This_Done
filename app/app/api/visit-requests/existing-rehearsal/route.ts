import { NextResponse } from 'next/server';
import { verifyAuth } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import {
  existingVisitRehearsalEmail,
  existingVisitRehearsalMode,
} from '@/lib/existing-visit-rehearsal-guard.mjs';
import { readExistingVisitRehearsalReceipt } from '@/lib/existing-visit-rehearsal-read.mjs';
import { canRequestVisitChange, readPendingVisitChange } from '@/lib/visit-change-request';
import { projectExistingRehearsalMeter } from '@/lib/existing-visit-rehearsal-meter-read';
import { projectRehearsalTerms } from '@/lib/visit-billing-consent';
import { readPendingRehearsalQuote, readRehearsalQuoteDecision } from '@/lib/visit-time-suggestion';

export const dynamic = 'force-dynamic';

const privateResponse = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
export async function GET(request: Request) {
  const result = await readExistingVisitRehearsalReceipt(process.env, request, {
    projectMeter: (row, owner) => projectExistingRehearsalMeter(row, Date.now(), owner),
    projectTerms: projectRehearsalTerms,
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
      const auth = await verifyAuth();
      if (auth.error || (auth.user.id !== ownerId && auth.user.id !== customerId)) return null;
      const role = await withTimeout(Promise.resolve(getSupabaseAdmin().from('user_roles')
        .select('role').eq('user_id', auth.user.id).eq('role', 'admin').maybeSingle()),
      TIMEOUT_LIMITS.DATABASE, 'Check fictional visit rehearsal role');
      if (role.error) throw new Error('Could not check rehearsal role.');
      return { userId: auth.user.id, isAdmin: role.data?.role === 'admin' };
    },
    async loadFixture(visitId, customerId) {
      const result = await withTimeout(Promise.resolve(getSupabaseAdmin().from('projects')
        .select('id, service, email, user_id, message, estimate:intake_context->estimatedMinutes, request_mode:intake_context->>requestMode, state:intake_context->workflow->>state, revision:intake_context->workflow->revision, suggestion:intake_context->timeSuggestion, replacement:intake_context->protectedReplacement, visit_scheduled_start, booked_suggestion_id:intake_context->>customerBookedSuggestionId, visit_scheduled_end, visit_change_request, offer:intake_context->meteredBillingOffer, approval_revision:intake_context->billingApprovalRevision, consent_history:intake_context->meteredBillingConsentHistory, clock:intake_context->meteredVisitClock, checkout:intake_context->meteredCheckoutPreview, feedback:intake_context->visitFeedback')
        .eq('id', visitId).eq('service', 'visit-request').eq('email', existingVisitRehearsalEmail)
        .eq('user_id', customerId).eq('intake_context->>requestMode', existingVisitRehearsalMode).maybeSingle()),
      TIMEOUT_LIMITS.DATABASE, 'Read fictional visit rehearsal receipt');
      if (result.error) throw new Error('Could not read rehearsal receipt.');
      const row = result.data;
      return row ? {
        id: row.id, service: row.service, email: row.email, user_id: row.user_id,
        intake_context: { requestMode: row.request_mode }, state: row.state, revision: row.revision, suggestion: row.suggestion,
        goal: row.message, estimatedMinutes: row.estimate,
        scheduledStart: row.visit_scheduled_start, bookedSuggestionId: row.booked_suggestion_id,
        scheduledEnd: row.visit_scheduled_end, offer: row.offer, approvalRevision: row.approval_revision, consentHistory: row.consent_history,
        clock: row.clock, checkout: row.checkout, feedback: row.feedback, changeRequest: row.visit_change_request, replacement: row.replacement,
      } : null;
    },
  });
  return privateResponse(result.body, result.status);
}
