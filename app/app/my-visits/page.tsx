import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { verifyAuth } from '@/lib/api-auth';
import { getSupabaseAdmin } from '@/lib/supabase';
import { visitBillingConsentTestEnabled, visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { formatVisitStart } from '@/lib/visit-scheduling';
import { matchingTestVisitConsent, testVisitBillingOffer } from '@/lib/visit-billing-consent';
import VisitBillingConsent from '@/components/public/VisitBillingConsent';
import { workflowSchema } from '@/lib/visit-workflow';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'My appointments', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function MyVisitsPage() {
  if (!visitRequestTestEnabled()) return <main id="main-content" className="pf-wrap pf-feature-section"><h1>My appointments</h1><p>Customer appointments are not open yet.</p></main>;
  const auth = await verifyAuth();
  if (auth.error) redirect('/login?next=/my-visits');
  // Existing projects remain operator-only at RLS. Narrow server projection;
  // explicitly bound user UUID only, never infer ownership from email.
  const rows = await getSupabaseAdmin().from('projects').select('id,intake_context,visit_scheduled_start,visit_scheduled_end').eq('service', 'visit-request').eq('user_id', auth.user.id).limit(100);
  const visits = (rows.data || []).flatMap(row => {
    const c = row.intake_context;
    const w = workflowSchema.safeParse(c?.workflow);
    if (c?.kind !== 'visit_request' || !w.success) return [];
    const offer = visitBillingConsentTestEnabled() && ['accepted', 'card_ready'].includes(w.data.state)
      ? testVisitBillingOffer(c, row.visit_scheduled_start, row.visit_scheduled_end) : null;
    return [{ id: row.id, goals: String(c.goals), estimate: Number(c.estimatedLaborCents), state: w.data.state,
      scheduledStart: row.visit_scheduled_start,
      consent: offer ? { approvalRevision: offer.approvalRevision, maximumLaborCents: offer.maximumLaborCents,
        recorded: Boolean(matchingTestVisitConsent(c.billingConsentHistory, auth.user.id, offer)) } : null,
    }];
  });
  return <main id="main-content" className="pf-wrap pf-feature-section"><h1>My appointments</h1><p>Local test only. Only visits linked to this account appear here.</p>{rows.error ? <p role="alert">Appointments could not be loaded.</p> : visits.length ? visits.map(v => <article key={v.id}><h2>{v.goals}</h2><p>Status: {v.state.replace(/_/g, ' ')}. Estimated labor: {(v.estimate / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}</p>{v.scheduledStart && <p>Confirmed start (test): {formatVisitStart(v.scheduledStart)}</p>}
    {v.consent && (v.consent.recorded
      ? <p role="status">Test payment consent saved. No card or payment was collected.</p>
      : <VisitBillingConsent key={v.consent.approvalRevision} reference={v.id} approvalRevision={v.consent.approvalRevision} maximumLaborCents={v.consent.maximumLaborCents} />)}
    </article>) : <p>No visits have been linked to this account.</p>}<Link href="/booking">Request another visit</Link></main>;
}
