import 'server-only';

import { createHash } from 'node:crypto';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import { isOperationalVisitHelperPreferenceEnabled } from '@/lib/operational-visit-helper-preference';
import { isOperationalVisitContactEnabled } from '@/lib/operational-visit-contact-settings';
import {
  buildVisitRequestContext, operationalRequestedVisitHelper, operationalVisitContactRequestSchema, operationalVisitTextConsentVersion,
  requestOnlyPilotMode, type OperationalVisitRequest, type VisitRequest,
} from '@/lib/visit-request';
import { existingVisitRehearsalEmail, existingVisitRehearsalMode } from '@/lib/existing-visit-rehearsal-guard.mjs';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { initialVisitWorkflow } from '@/lib/visit-workflow';
import { visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { commitPreparedRequestStatus } from '@/lib/visit-notifications';
import type { issueTestTracking, issueTestVisitClaim } from '@/lib/visit-tracking';

type SaveContext = ReturnType<typeof buildVisitRequestContext> & { requestMode?: string };
type SaveResult = { id: string; status: 200 | 201 } | { error: string; status: 409 | 503 };

export async function saveVisitRequest(
  value: VisitRequest,
  context: SaveContext,
  tracking?: ReturnType<typeof issueTestTracking>['record'],
  invite?: Pick<ReturnType<typeof issueTestVisitClaim>, 'digest' | 'expiresAt'> | null,
): Promise<SaveResult> {
  return persistVisitRequest(value, context, tracking, invite, null);
}

// Server-only entry for the pinned fictional customer setup. This cannot
// create or renew a link, change an existing record, or activate any provider.
export async function savePinnedRehearsalVisit(value: VisitRequest, context: SaveContext, customerId: string): Promise<SaveResult> {
  if (!customerId || context.requestMode !== existingVisitRehearsalMode || value.email !== existingVisitRehearsalEmail
    || value.phone || value.serviceAddress || value.smsConsent) {
    return { error: 'Fictional rehearsal unavailable.', status: 409 };
  }
  return persistVisitRequest(value, context, undefined, undefined, customerId);
}

// Request-only pilot cannot issue a tracking link, create an account claim,
// reserve a time or send anything. Reuse the same verified insert and retry.
export async function savePilotVisitRequest(value: VisitRequest): Promise<SaveResult> {
  if (value.phone || value.serviceAddress || value.smsConsent) return { error: 'Contact details are not supported.', status: 409 };
  return persistVisitRequest(value, { ...buildVisitRequestContext(value, true), requestMode: requestOnlyPilotMode },
    undefined, undefined, null);
}

// A normal intake remains only a request until later owner and customer
// actions. No account, invite, reservation or provider operation is created.
export async function saveOperationalVisitRequest(value: OperationalVisitRequest): Promise<SaveResult> {
  if (isOperationalVisitContactEnabled()) {
    // Validate again at the server-only persistence boundary in case a new
    // caller bypasses the public route. Consent is proof, not a send action.
    const parsed = operationalVisitContactRequestSchema.safeParse(value);
    if (!parsed.success) return { error: 'A service address and valid contact details are required.', status: 409 };
    value = parsed.data;
  } else if (value.phone || value.serviceAddress || value.smsConsent) {
    return { error: 'Contact details are not supported.', status: 409 };
  }
  if (value.providerPreference !== undefined && (!isOperationalVisitHelperPreferenceEnabled()
    || !operationalRequestedVisitHelper.safeParse(value.providerPreference).success)) {
    return { error: 'Helper preference is not supported.', status: 409 };
  }
  const context = { ...buildVisitRequestContext(value, true, operationalVisitTextConsentVersion),
    ...(value.providerPreference ? { providerPreference: { version: 1, helper: value.providerPreference } } : {}),
    ...(value.preferredTime ? { preferredTime: value.preferredTime } : {}), requestMode: operationalVisitMode };
  return persistVisitRequest(value, context, undefined, undefined, null);
}

async function persistVisitRequest(
  value: VisitRequest, context: SaveContext,
  tracking: ReturnType<typeof issueTestTracking>['record'] | undefined,
  invite: Pick<ReturnType<typeof issueTestVisitClaim>, 'digest' | 'expiresAt'> | null | undefined,
  customerId: string | null,
): Promise<SaveResult> {
  const fingerprint = createHash('sha256').update(JSON.stringify({ name: value.name, email: value.email, context, ...(customerId ? { customerId } : {}) })).digest('hex');
  const db = getSupabaseAdmin();
  const workflow = initialVisitWorkflow(new Date().toISOString());
  // The normal request-only lane stages delivery intent in the same insert as
  // the request. Keep the fingerprint unchanged so pre-existing requests can
  // still be safely retried. No token, email destination or delivery is created.
  const noticeIntent = context.requestMode === requestOnlyPilotMode || context.requestMode === operationalVisitMode ? {
    operationalRequestNotice: { version: 1, revision: 0, event: 'request_received', delivery: 'disabled', audiences: ['customer', 'owner'] },
  } : {};
  const saved = await withTimeout(Promise.resolve(db.from('projects').insert({
    id: value.requestId, name: value.name, email: value.email, message: value.goals,
    service: 'visit-request', status: 'submitted', user_id: customerId, customer_id: null,
    ...(invite ? { visit_claim_digest: invite.digest, visit_claim_expires_at: invite.expiresAt } : {}),
    intake_context: { ...context, ...noticeIntent, submissionFingerprint: fingerprint, ...(tracking ? { tracking } : {}), workflow },
  }).select('id').single()), TIMEOUT_LIMITS.DATABASE, 'Save visit request');
  if (saved.error) {
    if (saved.error.code !== '23505') return { error: 'Could not save request. Retry the same draft.', status: 503 };
    const prior = db.from('projects').select('id,fingerprint:intake_context->>submissionFingerprint')
      .eq('id', value.requestId).eq('service', 'visit-request');
    const scoped = customerId ? prior.eq('user_id', customerId).eq('email', existingVisitRehearsalEmail)
      .eq('intake_context->>requestMode', existingVisitRehearsalMode)
      : context.requestMode === requestOnlyPilotMode ? prior.eq('intake_context->>requestMode', requestOnlyPilotMode).is('user_id', null)
        : context.requestMode === operationalVisitMode ? prior.eq('intake_context->>requestMode', operationalVisitMode) : prior;
    const previous = await withTimeout(Promise.resolve(scoped.maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Reconcile visit request retry');
    if (previous.error) return { error: 'Could not verify request. Retry the same draft.', status: 503 };
    if (!previous.data || previous.data.fingerprint !== fingerprint) {
      return { error: 'This request key is already in use with different details. Review your original submission.', status: 409 };
    }
    return { id: previous.data.id, status: 200 };
  }
  if (!saved.data?.id) return { error: 'Could not verify request. Retry the same draft.', status: 503 };
  return { id: saved.data.id, status: 201 };
}

// Server-only disposable adapter for the guarded issuance contract. There is
// deliberately no public route or hosted enable flag. Only a fictional,
// still-unclaimed pilot row can be changed; compare the full saved context
// and row timestamp so concurrent changes cannot be overwritten.
export async function saveDisposableRequestStatusNotice(reference: string, siteUrl: string | undefined) {
  if (!visitRequestTestEnabled() || process.env.OFFLINE_ASSEMBLY_PROOF !== 'true'
    || process.env.SKIP_EMAILS !== 'true' || process.env.TRANSACTIONAL_RESEND_PROVIDER !== 'disabled'
    || process.env.STRIPE_INVOICE_PROVIDER !== 'disabled'
    || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(reference)) return null;
  try {
    const db = getSupabaseAdmin();
    const scoped = () => db.from('projects');
    const row = await withTimeout(Promise.resolve(scoped().select('id,email,updated_at,intake_context')
      .eq('id', reference).eq('service', 'visit-request').eq('status', 'submitted')
      .is('user_id', null).eq('intake_context->>requestMode', requestOnlyPilotMode).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read disposable notice status');
    if (row.error || !row.data || !row.data.email?.endsWith('.invalid')
      || !row.data.updated_at || !row.data.intake_context) return null;
    const saved = row.data;
    return await commitPreparedRequestStatus({
      reference, savedContext: saved.intake_context, rowVersion: saved.updated_at,
    }, siteUrl, async change => {
      const result = await withTimeout(Promise.resolve(scoped().update({
        intake_context: { ...saved.intake_context, ...change.patch },
        updated_at: new Date().toISOString(),
      }).eq('id', change.reference).eq('service', 'visit-request').eq('status', 'submitted')
        .is('user_id', null).eq('email', saved.email)
        .eq('intake_context->>requestMode', requestOnlyPilotMode)
        .eq('updated_at', change.expectedRowVersion)
        .eq('intake_context', JSON.stringify(change.expectedContext))
        .select('id,intake_context').maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Save disposable notice status');
      if (result.error || !result.data) return null;
      return { reference: result.data.id, savedContext: result.data.intake_context };
    }, 'disposable');
  } catch {
    return null;
  }
}
