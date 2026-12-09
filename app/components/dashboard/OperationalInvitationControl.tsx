import OperationalVisitEmailControl from '@/components/dashboard/OperationalVisitEmailControl';

type AccountLink = 'linked' | 'review' | 'ready' | 'unavailable';

export default function OperationalInvitationControl({ reference, replyEmail, accountLink }: {
  reference: string; replyEmail: string; accountLink?: AccountLink;
}) {
  return <OperationalVisitEmailControl reference={reference} recipient={replyEmail}
    readiness={accountLink} kind={{ type: 'invitation' }} />;
}
