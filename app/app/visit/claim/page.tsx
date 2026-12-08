import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import VisitClaim from '@/components/public/VisitClaim';
import { operationalVisitAccessSettings } from '@/lib/operational-visit-access';
import { visitRequestTestEnabled } from '@/lib/visit-request-test-mode';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Link your appointment',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function VisitClaimPage() {
  const local = visitRequestTestEnabled() && process.env.TRANSACTIONAL_RESEND_PROVIDER === 'fake'
    && process.env.OFFLINE_ASSEMBLY_PROOF === 'true';
  if (!local && !operationalVisitAccessSettings()) notFound();
  return <main id="main-content"><VisitClaim testMode={local} /></main>;
}
