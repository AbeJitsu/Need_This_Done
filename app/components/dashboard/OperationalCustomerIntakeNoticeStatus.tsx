import 'server-only';

import { operationalCustomerIntakeNoticeSettings } from '@/lib/operational-customer-intake-notice-settings';
import { intakeNoticeRecoveryVisible, reviewCustomerFirstNotice } from '@/lib/operational-intake-notice-recovery-visibility';
import OperationalIntakeNoticeRecoveryControl from '@/components/dashboard/OperationalIntakeNoticeRecoveryControl';

const labels = {
  not_started: 'No confirmation email send is recorded.',
  accepted: 'The email provider accepted the confirmation. Inbox delivery isn’t confirmed.',
  needs_review: 'Couldn’t verify the confirmation status. No duplicate email will be sent from here.',
};

export default async function OperationalCustomerIntakeNoticeStatus({ reference, ownerId, email, savedContext, isUnlinked }: {
  reference: string; ownerId: string; email: unknown; savedContext: unknown; isUnlinked: boolean;
}) {
  if (process.env.CALMER_OPERATIONAL_INTAKE_NOTICE_RECOVERY_ENABLED !== 'true'
    || operationalCustomerIntakeNoticeSettings()?.ownerId !== ownerId) return null;
  const status = await reviewCustomerFirstNotice(reference, email, savedContext);
  if (status === 'hidden') return null;
  return <section aria-label="First customer confirmation" className="space-y-2">
    <h2>First customer confirmation</h2>
    <p role="status">{labels[status]}</p>
    {status === 'not_started' && isUnlinked && intakeNoticeRecoveryVisible(savedContext)
      && <OperationalIntakeNoticeRecoveryControl reference={reference} audience="customer" />}
  </section>;
}
