'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { formatVisitPrice } from '@/lib/visit-pricing';
import OperationalTravelCancellationRehearsal from './OperationalTravelCancellationRehearsal';
import { visitCustomerMeterLabels } from '@/lib/visit-meter';

type Props = {
  status: keyof typeof visitCustomerMeterLabels;
  elapsedMinutes: number;
  cancellationRehearsalReference?: string;
  cancellationPreview?: { travelMinutes: number; travelCents: number };
};

export default function OperationalVisitClockStatus({ status, elapsedMinutes, cancellationPreview, cancellationRehearsalReference }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const label = visitCustomerMeterLabels[status];
  const ended = status === 'visit_ended' || status === 'no_answer';
  return <div className="space-y-2">
    <p role="status">Status: {label}{label.endsWith('.') ? '' : '.'} Recorded time: {elapsedMinutes} {elapsedMinutes === 1 ? 'minute' : 'minutes'}.</p>
    {status === 'on_my_way' && cancellationPreview && <details>
      <summary>Preview travel if you cancel</summary>
      <p>{cancellationPreview.travelMinutes} completed {cancellationPreview.travelMinutes === 1 ? 'minute' : 'minutes'} within your quote’s travel limit · {formatVisitPrice(cancellationPreview.travelCents)}.</p>
      <p>This is an estimate for travel so far. Nothing is canceled or charged here.</p>
    </details>}
    {status === 'on_my_way' && cancellationRehearsalReference && <OperationalTravelCancellationRehearsal
      key={cancellationRehearsalReference} reference={cancellationRehearsalReference} />}
    {!ended && <button type="button" className="pf-button" disabled={pending}
      onClick={() => startTransition(() => router.refresh())}>
      {pending ? 'Checking visit status…' : 'Check visit status'}
    </button>}
  </div>;
}
