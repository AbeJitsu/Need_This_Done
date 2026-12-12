import 'server-only';

import { receiptRow } from '@/lib/operational-visit-receipt';
import { ordinaryLiveHoldPaidWitnessKey, readOrdinaryLiveHoldPaidTipBase } from '@/lib/ordinary-stripe-live-booking-hold';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { readOrdinaryPaidCheckoutScope, readSavedOrdinaryPaidCheckout } from '@/lib/ordinary-paid-checkout-evidence';
import { previewVisitTip, visitTipPercent } from '@/lib/visit-feedback';

const percentage = visitTipPercent.refine(percent => percent > 0);
const cents = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const amount = z.object({ percent: percentage, tipCents: cents, paymentRevision: revision }).strict();
const savedChoice = z.object({ percent: percentage, cents, selectedAt: z.iso.datetime() }).strict();

export const ordinaryPaidTipAuthorizationInput = amount.extend({ authorizeExactTip: z.literal(true) }).strict();
export const ordinaryPaidTipAuthorizationKey = 'operationalOrdinaryPaidTipAuthorization';
export const ordinaryPaidTipPreparationDispatchKey = 'operationalOrdinaryPaidTipPreparationDispatch';

const authorizationRecord = amount.extend({
  kind: z.literal('ordinary_live_paid_tip_authorization_v1'), mode: z.literal('live'),
  basisDigest: digest, authorizedAt: z.iso.datetime(),
}).strict();

const preparationDispatchRecord = authorizationRecord.extend({
  kind: z.literal('ordinary_live_paid_tip_preparation_v1'),
  operationKey: z.string().regex(/^calmer:live:visit-tip:v1:[a-f0-9]{64}:prepare$/), dispatchedAt: z.iso.datetime(),
}).strict();

