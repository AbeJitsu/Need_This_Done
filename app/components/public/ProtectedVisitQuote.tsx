'use client';

import { useEffect, useState } from 'react';
import { z } from 'zod';
import RespondToVisitTime from '@/components/public/RespondToVisitTime';
import { formatVisitStart } from '@/lib/visit-scheduling';

const quote = z.object({ id: z.uuid(), start: z.iso.datetime(),
  travelMinutes: z.number().int().nonnegative(), workMinutes: z.number().int().positive(),
  travelCents: z.number().int().nonnegative(), workCents: z.number().int().nonnegative() }).strict();
const receipt = z.object({
  reference: z.uuid(), state: z.enum(['received', 'under_review', 'accepted']),
  revision: z.number().int().nonnegative(), testMode: z.literal(true), quote: quote.optional(),
  decision: z.discriminatedUnion('status', [z.object({ status: z.literal('booked'), start: z.iso.datetime() }).strict(),
    z.object({ status: z.literal('declined') }).strict()]).optional(),
}).strict();

export default function ProtectedVisitQuote({ decisionsEnabled }: { decisionsEnabled: boolean }) {
  const [result, setResult] = useState<z.infer<typeof receipt> | null>();
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/visit-requests/existing-rehearsal', { cache: 'no-store', signal: controller.signal });
        const value = response.ok ? receipt.safeParse(await response.json()) : null;
        if (!controller.signal.aborted) setResult(value?.success ? value.data : null);
      } catch {
        if (!controller.signal.aborted) setResult(null);
      }
    })();
    return () => controller.abort();
  }, []);

  return <section aria-label="Private visit rehearsal">
    <p>Private test only. No payment will be collected.</p>
    {result === undefined ? <p role="status">Loading your test appointment…</p>
      : !result ? <p role="alert">Your test appointment is unavailable. Refresh to try again.</p>
      : result.decision?.status === 'booked' ? <p role="status">Booked (test): {formatVisitStart(result.decision.start)}.</p>
      : result.decision?.status === 'declined' ? <p role="status">You declined this time. Nothing was booked.</p>
      : result.quote ? <RespondToVisitTime key={result.quote.id} reference={result.reference}
        id={result.quote.id} start={result.quote.start} priceEstimate={result.quote} rehearsalRevision={result.revision} readOnly={!decisionsEnabled} />
      : <p role="status">Abe hasn’t proposed a time yet.</p>}
  </section>;
}
