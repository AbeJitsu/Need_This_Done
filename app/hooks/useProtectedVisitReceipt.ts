'use client';

import { useEffect, useState } from 'react';
import { z } from 'zod';
import { visitRating } from '@/lib/visit-feedback';

const quote = z.object({ id: z.uuid(), start: z.iso.datetime(),
  travelMinutes: z.number().int().nonnegative(), workMinutes: z.number().int().positive(),
  travelCents: z.number().int().nonnegative(), workCents: z.number().int().nonnegative() }).strict();
const minuteCounts = z.object({ travel: z.number().int().nonnegative(), work: z.number().int().positive() }).strict();
const nonnegative = z.number().int().nonnegative();
const checkout = z.object({ outcome: z.literal('no_answer').optional(), travelMinutes: nonnegative,
  onSiteMinutes: nonnegative, travelCents: nonnegative, onSiteCents: nonnegative, totalCents: nonnegative }).strict();
const operator = z.object({ stage: z.enum(['ready', 'travel', 'waiting', 'with_customer', 'checked_out', 'no_answer']),
  paused: z.boolean(), contactByMs: nonnegative.nullable(), endedAtMs: nonnegative.nullable(), contactExpired: z.boolean(),
  travelSeconds: nonnegative, onSiteSeconds: nonnegative, elapsedSeconds: nonnegative, sampledAtMs: nonnegative }).strict();
const receipt = z.object({
  reference: z.uuid(), state: z.enum(['received', 'under_review', 'accepted']),
  revision: z.number().int().nonnegative(), testMode: z.literal(true), quote: quote.optional(),
  requestSummary: z.object({ goal: z.string(), estimatedMinutes: z.number().int().positive() }).strict().optional(),
  terms: z.object({ approvalRevision: z.number().int().positive(), recorded: z.boolean(),
    estimateMinutes: minuteCounts, capMinutes: minuteCounts }).strict().optional(),
  meter: z.object({ status: z.enum(['on_my_way', 'arrived', 'with_customer', 'paused', 'visit_ended', 'no_answer']).nullable(),
    elapsedSeconds: nonnegative, operator: operator.optional(), checkout: checkout.optional(), rating: visitRating.nullable().optional() }).strict().optional(),
  decision: z.discriminatedUnion('status', [z.object({ status: z.literal('booked'), start: z.iso.datetime() }).strict(),
    z.object({ status: z.literal('declined') }).strict()]).optional(),
}).strict();

export type ProtectedVisitMeter = NonNullable<z.infer<typeof receipt>['meter']>;

export function useProtectedVisitReceipt() {
  const [refreshKey, setRefreshKey] = useState(0);
  const [result, setResult] = useState<z.infer<typeof receipt> | null>();
  const [notFound, setNotFound] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/visit-requests/existing-rehearsal', { cache: 'no-store', signal: controller.signal });
        const value = response.ok ? receipt.safeParse(await response.json()) : null;
        if (!controller.signal.aborted) {
          setNotFound(response.status === 404);
          setResult(value?.success ? value.data : null);
        }
      } catch {
        if (!controller.signal.aborted) setResult(null);
      }
    })();
    return () => controller.abort();
  }, [refreshKey]);

  return { result, notFound, refresh: () => { setNotFound(false); setResult(undefined); setRefreshKey(value => value + 1); } };
}
