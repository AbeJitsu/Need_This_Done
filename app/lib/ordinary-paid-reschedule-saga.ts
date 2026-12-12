import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import type { z } from 'zod';
import type { operationalChangeRow } from '@/lib/operational-visit-change';
import {
  ordinaryPaidRescheduleAcceptance, planOrdinaryPaidRescheduleAcceptance, planOrdinaryPaidRescheduleNewHoldDispatch,
  planOrdinaryPaidRescheduleNewHoldReadback, planOrdinaryPaidRescheduleOldRelease, planOrdinaryPaidRescheduleOldReleaseDispatch,
  readOrdinaryPaidRescheduleHoldSwap,
} from '@/lib/ordinary-paid-reschedule';
import {
  cancelExactOrdinaryStripeLiveBookingHold, ordinaryLiveBookingHoldReleaseEnabled, readOrdinaryLiveBookingHoldIssuer,
  readOrdinaryStripeLiveBookingHold, recoverOrdinaryStripeLiveBookingHold, startOrdinaryStripeLiveBookingHold,
} from '@/lib/ordinary-stripe-live-booking-hold';

export function ordinaryPaidRescheduleSwapEnabled(origin: string) {
  return process.env.CALMER_ORDINARY_PAID_RESCHEDULE_HOLD_SWAP_ENABLED === 'true'
    && ordinaryLiveBookingHoldReleaseEnabled(origin);
}

type Row = z.infer<typeof operationalChangeRow>;
type Ports = {
  readCurrent(): Promise<Row | null>;
  /** Full/owned current row, scheduled dates, pending request and context CAS.
   * This port writes only intake_context and the row update stamp. */
  compareAndSave(expected: Row, next: Record<string, unknown>): Promise<boolean>;
};
type Principal = { customerId: string; ownerId: string; origin: string };

const unavailable = { outcome: 'swap_unavailable' } as const;
const changed = { outcome: 'swap_record_changed' } as const;
const review = { outcome: 'hold_needs_review' } as const;
const bank = { outcome: 'hold_bank_verification_required' } as const;

/** Scope and exact acceptance must come from the signed-in customer and
 * existing replacement rather than any provider IDs supplied by browser.
 * Steps never move the appointment. On ready_to_reserve, caller may prepare a
 * fresh slot/route check and perform the canonical complete-row CAS. Its raw
 * providerHold and row are server-only and must not be included in a response.
 */
