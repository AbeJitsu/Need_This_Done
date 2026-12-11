import 'server-only';

import { createHash } from 'node:crypto';
import { readOrdinarySetupSession } from '@/lib/ordinary-stripe-setup-session';
import { z } from 'zod';
import { readOpenedOrdinaryLiveCardSetup, verifyReturnedOrdinaryLiveCardSetup,
  type prepareOrdinaryLiveBookingCardSetup } from '@/lib/ordinary-stripe-live-card-plan';

import { setupCardAttachmentStatus, verifiedSetupMethod } from '@/lib/visit-card-setup';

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

/** Retry only the exact provider-confirmed expired session on this quote. */
export function expiredOrdinaryLiveCardRecoveryKey(plan: Plan, accountId: string, context: Context, retrieved: unknown) {
  const prior = readOrdinaryLiveCardRecord(plan, accountId, context[ordinaryLiveSetupKey]);
  if (prior?.state !== 'started') return null;
  const old = readOrdinarySetupSession(retrieved, plan, 'live', prior.sessionId);
  if (old?.status !== 'expired' || old.url !== null) return null;
  return 'ordinary-live-setup-recover:' + createHash('sha256')
    .update(JSON.stringify([plan.idempotencyKey, prior.sessionId])).digest('hex');
}

type RecoveryEvidence = { session: unknown; intent?: unknown; method?: unknown };

export function ordinaryLiveCardRecoveryKey(plan: Plan, accountId: string, context: Context,
  evidence: RecoveryEvidence, nowMs: number) {
  const expiredSessionKey = expiredOrdinaryLiveCardRecoveryKey(plan, accountId, context, evidence.session);
  if (expiredSessionKey) return expiredSessionKey;
  const prior = readOrdinaryLiveCardRecord(plan, accountId, context[ordinaryLiveSetupKey]);
  if (!prior) return null;
  const old = readOrdinarySetupSession(evidence.session, plan, 'live', prior.sessionId);
  if (old?.status !== 'complete' || old.payment_status !== 'no_payment_required' || !old.setup_intent) return null;
  const methodId = verifiedSetupMethod({ customerId: plan.parameters.customer, expectedIntent: old.setup_intent,
    tags: plan.parameters.metadata, mode: 'live', exactTags: true }, evidence.intent);
  if (!methodId) return null;
  const status = setupCardAttachmentStatus({ customerId: plan.parameters.customer, methodId, mode: 'live' }, evidence.method, nowMs);
  if (status !== 'expired' && status !== 'detached') return null;
  return 'ordinary-live-card-replace:' + createHash('sha256')
    .update(JSON.stringify([plan.idempotencyKey, prior.sessionId, methodId])).digest('hex');
}

export function planRecoveredOrdinaryLiveCardRecord(plan: Plan, accountId: string, context: Context,
  evidence: RecoveryEvidence, newSession: unknown, nowMs: number) {
  if (!ordinaryLiveCardRecoveryKey(plan, accountId, context, evidence, nowMs)) return null;
  const prior = readOrdinaryLiveCardRecord(plan, accountId, context[ordinaryLiveSetupKey]);
  const opened = readOpenedOrdinaryLiveCardSetup(plan, newSession);
  if (!prior || !opened || prior.sessionId === opened.sessionId) return null;
  const rest = { ...context };
  delete rest[ordinaryLiveSetupKey];
  return planStartedOrdinaryLiveCardRecord(plan, accountId, rest, newSession);
}

/** Require fresh provider evidence even when the saved record was already marked verified. */
export function planVerifiedOrdinaryLiveCardRecord(plan: Plan, accountId: string, context: Context,
  evidence: { session: unknown; intent: unknown; method: unknown }, nowMs: number) {
  const prior = readOrdinaryLiveCardRecord(plan, accountId, context[ordinaryLiveSetupKey]);
  if (!prior || !verifyReturnedOrdinaryLiveCardSetup(plan, prior.sessionId,
    evidence.session, evidence.intent, evidence.method, nowMs)) return null;
  return { ...context, [ordinaryLiveSetupKey]: { ...prior, state: 'verified' as const } };
}
