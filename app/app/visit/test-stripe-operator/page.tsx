import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { verifyAdmin } from '@/lib/api-auth';
import { operationalStripeTestOperatorRegistration, operationalStripeTestOperatorSettings } from '@/lib/operational-stripe-test-operator-settings';
import OperationalStripeTestOperator from './OperationalStripeTestOperator';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Stripe test payment verification',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function OperationalStripeTestOperatorPage() {
  const settings = operationalStripeTestOperatorSettings();
  if (!settings) notFound();
  const auth = await verifyAdmin();
  if (auth.error || auth.user.id !== settings.ownerId) notFound();

  return <main id="main-content" className="pf-wrap pf-feature-section">
    <h1>Stripe test payment verification</h1>
    <p>Owner-only local test. These controls can check an existing test payment, not create or collect one.</p>
    <OperationalStripeTestOperator canRegister={operationalStripeTestOperatorRegistration() !== null} />
  </main>;
}
