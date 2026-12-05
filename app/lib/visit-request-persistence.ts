import 'server-only';

import { createHash } from 'node:crypto';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import type { buildVisitRequestContext, VisitRequest } from '@/lib/visit-request';
import { initialVisitWorkflow } from '@/lib/visit-workflow';
import type { issueTestTracking, issueTestVisitClaim } from '@/lib/visit-tracking';

type SaveContext = ReturnType<typeof buildVisitRequestContext> & { requestMode?: string };
type SaveResult = { id: string; status: 200 | 201 } | { error: string; status: 409 | 503 };

export async function saveVisitRequest(
  value: VisitRequest,
  context: SaveContext,
  tracking?: ReturnType<typeof issueTestTracking>['record'],
  invite?: Pick<ReturnType<typeof issueTestVisitClaim>, 'digest' | 'expiresAt'> | null,
): Promise<SaveResult> {
  const fingerprint = createHash('sha256').update(JSON.stringify({ name: value.name, email: value.email, context })).digest('hex');
  const db = getSupabaseAdmin();
  const workflow = initialVisitWorkflow(new Date().toISOString());
  const saved = await withTimeout(Promise.resolve(db.from('projects').insert({
    id: value.requestId, name: value.name, email: value.email, message: value.goals,
    service: 'visit-request', status: 'submitted', user_id: null, customer_id: null,
    ...(invite ? { visit_claim_digest: invite.digest, visit_claim_expires_at: invite.expiresAt } : {}),
    intake_context: { ...context, submissionFingerprint: fingerprint, ...(tracking ? { tracking } : {}), workflow },
  }).select('id').single()), TIMEOUT_LIMITS.DATABASE, 'Save visit request');
  if (saved.error) {
    if (saved.error.code !== '23505') return { error: 'Could not save request. Retry the same draft.', status: 503 };
    const previous = await withTimeout(Promise.resolve(db.from('projects').select('id,intake_context').eq('id', value.requestId).eq('service', 'visit-request').maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Reconcile visit request retry');
    if (previous.error) return { error: 'Could not verify request. Retry the same draft.', status: 503 };
    if (!previous.data || previous.data.intake_context?.submissionFingerprint !== fingerprint) {
      return { error: 'This request key is already in use with different details. Review your original submission.', status: 409 };
    }
    return { id: previous.data.id, status: 200 };
  }
  if (!saved.data?.id) return { error: 'Could not verify request. Retry the same draft.', status: 503 };
  return { id: saved.data.id, status: 201 };
}
