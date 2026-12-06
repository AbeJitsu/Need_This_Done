'use client';

import { useEffect, useState } from 'react';
import { z } from 'zod';

const quote = z.object({ id: z.uuid(), start: z.iso.datetime(),
  travelMinutes: z.number().int().nonnegative(), workMinutes: z.number().int().positive(),
  travelCents: z.number().int().nonnegative(), workCents: z.number().int().nonnegative() }).strict();
const minuteCounts = z.object({ travel: z.number().int().nonnegative(), work: z.number().int().positive() }).strict();
const receipt = z.object({
  reference: z.uuid(), state: z.enum(['received', 'under_review', 'accepted']),
  revision: z.number().int().nonnegative(), testMode: z.literal(true), quote: quote.optional(),
  terms: z.object({ approvalRevision: z.number().int().positive(), recorded: z.boolean(),
    estimateMinutes: minuteCounts, capMinutes: minuteCounts }).strict().optional(),
  decision: z.discriminatedUnion('status', [z.object({ status: z.literal('booked'), start: z.iso.datetime() }).strict(),
    z.object({ status: z.literal('declined') }).strict()]).optional(),
}).strict();

export function useProtectedVisitReceipt() {
  const [refreshKey, setRefreshKey] = useState(0);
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
  }, [refreshKey]);

  return { result, refresh: () => { setResult(undefined); setRefreshKey(value => value + 1); } };
}
