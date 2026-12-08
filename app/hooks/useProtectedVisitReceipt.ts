'use client';

import { useEffect, useState } from 'react';
import { z } from 'zod';
import { visitChangeKinds } from '@/lib/visit-change-request';
import { protectedCustomerVisitHistory, protectedVisitHistory } from '@/lib/protected-visit-history';
import { visitRating, visitTipChoice } from '@/lib/visit-feedback';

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
  reference: z.uuid(), state: z.enum(['received', 'under_review', 'declined', 'accepted', 'canceled']),
  revision: z.number().int().nonnegative(), testMode: z.literal(true), quote: quote.optional(), replacementQuote: quote.optional(),
  customerPayment: z.enum(['not_collected', 'nothing_due', 'unavailable', 'needs_review', 'simulated_receipt']).optional(),
  history: protectedVisitHistory.optional(), customerHistory: protectedCustomerVisitHistory.optional(),
  requestChange: z.object({ pending: z.enum(visitChangeKinds).nullable() }).strict().optional(),
  requestSummary: z.object({ goal: z.string(), estimatedMinutes: z.number().int().positive() }).strict().optional(),
  terms: z.object({ approvalRevision: z.number().int().positive(), recorded: z.boolean(), cardReady: z.literal(true).optional(),
    estimateMinutes: minuteCounts, capMinutes: minuteCounts }).strict().optional(),
  meter: z.object({ status: z.enum(['on_my_way', 'arrived', 'with_customer', 'paused', 'visit_ended', 'no_answer']).nullable(),
    eta: z.object({ around: z.iso.datetime(), past: z.boolean() }).strict().optional(),
    runningEstimate: z.object({ travelCents: nonnegative, onSiteCents: nonnegative, totalCents: nonnegative,
      travelAtLimit: z.boolean(), onSiteAtLimit: z.boolean() }).strict().optional(),
    elapsedSeconds: nonnegative, operator: operator.optional(), checkout: checkout.optional(), rating: visitRating.nullable().optional(), tip: visitTipChoice.optional() }).strict().optional(),
  decision: z.discriminatedUnion('status', [z.object({ status: z.literal('booked'), start: z.iso.datetime() }).strict(),
    z.object({ status: z.literal('declined') }).strict()]).optional(),
}).strict();

export type ProtectedVisitMeter = NonNullable<z.infer<typeof receipt>['meter']>;

export const protectedVisitRefreshMs = 10_000;
export const protectedVisitWaitingRefreshMs = 30_000;

function nextReceiptCheck(snapshot: z.infer<typeof receipt>) {
  const { state, meter } = snapshot;
  if (state === 'declined' || state === 'canceled' || meter?.checkout
    || meter?.status === 'visit_ended' || meter?.status === 'no_answer') return null;
  return meter?.status ? protectedVisitRefreshMs : protectedVisitWaitingRefreshMs;
}

export function useProtectedVisitReceipt(watch = false) {
  const [refreshKey, setRefreshKey] = useState(0);
  const [result, setResult] = useState<z.infer<typeof receipt> | null>();
  const [notFound, setNotFound] = useState(false);
  const [delayed, setDelayed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let delayForLastReceipt = protectedVisitWaitingRefreshMs;
    function schedule(delay: number) {
      timer = window.setTimeout(() => {
        if (document.visibilityState === 'hidden') schedule(delay);
        else void read(true);
      }, delay);
    }
    function retry() {
      setDelayed(true);
      schedule(delayForLastReceipt);
    }
    async function read(polling: boolean) {
      try {
        const response = await fetch('/api/visit-requests/existing-rehearsal', { cache: 'no-store', signal: controller.signal });
        const value = response.ok ? receipt.safeParse(await response.json()) : null;
        if (controller.signal.aborted) return;
        if (polling && response.status >= 500) { retry(); return; }
        setNotFound(!polling && response.status === 404);
        setDelayed(false);
        setResult(value?.success ? value.data : null);
        // Check only a visit read through the same signed-in guard. A missing
        // or unauthorized receipt clears the old snapshot and ends polling.
        const next = watch && value?.success ? nextReceiptCheck(value.data) : null;
        if (next !== null) {
          delayForLastReceipt = next;
          schedule(next);
        }
      } catch {
        if (controller.signal.aborted) return;
        if (polling) retry();
        else setResult(null);
      }
    }
    void read(false);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [watch, refreshKey]);

  return { result, notFound, delayed, reloadSaved: () => setRefreshKey(value => value + 1), refresh: () => {
    setNotFound(false); setDelayed(false); setResult(undefined); setRefreshKey(value => value + 1);
  } };
}