const owns = (row: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(row, key);
const sha = (parts: (string | number)[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

/** A hold marker commits the row to that lane. Invalid/mixed evidence never falls through. */
export function readOrdinaryTipPaidBase(row: unknown, ownerId: string, now: number, origin?: string) {
  if (typeof row === 'object' && row !== null && 'intake_context' in row
    && typeof row.intake_context === 'object' && row.intake_context !== null
    && owns(row.intake_context as Record<string, unknown>, ordinaryLiveHoldPaidWitnessKey)) {
    const parsed = receiptRow.safeParse(row);
    if (!origin || !parsed.success) return null;
    const hold = readOrdinaryLiveHoldPaidTipBase(parsed.data, ownerId, origin, now);
    if (!hold) return null;
    return { lane: 'hold' as const, ...hold, row: parsed.data, paymentRevision: hold.revision,
      verifiedAt: new Date(hold.witness.verifiedAtMs).toISOString() };
  }
  const scope = readOrdinaryPaidCheckoutScope(row, ownerId, now);
  const paid = scope && readSavedOrdinaryPaidCheckout(scope, now);
  return scope && paid ? { lane: 'ordinary' as const, ...scope, ...paid,
    paymentRevision: scope.consent.revision, verifiedAt: paid.witness.verifiedAt } : null;
}

function readTipBasis(row: unknown, ownerId: string, now: number, origin?: string) {
  if (!Number.isSafeInteger(now) || now <= 0 || now > 8.64e15) return null;
  const scope = readOrdinaryTipPaidBase(row, ownerId, now, origin);
  if (!scope || scope.card.mode !== 'live') return null;
  const { basis, card, witness, paymentRevision } = scope;
  const context = scope.row.intake_context;
  const choice = savedChoice.safeParse(context.operationalVisitTip);
  if (!choice.success || !cents.safeParse(basis.onSiteCents).success || !revision.safeParse(paymentRevision).success
    || choice.data.cents !== previewVisitTip(basis.onSiteCents, choice.data.percent)
    || Date.parse(choice.data.selectedAt) < Date.parse(scope.verifiedAt) || Date.parse(choice.data.selectedAt) > now) return null;
  const { percent, cents: tipCents, selectedAt } = choice.data;
  const bound = { percent, tipCents, paymentRevision };
  return { context, bound, selectedAt, basisDigest: sha([
    'ordinary_live_tip_basis_v1', scope.row.id, scope.row.user_id, basis.bookingId, basis.agreementId,
    card.stripeAccountId, card.stripeCustomerId, card.paymentMethodId, witness.intentId, witness.chargeId,
    ...(scope.lane === 'hold'
      ? ['hold', scope.witness.bindingDigest, scope.witness.generation, scope.witness.dispatchedAtMs]
      : [scope.witness.stageDigest, scope.witness.authorizedAt]), witness.currency, witness.totalCents,
    scope.verifiedAt, paymentRevision, basis.rateVersion, basis.onSiteCents, percent, tipCents, selectedAt,
  ]) };
}
type Basis = NonNullable<ReturnType<typeof readTipBasis>>;

function readAuthorization(basis: Basis, now: number) {
  if (!owns(basis.context, ordinaryPaidTipAuthorizationKey)) return null;
  const parsed = authorizationRecord.safeParse(basis.context[ordinaryPaidTipAuthorizationKey]);
  if (!parsed.success) return undefined;
  const { basisDigest, kind: _kind, mode: _mode, authorizedAt, ...bound } = parsed.data;
  return basisDigest === basis.basisDigest && isDeepStrictEqual(bound, basis.bound)
    && Date.parse(authorizedAt) >= Date.parse(basis.selectedAt) && Date.parse(authorizedAt) <= now ? parsed.data : undefined;
}
type Authorization = NonNullable<ReturnType<typeof readAuthorization>>;

function operationKey(record: Authorization) {
  return 'calmer:live:visit-tip:v1:' + sha([record.basisDigest, record.authorizedAt]) + ':prepare';
}

function readDispatch(basis: Basis, record: Authorization, now: number) {
  if (!owns(basis.context, ordinaryPaidTipPreparationDispatchKey)) return null;
  const parsed = preparationDispatchRecord.safeParse(basis.context[ordinaryPaidTipPreparationDispatchKey]);
  if (!parsed.success) return undefined;
  const { kind: _dispatchKind, dispatchedAt, operationKey: key, ...binding } = parsed.data;
  const { kind: _authorizationKind, ...authorization } = record;
  return key === operationKey(record) && isDeepStrictEqual(binding, authorization)
    && Date.parse(dispatchedAt) >= Date.parse(record.authorizedAt) && Date.parse(dispatchedAt) <= now ? parsed.data : undefined;
}

/** Customer-safe projection. A recorded authorization or preparation claim never implies payment. */
export function readOrdinaryPaidTipAuthorization(row: unknown, ownerId: string, now: number, origin?: string) {
  const basis = readTipBasis(row, ownerId, now, origin);
  if (!basis) return null;
  const record = readAuthorization(basis, now);
  if (record === undefined || (!record && owns(basis.context, ordinaryPaidTipPreparationDispatchKey))) return null;
  const dispatch = record ? readDispatch(basis, record, now) : null;
  if (dispatch === undefined) return null;
  return { ...basis.bound, state: dispatch ? 'preparation_claimed' : record ? 'authorized' : 'not_authorized' };
}

/** Server-only plan. Caller authenticates the exact receipt owner and must CAS the unchanged row.
 * No tip execution, provider access, preparation, or charge is permitted by this function. */
export function planOrdinaryPaidTipAuthorization(row: unknown, ownerId: string, now: number, input: unknown, origin?: string) {
  const request = ordinaryPaidTipAuthorizationInput.safeParse(input);
  const basis = readTipBasis(row, ownerId, now, origin);
  if (!request.success || !basis) return null;
  const { authorizeExactTip: _explicit, ...bound } = request.data;
  if (!isDeepStrictEqual(bound, basis.bound)) return null;
  const record = readAuthorization(basis, now);
  const view = readOrdinaryPaidTipAuthorization(row, ownerId, now, origin);
  if (!view) return null;
  if (record) return { state: 'unchanged', view } as const;
  const next = authorizationRecord.parse({ ...basis.bound, basisDigest: basis.basisDigest,
    kind: 'ordinary_live_paid_tip_authorization_v1', mode: 'live', authorizedAt: new Date(now).toISOString() });
  return { state: 'new', next: { ...basis.context, [ordinaryPaidTipAuthorizationKey]: next },
    view: { ...basis.bound, state: 'authorized' } } as const;
}

/** Plan one durable claim for a separate *unconfirmed* tip intent. To use it,
 * a later default-off adapter must independently recheck the unrefunded paid
 * base and saved card, then CAS this plan before contacting any provider.
 * An existing claim can only be reconciled, NEVER grants another dispatch. */
export function planOrdinaryPaidTipPreparation(row: unknown, ownerId: string, now: number, origin?: string) {
  const basis = readTipBasis(row, ownerId, now, origin);
  if (!basis) return null;
  const record = readAuthorization(basis, now);
  if (!record) return null;
  const dispatch = readDispatch(basis, record, now);
  if (dispatch === undefined) return null;
  const view = { ...basis.bound, state: 'preparation_claimed' } as const;
  if (dispatch) return { state: 'already_claimed', view } as const;
  const claim = preparationDispatchRecord.parse({ ...record, kind: 'ordinary_live_paid_tip_preparation_v1',
    operationKey: operationKey(record), dispatchedAt: new Date(now).toISOString() });
  return { state: 'new', claim, next: { ...basis.context, [ordinaryPaidTipPreparationDispatchKey]: claim }, view } as const;
}

/** Internal-only exact preparation claim for an adapter's read or reconciliation.
 * Never send this to a client or use it as permission to create again. */
export function readSavedOrdinaryPaidTipPreparation(row: unknown, ownerId: string, now: number, origin?: string) {
  const basis = readTipBasis(row, ownerId, now, origin);
  const record = basis && readAuthorization(basis, now);
  return basis && record ? readDispatch(basis, record, now) ?? null : null;
}
