import Link from 'next/link';
import { redirect } from 'next/navigation';
import { verifyAuth } from '@/lib/api-auth';
import { getSupabaseAdmin } from '@/lib/supabase';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitMode, verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import { workflowSchema } from '@/lib/visit-workflow';
import { visitPanelId } from '@/lib/visit-link';
import { formatVisitStart } from '@/lib/visit-scheduling';
import OperationalVisitBooking from './OperationalVisitBooking';
import OperationalVisitChange from './OperationalVisitChange';
import OperationalVisitReceipt from './OperationalVisitReceipt';

export default async function OperationalCustomerVisits({ ownerId }: { ownerId: string }) {
  const auth = await verifyAuth();
  if (auth.error) redirect('/login?next=/my-visits');
  const email = verifiedOperationalVisitEmail(auth.user);
  const result = email && auth.user.id !== ownerId
    ? await withTimeout(Promise.resolve(getSupabaseAdmin().from('projects')
      .select('id,email,intake_context,visit_scheduled_start,visit_scheduled_end').eq('service', 'visit-request')
      .eq('user_id', auth.user.id).eq('email', email).eq('intake_context->>requestMode', operationalVisitMode)
      .order('created_at', { ascending: false }).limit(100)), TIMEOUT_LIMITS.DATABASE, 'Read linked ordinary visits').catch(() => null)
    : undefined;
  const changeEnabled = process.env.CALMER_OPERATIONAL_VISIT_CHANGE_ENABLED === 'true'
    && process.env.SKIP_EMAILS === 'true' && process.env.TRANSACTIONAL_RESEND_PROVIDER === 'disabled'
    && process.env.STRIPE_INVOICE_PROVIDER === 'disabled';
  const receiptEnabled = process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED === 'true';
  const visits = result?.data?.flatMap(row => {
    const c = row.intake_context;
    const state = workflowSchema.safeParse(c?.workflow);
    if (!state.success || c?.kind !== 'visit_request' || c.requestMode !== operationalVisitMode || row.email !== email
      || typeof c.goals !== 'string') return [];
    return [{ id: row.id, revision: state.data.revision, state: state.data.state, goals: c.goals,
      startsAt: row.visit_scheduled_start, endsAt: row.visit_scheduled_end }];
  }) ?? [];
  return <main id="main-content" className="pf-wrap pf-feature-section">
    <h1>My appointments</h1>
    {result === null || result?.error ? <p role="alert">Appointments could not be loaded.</p>
      : visits.length === 0 ? <p>No visits have been linked to this account.</p>
      : visits.map(visit => <article key={visit.id} id={visitPanelId(visit.id)} className="calmer-request-panel">
        <h2 className="whitespace-pre-wrap break-words">{visit.goals}</h2>
        {visit.startsAt && visit.endsAt && <p>Reserved: {formatVisitStart(visit.startsAt)} to {formatVisitStart(visit.endsAt)} (Eastern).</p>}
        {!visit.startsAt && (visit.state === 'received' || visit.state === 'under_review')
          && <OperationalVisitBooking key={visit.revision} reference={visit.id} />}
        {changeEnabled && visit.state === 'accepted' && visit.startsAt && Date.parse(visit.startsAt) > Date.now()
          && <OperationalVisitChange reference={visit.id} />}
        {receiptEnabled && visit.state === 'completed' && <OperationalVisitReceipt reference={visit.id} />}
      </article>)}
    <Link href="/booking">Request another visit</Link>
  </main>;
}