export async function advanceOrdinaryPaidRescheduleSwap(expected: Row, principal: Principal, input: unknown,
  step: 'continue' | 'check' | 'verify_with_bank', ports: Ports) {
  const acceptance = ordinaryPaidRescheduleAcceptance.safeParse(input);
  const enabled = () => ordinaryPaidRescheduleSwapEnabled(principal.origin);
  if (!enabled() || !acceptance.success || expected.user_id !== principal.customerId) return unavailable;
  const requested = acceptance.data;
  const inspect = (row: Row) => readOrdinaryPaidRescheduleHoldSwap(row, principal, requested, Date.now());
  const findSame = async (before: Row) => {
    const row = await ports.readCurrent();
    return enabled() && row && isDeepStrictEqual(row, before) ? row : null;
  };
  const save = async (before: Row, next: Record<string, unknown>) => {
    if (!await findSame(before) || !await ports.compareAndSave(before, next)) return null;
    const row = await ports.readCurrent();
    return enabled() && row && inspect(row)
      && isDeepStrictEqual({ ...row, updated_at: before.updated_at }, { ...before, intake_context: next }) ? row : null;
  };
  try {
    let row = await findSame(expected);
    if (!row) return changed;
    let state = inspect(row);
    if (!state) {
      if (step !== 'continue') return unavailable;
      const started = planOrdinaryPaidRescheduleAcceptance(row, principal, requested, Date.now());
      if (started?.state !== 'new') return unavailable;
      row = await save(row, started.next);
      state = row && inspect(row);
      if (!row || !state) return changed;
    }
    if (step === 'verify_with_bank') {
      if (!state.oldReleased || !state.new?.savedAttempt.intentId || state.new.savedAttempt.captureBeforeMs !== null) return unavailable;
      const handoff = await readOrdinaryLiveBookingHoldIssuer({ ...state.new, origin: principal.origin, ownerId: principal.ownerId }, state.revision);
      return handoff && await findSame(row) ? handoff : review;
    }
    if (!state.oldReleased) {
      const providerOld = { ...state.old, origin: principal.origin, ownerId: principal.ownerId };
      let proof = await readOrdinaryStripeLiveBookingHold(providerOld);
      let release = planOrdinaryPaidRescheduleOldRelease(row, principal, requested, proof, Date.now());
      if (!await findSame(row)) return changed;
      if (!release && step === 'continue' && !state.oldReleaseDispatched) {
        const before = row;
        proof = await cancelExactOrdinaryStripeLiveBookingHold(providerOld, async () => {
          const claim = planOrdinaryPaidRescheduleOldReleaseDispatch(before, principal, requested, proof, Date.now());
          const saved = claim && await save(before, claim);
          if (!saved) return false;
          row = saved;
          return true;
        });
        release = row && planOrdinaryPaidRescheduleOldRelease(row, principal, requested, proof, Date.now());
      }
      if (!row || !await findSame(row)) return changed;
      if (!release) return review;
      row = await save(row, release);
      state = row && inspect(row);
      if (!row || !state?.oldReleased) return changed;
    }
    let observed;
    if (!state.new) {
      if (step !== 'continue') return review;
      const before = row;
      const dispatch = planOrdinaryPaidRescheduleNewHoldDispatch(row, principal, requested, Date.now());
      if (!dispatch) return review;
      const expectedDispatch = { bindingDigest: dispatch.attempt.bindingDigest, generation: dispatch.attempt.generation };
      observed = await startOrdinaryStripeLiveBookingHold({
        ownerId: principal.ownerId, origin: principal.origin, currentBooking: dispatch.booking,
        savedConsent: dispatch.consent, savedAttempt: dispatch.attempt,
      }, async requestedDispatch => {
        if (!isDeepStrictEqual(requestedDispatch, expectedDispatch)) return null;
        const won = await save(before, dispatch.next);
        if (!won) return null;
        row = won;
        return expectedDispatch;
      });
    } else if (state.new.savedAttempt.intentId === null) {
      observed = await recoverOrdinaryStripeLiveBookingHold({ ...state.new, origin: principal.origin, ownerId: principal.ownerId });
    } else {
      observed = await readOrdinaryStripeLiveBookingHold({ ...state.new, origin: principal.origin, ownerId: principal.ownerId });
    }
    if (!row || !await findSame(row)) return changed;
    if (!observed) return review;
    // Provider response is sufficient only to link the exact identity. Require
    // an independent new read after linkage before anyone can move the slot.
    const link = planOrdinaryPaidRescheduleNewHoldReadback(row, principal, requested, observed, Date.now());
    if (!link) return review;
    if (!isDeepStrictEqual(link.next, row.intake_context)) {
      row = await save(row, link.next);
      if (!row) return changed;
    }
    state = inspect(row);
    if (!state?.new?.savedAttempt.intentId) return changed;
    if (link.state === 'bank_verification_required') return bank;
    const fresh = await readOrdinaryStripeLiveBookingHold({ ...state.new, ownerId: principal.ownerId, origin: principal.origin });
    const complete = fresh && planOrdinaryPaidRescheduleNewHoldReadback(row, principal, requested, fresh, Date.now());
    if (!await findSame(row)) return changed;
    return complete?.state === 'held' && isDeepStrictEqual(complete.next, row.intake_context)
      ? { outcome: 'ready_to_reserve', row, providerHold: fresh } as const : review;
  } catch {
    return review;
  }
}
