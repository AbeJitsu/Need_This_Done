import { operationalInvitationDeliverySettings } from '@/lib/operational-invitation-settings';
import { operationalVisitReviewSettings } from '@/lib/operational-visit-reviews';
import { operationalVisitBookingSettings } from '@/lib/operational-visit-booking';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import OwnerCanceledVisits from '@/components/dashboard/OwnerCanceledVisits';
import VisitRequestPilotInbox from '@/components/dashboard/VisitRequestPilotInbox';
import { requireOperator } from '@/lib/operator-access';
import { operationalOwnerInboxSettings } from '@/lib/owner-visit-request-queue';
import { visitRequestPilotSettings } from '@/lib/visit-request-pilot';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Private visit requests', robots: { index: false, follow: false } };

export default async function VisitRequestsPage({ searchParams }: {
  searchParams: Promise<{ queue?: string | string[] }>;
}) {
  const settings = visitRequestPilotSettings();
  if (!settings) notFound();
  const operator = await requireOperator();
  if (operator.id !== settings.ownerId) notFound();
  const { queue } = await searchParams;
  const operational = Boolean(operationalOwnerInboxSettings());
  if (queue !== undefined && (queue !== 'operational' || !operational)) notFound();
  const lane = queue === 'operational' ? 'operational' : 'pilot';
  return <>
    <nav className="pf-wrap" aria-label="Visit operations">
      <Link className="pf-text-link" href="/admin/operations/schedule">View visit schedule and capacity</Link>
      {operationalVisitReviewSettings()?.ownerId === operator.id &&
        <Link className="pf-text-link" href="/admin/operations/reviews">Review comments with sharing permission</Link>}
      {operational && <div className="flex flex-wrap gap-3">
        <Link className="pf-text-link" href="/admin/operations/visit-requests" aria-current={lane === 'pilot' ? 'page' : undefined}>Pilot requests</Link>
        <Link className="pf-text-link" href="/admin/operations/visit-requests?queue=operational" aria-current={lane === 'operational' ? 'page' : undefined}>Online requests</Link>
      </div>}
    </nav>
    <VisitRequestPilotInbox key={lane} lane={lane} proposalsEnabled={lane === 'operational' && Boolean(operationalVisitBookingSettings())}
      invitationsEnabled={lane === 'operational' && operationalInvitationDeliverySettings()?.ownerId === operator.id} />
    {lane === 'operational' && <OwnerCanceledVisits ownerId={operator.id} />}
  </>;
}
