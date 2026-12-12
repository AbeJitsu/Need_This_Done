import 'server-only';

import { z } from 'zod';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalCheckoutNoticeReadable, operationalDeclineNoticeReadable, operationalLifecycleDestinationEnabled, operationalLifecycleNoticeFields } from '@/lib/operational-lifecycle-delivery-settings';
import { readOperationalLifecycleLedger } from '@/lib/operational-lifecycle-ledger';
import { operationalVisitMode, verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import { currentProtectedVisitDeliveryNotice } from '@/lib/protected-visit-notice-intents';
import { getSupabaseAdmin } from '@/lib/supabase';
import { prepareVisitLifecycleDelivery } from '@/lib/visit-lifecycle-delivery';

export function operationalLifecycleReadinessSettings() {
  if (process.env.CALMER_LIFECYCLE_DELIVERY_READINESS_ENABLED !== 'true'
    || process.env.SKIP_EMAILS !== 'true' || process.env.TRANSACTIONAL_RESEND_PROVIDER !== 'disabled') return null;
  const owner = z.uuid().safeParse(process.env.CALMER_REQUEST_PILOT_OWNER_ID);
  if (!owner.success) return null;
  try {
    const site = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? '');
    return site.protocol === 'https:' && site.pathname === '/' && !site.search && !site.hash && !site.username && !site.password
      ? { ownerId: owner.data, origin: site.origin } : null;
  } catch { return null; }
}

type Readiness = { readiness: 'disabled' | 'needs_review' | 'prepared' | 'already_accepted'; revision: number; delivery: 'disabled' };

export async function readOperationalLifecycleReadiness(reference: string, owner: string, only?: 'checkout' | 'declined'): Promise<Readiness | null> {
  const settings = operationalLifecycleReadinessSettings();
  if (settings?.ownerId !== owner || !z.uuid().safeParse(reference).success) return null;
  const db = getSupabaseAdmin();
  const row = await withTimeout(Promise.resolve(db.from('projects').select(operationalLifecycleNoticeFields)
    .eq('id', reference).eq('service', 'visit-request').eq('intake_context->>requestMode', operationalVisitMode).maybeSingle()),
  TIMEOUT_LIMITS.DATABASE, 'Read lifecycle notice snapshot');
  if (row.error) throw new Error('Notice snapshot unavailable.');
  const saved = row.data;
  if (!saved?.user_id || saved.user_id === owner || !saved.email) return null;
  const notice = currentProtectedVisitDeliveryNotice(saved.intake_context);
  if (!notice || (only && notice.event !== only)) return null;
  const { revision, event } = notice;
  const result = (readiness: Readiness['readiness']): Readiness => ({ readiness, revision, delivery: 'disabled' });
  if (event === 'checkout') {
    if (!operationalCheckoutNoticeReadable(saved, reference, owner, Date.now())) return result('needs_review');
    if (!operationalLifecycleDestinationEnabled(event)) return result('disabled');
  }

  if (event === 'declined') {
    if (!operationalDeclineNoticeReadable(saved, reference, owner, revision)) return result('needs_review');
    if (!operationalLifecycleDestinationEnabled(event)) return result('disabled');
  }
  const linked = await withTimeout(db.auth.admin.getUserById(saved.user_id), TIMEOUT_LIMITS.DATABASE, 'Verify lifecycle notice account');
  if (linked.error) throw new Error('Notice account unavailable.');
  const user = linked.data.user;
  const email = user?.id === saved.user_id ? verifiedOperationalVisitEmail(user) : null;
  if (!email) return null;
  const prepared = await prepareVisitLifecycleDelivery({
    reference, revision, savedContext: saved.intake_context, savedCustomerEmail: saved.email, verifiedLinkedEmail: email,
  }, { siteUrl: settings.origin, readOperations: key => readOperationalLifecycleLedger(db, key) });
  const fresh = operationalLifecycleReadinessSettings();
  if (fresh?.ownerId !== settings.ownerId || fresh.origin !== settings.origin) return null;
  if ((event === 'checkout' || event === 'declined') && !operationalLifecycleDestinationEnabled(event)) return result('disabled');
  return result(prepared.outcome);
}
