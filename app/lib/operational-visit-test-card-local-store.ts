import 'server-only';

import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { getSupabaseAdmin } from '@/lib/supabase';
import type { OperationalVisitTestCardEvidenceRow } from '@/lib/operational-visit-test-card-evidence-store';

const savedFields = 'id,user_id,email,updated_at,visit_scheduled_start,visit_scheduled_end,visit_change_request,intake_context';

/** Local-only DB transport for the evidence coordinator. Never attach this
 * to the hosted booking flow. The booking state and payment mode stay intact. */
export async function compareAndSaveLocalOperationalTestCardEvidence(
  previous: OperationalVisitTestCardEvidenceRow,
  nextContext: Record<string, unknown>,
): Promise<unknown> {
  if (process.env.ENV_TARGET !== 'local' || process.env.VERCEL_ENV === 'production'
    || process.env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:54321'
    || process.env.OFFLINE_ASSEMBLY_PROOF !== 'true' || process.env.STRIPE_INVOICE_PROVIDER !== 'disabled'
    || process.env.CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID !== previous.id) return null;
  const saved = await withTimeout(Promise.resolve(getSupabaseAdmin().from('projects')
    .update({ intake_context: nextContext, updated_at: new Date().toISOString() })
    .eq('id', previous.id).eq('user_id', previous.user_id).eq('email', previous.email)
    .eq('service', 'visit-request').eq('status', 'submitted')
    .eq('updated_at', previous.updated_at)
    .eq('visit_scheduled_start', previous.visit_scheduled_start).eq('visit_scheduled_end', previous.visit_scheduled_end)
    .is('visit_change_request', null)
    .eq('intake_context->>requestMode', operationalVisitMode)
    .eq('intake_context', JSON.stringify(previous.intake_context))
    .select(savedFields).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Save local-only test card evidence');
  return saved.error ? null : saved.data;
}
