import 'server-only';

import { z } from 'zod';
import { readOpenedOrdinaryLiveCardSetup, verifyReturnedOrdinaryLiveCardSetup,
  type prepareOrdinaryLiveBookingCardSetup } from '@/lib/ordinary-stripe-live-card-plan';

export const ordinaryLiveSetupKey = 'operationalOrdinaryStripeLiveSetup';
const record = z.object({
  visitId: z.uuid(), userId: z.uuid(), suggestionId: z.uuid(),
  revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  accountId: z.string().regex(/^acct_[A-Za-z0-9]{1,120}$/),
  planKey: z.string().regex(/^ordinary-live-setup:[a-f0-9]{64}$/),
  sessionId: z.string().regex(/^cs_live_[A-Za-z0-9]{1,240}$/),
  state: z.enum(['started', 'verified']), mode: z.literal('live'),
}).strict();
type Plan = NonNullable<ReturnType<typeof prepareOrdinaryLiveBookingCardSetup>>;

function scope(plan: Plan, accountId: string) {
  const tags = plan.parameters.metadata;
  return { visitId: tags.visit_id, userId: tags.visit_customer_account_id, suggestionId: tags.visit_proposal_id,
    revision: Number(tags.visit_approval_revision), accountId, planKey: plan.idempotencyKey, mode: 'live' as const };
}

export function readOrdinaryLiveCardRecord(plan: Plan, accountId: string, raw: unknown) {
  if (plan.accountId !== accountId) return null;
  const saved = record.safeParse(raw);
  if (!saved.success) return null;
  const exact = scope(plan, accountId);
  return Object.entries(exact).every(([key, value]) => saved.data[key as keyof typeof exact] === value)
    ? saved.data : null;
}

type Context = Record<string, unknown>;

/** Build the private context patch. The URL must remain internal until exact CAS and readback. */
export function planStartedOrdinaryLiveCardRecord(plan: Plan, accountId: string, context: Context, session: unknown) {
  if (plan.accountId !== accountId) return null;
  const raw = context[ordinaryLiveSetupKey];
  const prior = readOrdinaryLiveCardRecord(plan, accountId, raw);
  if ((raw !== undefined && !prior) || prior?.state === 'verified') return null;
  const opened = readOpenedOrdinaryLiveCardSetup(plan, session, prior?.sessionId);
  if (!opened) return null;
  const next = record.safeParse({ ...scope(plan, accountId), sessionId: opened.sessionId, state: 'started' });
  return next.success ? { nextContext: { ...context, [ordinaryLiveSetupKey]: next.data }, checkoutUrl: opened.checkoutUrl } : null;
}

/** Require fresh provider evidence even when the saved record was already marked verified. */
export function planVerifiedOrdinaryLiveCardRecord(plan: Plan, accountId: string, context: Context,
  evidence: { session: unknown; intent: unknown; method: unknown }, nowMs: number) {
  const prior = readOrdinaryLiveCardRecord(plan, accountId, context[ordinaryLiveSetupKey]);
  if (!prior || !verifyReturnedOrdinaryLiveCardSetup(plan, prior.sessionId,
    evidence.session, evidence.intent, evidence.method, nowMs)) return null;
  return { ...context, [ordinaryLiveSetupKey]: { ...prior, state: 'verified' as const } };
}
