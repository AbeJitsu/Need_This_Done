'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { visitCustomerMeterLabels } from '@/lib/visit-meter';

type Props = {
  status: keyof typeof visitCustomerMeterLabels;
  elapsedMinutes: number;
};

export default function OperationalVisitClockStatus({ status, elapsedMinutes }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const label = visitCustomerMeterLabels[status];
  const ended = status === 'visit_ended' || status === 'no_answer';
  return <div className="space-y-2">
    <p role="status">Status: {label}{label.endsWith('.') ? '' : '.'} Recorded time: {elapsedMinutes} {elapsedMinutes === 1 ? 'minute' : 'minutes'}.</p>
    {!ended && <button type="button" className="pf-button" disabled={pending}
      onClick={() => startTransition(() => router.refresh())}>
      {pending ? 'Checking visit status…' : 'Check visit status'}
    </button>}
  </div>;
}
