import 'server-only';

import { z } from 'zod';
import { operationalVisitAccessSettings } from '@/lib/operational-visit-access';
import { projectOperationalSignedInVisitClock } from '@/lib/operational-signed-in-visit-clock';
import { protectedVisitNoticeAtRevision, protectedVisitNoticePatch } from '@/lib/protected-visit-notice-intents';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';
import { customerApprovedCheckoutMode } from '@/lib/visit-payment-review';
import { workflowSchema } from '@/lib/visit-workflow';

export const operationalTravelCancellationKey = 'operationalTravelCancellation';
const whole = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1);
const displayedQuote = z.object({ revision: whole, travelMinutes: whole, travelCents: whole }).strict();
export const operationalTravelCancellationInput = displayedQuote.extend({
  action: z.literal('cancel_while_traveling'), confirmExactTravelAmount: z.literal(true),
}).strict();

export function operationalTravelCancellationSettings(env = process.env) {
  return env.CALMER_OPERATIONAL_VISIT_TRAVEL_CANCELLATION_ENABLED === 'true'
    && env.CALMER_OPERATIONAL_VISIT_CHANGE_ENABLED === 'true' && env.STRIPE_INVOICE_PROVIDER === 'disabled'
    ? operationalVisitAccessSettings(env) : null;
}
type Scope = { origin: string; ownerId: string; customerId: string; verifiedEmail: string; reference: string };
type TravelCancellationRow = Pick<ReceiptRow, 'id' | 'user_id' | 'email' | 'intake_context'
  | 'visit_change_request' | 'visit_scheduled_start' | 'visit_scheduled_end'>;

/** Called with the signed-in customer identity and exact already scoped row.
 * The meter computes completed travel only, at the saved rate and cap.
 */
export function readOperationalTravelCancellationQuote(row: TravelCancellationRow, scope: Scope, now: number, env = process.env) {
  const settings = operationalTravelCancellationSettings(env);
  if (!settings || settings.ownerId !== scope.ownerId || settings.origin !== scope.origin
    || !z.uuid().safeParse(scope.reference).success || !z.uuid().safeParse(scope.customerId).success
    || !z.email().safeParse(scope.verifiedEmail).success || scope.verifiedEmail.endsWith('.invalid')
    || row.id !== scope.reference || row.user_id !== scope.customerId || row.user_id === scope.ownerId
    || row.email !== scope.verifiedEmail || row.visit_change_request !== null
    || !Number.isSafeInteger(now) || !Number.isFinite(new Date(now).getTime())) return null;
  const context = row.intake_context;
  if (context.operationalBookingPaymentMode !== customerApprovedCheckoutMode
    || context.operationalOrdinaryCardTestEligible === true || context.operationalHostedCardTestFixture === true
    || Object.prototype.hasOwnProperty.call(context, operationalTravelCancellationKey)) return null;
  const workflow = workflowSchema.safeParse(context.workflow);
  if (!workflow.success || workflow.data.state !== 'in_progress' || workflow.data.endedAt !== undefined
    || workflow.data.simulatedArrivalCents !== undefined || workflow.data.simulatedFinalCents !== undefined) return null;
  const clock = projectOperationalSignedInVisitClock(context, row, scope.customerId, scope.ownerId, now, {
    cancellationPreview: true, allowCustomerApprovedCancellationPreview: true,
  });
  if (clock?.status !== 'on_my_way' || !clock.cancellationPreview) return null;
  const quote = displayedQuote.safeParse({ revision: workflow.data.revision, ...clock.cancellationPreview });
  return quote.success ? { workflow: workflow.data, quote: quote.data } : null;
}

/** Caller must CAS the exact row and revision before acknowledging success or
 * changing capacity. This freezes a travel-only record and disabled notice,
 * but neither settles/voids a card hold nor charges or offers a tip.
 */
export function planOperationalTravelCancellation(row: TravelCancellationRow, scope: Scope, input: unknown, now: number, env = process.env) {
  const choice = operationalTravelCancellationInput.safeParse(input);
  if (!choice.success) return null;
  const saved = readOperationalTravelCancellationQuote(row, scope, now, env);
  const exact = saved?.quote;
  if (!saved || !exact || choice.data.revision !== exact.revision || choice.data.travelMinutes !== exact.travelMinutes
    || choice.data.travelCents !== exact.travelCents) return null;
  const canceledAt = new Date(now).toISOString();
  const revision = exact.revision + 1;
  const workflow = { ...saved.workflow, revision, state: 'canceled' as const, endedAt: canceledAt,
    events: [...saved.workflow.events, { state: 'canceled' as const, actor: scope.customerId, at: canceledAt }] };
  const record = { kind: 'operational_travel_cancellation_v1', ...exact, canceledAt,
    scheduledStart: row.visit_scheduled_start, scheduledEnd: row.visit_scheduled_end, currency: 'usd' } as const;
  const next = { ...row.intake_context, workflow, [operationalTravelCancellationKey]: record,
    ...protectedVisitNoticePatch(row.intake_context, 'canceled', revision) };
  if (protectedVisitNoticeAtRevision(next, revision)?.event !== 'canceled') return null;
  return { next, view: { outcome: 'canceled_while_traveling', revision, travelMinutes: exact.travelMinutes,
    travelCents: exact.travelCents, charge: 'not_collected', tipAllowed: false } } as const;
}
