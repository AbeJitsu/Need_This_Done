import 'server-only';

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalCheckoutNoticeReadable, operationalLifecycleDestinationEnabled, operationalLifecycleNoticeFields } from '@/lib/operational-lifecycle-delivery-settings';
import { readOperationalLifecycleLedger } from '@/lib/operational-lifecycle-ledger';
import { operationalLifecycleReadinessSettings } from '@/lib/operational-lifecycle-readiness';
import { operationalVisitMode, verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import { closedOperationalVisitCheckoutScope } from '@/lib/operational-visit-booked-stripe-test-checkout';
import { receiptRow } from '@/lib/operational-visit-receipt';
import { loadOrdinaryVisitTestSettlementStatus, ordinaryTestSettlementSettings } from '@/lib/ordinary-visit-test-settlement-status';
import { getSupabaseAdmin } from '@/lib/supabase';
import { configuredVisitEmailLinks } from '@/lib/visit-email-content';
import { prepareLedgerBackedVisitEmail } from '@/lib/visit-lifecycle-delivery';

function settings() {
  if (process.env.CALMER_PAID_RECEIPT_EMAIL_READINESS_ENABLED !== 'true' || !operationalLifecycleDestinationEnabled('checkout')) return null;
  const notice = operationalLifecycleReadinessSettings();
  const settlement = ordinaryTestSettlementSettings();
  return notice && settlement?.ownerId === notice.ownerId && settlement.origin === notice.origin
    ? { ...notice, accountId: settlement.accountId } : null;
}

type PaidReceiptReadiness = 'prepared' | 'already_accepted' | 'settlement_pending' | 'needs_review';

/** Preview the exact test-paid receipt email. This has no send or provider
 * lookup path, even if a stale UI still presents its former status. */
export async function readOperationalPaidReceiptReadiness(reference: string, owner: string): Promise<PaidReceiptReadiness | null> {
  const gate = settings();
  if (gate?.ownerId !== owner || !z.uuid().safeParse(reference).success) return null;
  try {
    const db = getSupabaseAdmin();
    const read = () => withTimeout(Promise.resolve(db.from('projects').select(operationalLifecycleNoticeFields)
      .eq('id', reference).eq('service', 'visit-request').eq('intake_context->>requestMode', operationalVisitMode).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read paid receipt email snapshot');
    const row = await read();
    if (row.error) return 'needs_review';
    const saved = receiptRow.safeParse(row.data);
    if (!saved.success || !operationalCheckoutNoticeReadable(saved.data, reference, owner, Date.now())) return null;
    const scope = closedOperationalVisitCheckoutScope(saved.data, owner, Date.now());
    if (!scope || !isDeepStrictEqual(settings(), gate)) return null;
    const proof = await loadOrdinaryVisitTestSettlementStatus(scope);
    if (!isDeepStrictEqual(settings(), gate)) return null;
    if (proof !== 'verified') return proof === 'not_recorded' || proof === 'awaiting_confirmation' ? 'settlement_pending' : 'needs_review';

    const accountEmail = async () => {
      const linked = await withTimeout(db.auth.admin.getUserById(scope.userId),
        TIMEOUT_LIMITS.DATABASE, 'Verify paid receipt customer');
      const user = linked.data?.user;
      return !linked.error && user?.id === scope.userId ? verifiedOperationalVisitEmail(user) : null;
    };
    const email = await accountEmail();
    if (!email || saved.data.email.trim().toLowerCase() !== email) return 'needs_review';
    const receipt = configuredVisitEmailLinks(gate.origin, reference).receipt;
    if (!receipt) return null;
    // Stable across subsequent feedback-only workflow revisions; never share a
    // key with checkout notices, live settlements, or another payment scope.
    const digest = createHash('sha256').update(JSON.stringify([gate.accountId, scope])).digest('hex');
    const key = 'visit-v2:' + reference + ':paid-test-receipt:' + digest + ':customer';
    const prepared = await prepareLedgerBackedVisitEmail(reference, email, key, 'customer_receipt', { portal: receipt },
      operationKey => readOperationalLifecycleLedger(db, operationKey), true);
    const fresh = await read();
    if (!isDeepStrictEqual(settings(), gate)) return null;
    if (fresh.error || !isDeepStrictEqual(fresh.data, row.data) || await accountEmail() !== email) return 'needs_review';
    return isDeepStrictEqual(settings(), gate) ? prepared.outcome : null;
  } catch {
    return isDeepStrictEqual(settings(), gate) ? 'needs_review' : null;
  }
}
