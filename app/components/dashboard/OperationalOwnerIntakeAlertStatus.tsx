import 'server-only';

import { reviewOwnerIntakeAlert } from '@/lib/operational-owner-intake-alert-review';

const labels = {
  not_sent: 'No send is recorded for this alert.',
  provider_accepted: 'The email provider accepted this alert. Inbox delivery isn’t confirmed.',
  needs_review: 'Couldn’t verify this alert. Review the existing delivery before sending anything again.',
};

export default async function OperationalOwnerIntakeAlertStatus(props: Parameters<typeof reviewOwnerIntakeAlert>[0]) {
  const status = await reviewOwnerIntakeAlert(props);
  if (status === 'hidden') return null;
  return <section aria-label="New request email alert" className="space-y-2">
    <h2>New request email alert</h2>
    <p role="status">{labels[status]}</p>
  </section>;
}
