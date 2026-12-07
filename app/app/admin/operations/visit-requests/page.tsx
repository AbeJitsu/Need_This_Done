import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import VisitRequestPilotInbox from '@/components/dashboard/VisitRequestPilotInbox';
import { requireOperator } from '@/lib/operator-access';
import { visitRequestPilotSettings } from '@/lib/visit-request-pilot';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Private visit requests', robots: { index: false, follow: false } };

export default async function VisitRequestsPage() {
  const settings = visitRequestPilotSettings();
  if (!settings) notFound();
  const operator = await requireOperator();
  if (operator.id !== settings.ownerId) notFound();
  return <VisitRequestPilotInbox />;
}
