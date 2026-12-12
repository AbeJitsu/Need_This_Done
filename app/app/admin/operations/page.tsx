import ProtectedVisitQuoteWorkspace from '@/components/dashboard/ProtectedVisitQuoteWorkspace';
import { existingVisitRehearsalConfigIssues } from '@/lib/existing-visit-rehearsal-profile.mjs';
import Link from 'next/link';
import { headers } from 'next/headers';
import { hostedOperationalOwnerClockSettings } from '@/lib/operational-hosted-visit-clock';
import { visitRequestPilotSettings } from '@/lib/visit-request-pilot';
import DashboardWorkspace from '@/components/dashboard/DashboardWorkspace';
import VisitTestWorkspace from '@/components/dashboard/VisitTestWorkspace';
import { visitRequestOnlyRehearsalEnabled, visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { generalInquirySettings } from '@/lib/general-inquiries';
import { ownerExpensePreviewOwner } from '@/lib/owner-expense-preview';
import { requireOperator } from '@/lib/operator-access';
import OperationalRequestStatusRehearsal from '@/components/dashboard/OperationalRequestStatusRehearsal';
import VisitStagingRehearsal from '@/components/dashboard/VisitStagingRehearsal';
import { requestOnlyStagingFixture } from '@/lib/request-only-staging-profile.mjs';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Operations | NeedThisDone',
  description: 'Private NeedThisDone operator controls and workflow health.',
  robots: { index: false, follow: false },
};

export default async function OperationsPage() {
  if (process.env.CALMER_EXISTING_REHEARSAL_READ_ENABLED === 'true'
    && existingVisitRehearsalConfigIssues(process.env).length === 0) {
    const operator = await requireOperator();
    if (operator.id !== process.env.CALMER_EXISTING_REHEARSAL_OWNER_ID) notFound();
    return <ProtectedVisitQuoteWorkspace decisionsEnabled={process.env.CALMER_EXISTING_REHEARSAL_WRITE_ENABLED === 'true'}
            workExtensionEnabled={process.env.CALMER_EXISTING_REHEARSAL_WORK_EXTENSION_ENABLED === 'true'} />;
  }
  if (process.env.ENV_TARGET === 'staging') {
    const fixture = requestOnlyStagingFixture(process.env);
    if (!fixture) notFound();
    const operator = await requireOperator();
    if (operator.id !== fixture.ownerId) notFound();
    return <VisitStagingRehearsal />;
  }
  const operator = await requireOperator();
  const previewClock = hostedOperationalOwnerClockSettings();
  if (previewClock && operator.id === previewClock.ownerId
    && (await headers()).get('host') === new URL(previewClock.origin).host) {
    return <section aria-labelledby="preview-test-visit" className="pf-wrap pf-feature-section">
      <h1 id="preview-test-visit">Private test visit</h1>
      <p>Record time and close the test visit without charging a card or sending email.</p>
      <Link className="pf-text-link" href={'/admin/operations/clock/' + previewClock.visitId} prefetch={false}>
        Open test visit timer
      </Link>
    </section>;
  }
  const expenses = ownerExpensePreviewOwner() === operator.id
    ? <nav className="pf-wrap" aria-label="Expense operations">
      <Link className="pf-text-link" href="/admin/operations/expenses">Open expense receipts preview</Link>
    </nav> : null;
  const inquiries = generalInquirySettings();
  const pilot = visitRequestPilotSettings();
  if (pilot?.ownerId === operator.id) return <>
    <nav className="pf-wrap" aria-label="Visit operations">
      <Link className="pf-text-link" href="/admin/operations/visit-requests">Open private visit requests</Link>
      {inquiries?.ownerId === operator.id && <Link className="pf-text-link" href="/admin/operations/inquiries" prefetch={false}>Open private general inquiries</Link>}
    </nav>
    {expenses}
    <DashboardWorkspace />
  </>;
  if (!visitRequestTestEnabled()) return <>{expenses}<DashboardWorkspace /></>;
  const showStatusSimulation = process.env.CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED === 'true'
    && process.env.CALMER_REQUEST_PILOT_OWNER_ID === operator.id
    && process.env.SKIP_EMAILS === 'true' && process.env.STRIPE_INVOICE_PROVIDER === 'disabled'
    && process.env.TRANSACTIONAL_RESEND_PROVIDER === 'fake' && process.env.OFFLINE_ASSEMBLY_PROOF === 'true';
  return <>
    {expenses}
    <VisitTestWorkspace requestOnlyQueue={visitRequestOnlyRehearsalEnabled()} />
    {showStatusSimulation && <div className="pf-wrap"><OperationalRequestStatusRehearsal /></div>}
  </>;
}
