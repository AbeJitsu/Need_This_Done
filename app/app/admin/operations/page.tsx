import ProtectedVisitQuoteWorkspace from '@/components/dashboard/ProtectedVisitQuoteWorkspace';
import { existingVisitRehearsalConfigIssues } from '@/lib/existing-visit-rehearsal-profile.mjs';
import DashboardWorkspace from '@/components/dashboard/DashboardWorkspace';
import VisitTestWorkspace from '@/components/dashboard/VisitTestWorkspace';
import { visitRequestOnlyRehearsalEnabled, visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { requireOperator } from '@/lib/operator-access';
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
    return <ProtectedVisitQuoteWorkspace decisionsEnabled={process.env.CALMER_EXISTING_REHEARSAL_WRITE_ENABLED === 'true'} />;
  }
  if (process.env.ENV_TARGET === 'staging') {
    const fixture = requestOnlyStagingFixture(process.env);
    if (!fixture) notFound();
    const operator = await requireOperator();
    if (operator.id !== fixture.ownerId) notFound();
    return <VisitStagingRehearsal />;
  }
  await requireOperator();
  return visitRequestTestEnabled() ? <VisitTestWorkspace requestOnlyQueue={visitRequestOnlyRehearsalEnabled()} /> : <DashboardWorkspace />;
}
