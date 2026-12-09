import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { z } from 'zod';
import { requireOperator } from '@/lib/operator-access';
import { getSupabaseAdmin } from '@/lib/supabase';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { operationalVisitBookingSettings, readOperationalBookingContext, readOperationalProposal } from '@/lib/operational-visit-booking';
import { formatVisitStart } from '@/lib/visit-scheduling';
import OperationalVisitProposal from '@/components/dashboard/OperationalVisitProposal';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Private visit proposal', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function OperationalVisitProposalPage({ params }: { params: Promise<{ reference: string }> }) {
  const settings = operationalVisitBookingSettings();
  if (!settings) notFound();
  const owner = await requireOperator();
  if (owner.id !== settings.ownerId) notFound();
  const ref = z.uuid().safeParse((await params).reference);
  if (!ref.success) notFound();
  const row = await withTimeout(Promise.resolve(getSupabaseAdmin().from('projects')
    .select('id,user_id,intake_context,visit_scheduled_start,visit_scheduled_end,visit_change_request')
    .eq('id', ref.data).eq('service', 'visit-request').eq('status', 'submitted')
    .eq('intake_context->>requestMode', operationalVisitMode).maybeSingle()),
  TIMEOUT_LIMITS.DATABASE, 'Read private visit proposal').catch(() => null);
  if (!row || row.error) return <main id="main-content" className="pf-wrap pf-feature-section"><h1>Visit proposal</h1><p role="alert">Could not load this request.</p></main>;
  if (!row.data || row.data.id !== ref.data) notFound();
  const data = row.data;
  const context = readOperationalBookingContext(data.intake_context);
  const proposal = context ? readOperationalProposal(context, Date.now()) : null;
  const linked = z.uuid().safeParse(data.user_id).success && data.user_id !== settings.ownerId;
  return <main id="main-content" className="pf-wrap pf-feature-section">
    <Link className="pf-text-link" href="/admin/operations/visit-requests?queue=operational">Back to online requests</Link>
    <h1>Visit proposal</h1>
    {context && <p className="whitespace-pre-wrap break-words">{context.goals}</p>}
    {proposal && <p>Current proposal: {formatVisitStart(proposal.offer.startsAt)}. Not reserved.</p>}
    {context && linked && data.visit_scheduled_start === null && data.visit_scheduled_end === null && data.visit_change_request === null
      ? <OperationalVisitProposal reference={ref.data} revision={context.workflow.revision} estimatedWork={context.estimatedMinutes}
        preferredDate={typeof context.preferredDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(context.preferredDate) ? context.preferredDate : undefined} />
      : <p>{!linked ? 'The customer must link this visit to a verified account before you can propose a time.' : 'This request is not open for a new proposal.'}</p>}
  </main>;
}
