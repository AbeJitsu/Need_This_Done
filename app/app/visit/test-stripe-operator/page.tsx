import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { verifyAdmin } from '@/lib/api-auth';
import { operationalStripeTestOperatorRegistration, operationalStripeTestOperatorSettings } from '@/lib/operational-stripe-test-operator-settings';
import { localStripeTestPreBookingCardSettings } from '@/lib/operational-pre-booking-stripe-test';
import { localOperationalVisitTestPaymentConsentSettings } from '@/lib/operational-visit-test-payment-consent';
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

  const bookedCheckout = localStripeTestPreBookingCardSettings();
  const canInspect = bookedCheckout?.ownerId === settings.ownerId && bookedCheckout.visitId === settings.visitId
    && bookedCheckout.userId === settings.userId;
  const canStage = canInspect && localOperationalVisitTestPaymentConsentSettings() !== null
    && process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED === 'true';
  const canPrepare = canStage && process.env.CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CREATE_ENABLED === 'true';
  const canConfirm = canPrepare && process.env.CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CONFIRM_ENABLED === 'true';
  return <main id="main-content" className="pf-wrap pf-feature-section">
    <h1>Stripe test payment verification</h1>
    <p>Owner-only local test. These controls can check a closed visit’s amount or confirm a test payment. They cannot collect real money.</p>
    <OperationalStripeTestOperator canRegister={operationalStripeTestOperatorRegistration() !== null}
      canInspect={canInspect}
      canStage={canStage}
      canPrepare={canPrepare}
      canConfirm={canConfirm}
      canReconcile={canConfirm}
      canRecoverLink={canPrepare && process.env.CALMER_OPERATIONAL_TEST_STRIPE_INTENT_LINK_RECOVERY_ENABLED === 'true'} />
  </main>;
}
