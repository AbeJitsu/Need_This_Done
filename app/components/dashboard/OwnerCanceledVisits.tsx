import 'server-only';

import Link from 'next/link';
import { readOwnerCanceledVisits } from '@/lib/owner-canceled-visits';
import { formatVisitStart } from '@/lib/visit-scheduling';

export default async function OwnerCanceledVisits({ ownerId }: { ownerId: string }) {
  const result = await readOwnerCanceledVisits(ownerId);
  if (result.outcome === 'disabled') return null;
  return <section id="recent-cancellations" className="pf-wrap my-6" aria-labelledby="recent-cancellations-heading">
    <h2 id="recent-cancellations-heading">Recent cancellations</h2>
    {result.outcome !== 'ready' ? <p role="status">Recent cancellations couldn’t be loaded. The request inbox is still available.</p>
      : result.visits.length === 0 ? <p>No recent cancellations.</p>
      : <>
        <p>These visits no longer hold time on the schedule. Open a visit to review its confirmation email.</p>
        <ul>{result.visits.map(visit => <li key={visit.reference}>
          <Link className="pf-text-link" href={'/admin/operations/visit-requests/' + visit.reference}>
            {visit.name || 'Visit ' + visit.reference.slice(0, 8)}: canceled {formatVisitStart(visit.canceledAt)} (Eastern)
          </Link>
        </li>)}</ul>
      </>}
  </section>;
}
