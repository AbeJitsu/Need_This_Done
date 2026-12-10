import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { verifyAuth } from '@/lib/api-auth';
import { operationalTestCardBrowserSettings } from '@/lib/operational-test-card-browser-settings';
import { verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import OperationalTestCardSetup from './OperationalTestCardSetup';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Fictional visit card setup',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function OperationalTestCardSetupPage() {
  const settings = operationalTestCardBrowserSettings();
  if (!settings) notFound();

  const auth = await verifyAuth();
  if (auth.error || auth.user.id !== settings.userId || !verifiedOperationalVisitEmail(auth.user)) notFound();

  return <main id="main-content" className="pf-wrap pf-feature-section">
    <h1>Fictional visit card setup</h1>
    <p>Local rehearsal only. This uses simulated card information. No actual card is needed or charged.</p>
    <OperationalTestCardSetup />
  </main>;
}
