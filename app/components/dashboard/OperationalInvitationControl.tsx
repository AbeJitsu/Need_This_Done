import OperationalInvitationRecovery from '@/components/dashboard/OperationalInvitationRecovery';
import OperationalVisitEmailControl from '@/components/dashboard/OperationalVisitEmailControl';

type AccountLink = 'linked' | 'review' | 'ready' | 'unavailable';

export default function OperationalInvitationControl({ reference, replyEmail, accountLink }: {
  reference: string; replyEmail: string; accountLink?: AccountLink;
}) {
  if (accountLink === 'review') return <OperationalInvitationRecovery reference={reference} recipient={replyEmail} />;
  return <OperationalVisitEmailControl reference={reference} recipient={replyEmail}
    readiness={accountLink} kind={{ type: 'invitation' }} />;
}
