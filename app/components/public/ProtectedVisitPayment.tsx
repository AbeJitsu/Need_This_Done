import type { PaymentStatus } from '@/lib/existing-visit-rehearsal-payment-read';

const testPaymentDetails: Record<PaymentStatus, string> = {
  not_collected: 'No payment was collected.',
  nothing_due: 'Verified test total: $0.00. Nothing was due.',
  unavailable: 'The saved payment status could not be verified.',
  needs_review: 'The simulated payment record needs review.',
  simulated_receipt: 'Verified simulated receipt. No real payment was collected.',
};

export default function ProtectedVisitPayment({ status }: { status: PaymentStatus }) {
  return <p><strong>Payment record (test):</strong> {testPaymentDetails[status]}</p>;
}
