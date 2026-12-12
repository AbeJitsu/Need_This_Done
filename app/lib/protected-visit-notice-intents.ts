import { z } from 'zod';
import type { VisitEmailKind } from '@/lib/visit-email-content';
import type { visitMeterActions } from '@/lib/visit-meter';

export const protectedVisitNoticeTemplates = {
  received: 'customer_received_account',
  quote_ready: 'customer_quote_ready',
  replacement_offered: 'customer_replacement_ready',
  canceled: 'customer_canceled',
  declined: 'customer_declined',
  booked: 'customer_confirmed',
  rescheduled: 'customer_rescheduled',
  depart: 'customer_on_the_way',
  arrive: 'customer_arrival_account',
  checkout: 'customer_feedback_ready',
  no_answer: 'customer_no_answer',
} as const satisfies Record<string, VisitEmailKind>;

type NoticeEvent = keyof typeof protectedVisitNoticeTemplates;
type VisitAction = NoticeEvent | typeof visitMeterActions[number];
const event = z.enum(['booked', 'rescheduled', 'depart', 'arrive', 'checkout', 'no_answer', 'quote_ready', 'replacement_offered', 'canceled', 'declined', 'received']);
const noticeSummary = z.object({ revision: z.number().int().nonnegative(), event }).strict();
const notice = noticeSummary.extend({
  template: z.string(),
  delivery: z.literal('disabled'),
}).strict().refine(entry => (entry.revision === 0) === (entry.event === 'received'));
const maxIntents = 32;
export const protectedVisitNoticeSummaries = z.array(noticeSummary).max(maxIntents).nullable();
const intentContext = z.object({ protectedNoticeIntents: z.array(notice).max(maxIntents) });

export function protectedVisitNoticeAtRevision(context: unknown, revision: number) {
  const parsed = intentContext.safeParse(context);
  if (!parsed.success) return null;
  const matches = parsed.data.protectedNoticeIntents.filter(entry => entry.revision === revision);
  if (matches.length !== 1) return null;
  const saved = matches[0];
  return protectedVisitNoticeTemplates[saved.event] === saved.template ? { ...saved, template: protectedVisitNoticeTemplates[saved.event] } : null;
}

// Read only the bounded set staged alongside revisions of this saved workflow.
// Reject the whole replay if the snapshot contains a duplicate or future event.
export function summarizeProtectedVisitNotices(context: unknown) {
  const snapshot = intentContext.extend({
    workflow: z.object({ revision: z.number().int().nonnegative() }),
  }).safeParse(context);
  if (!snapshot.success) return null;
  const { protectedNoticeIntents, workflow } = snapshot.data;
  const seen = new Set<number>();
  for (const entry of protectedNoticeIntents) {
    if (!Number.isSafeInteger(entry.revision) || entry.revision > workflow.revision || seen.has(entry.revision)
      || protectedVisitNoticeTemplates[entry.event] !== entry.template) return null;
    seen.add(entry.revision);
  }
  return protectedNoticeIntents.map(({ revision, event }) => ({ revision, event })).sort((a, b) => a.revision - b.revision);
}

// Receipt choices may advance the workflow revision without changing the
// completed visit or staging a new email. Keep the original checkout identity
// (and delivery key), but never revive a stale quote or older notice.
export function currentProtectedVisitDeliveryNotice(context: unknown) {
  const state = z.object({ workflow: z.object({ revision: z.number().int().nonnegative(), state: z.string().optional() }) })
    .safeParse(context);
  const entries = summarizeProtectedVisitNotices(context);
  const latest = entries?.at(-1);
  if (!latest || !state.success) return null;
  const workflow = state.data.workflow;
  if (latest.revision !== workflow.revision && (latest.event !== 'checkout' || workflow.state !== 'completed')) return null;
  return protectedVisitNoticeAtRevision(context, latest.revision);
}

export function protectedVisitNoticeRevisions(context: unknown) {
  return summarizeProtectedVisitNotices(context)?.map(entry => entry.revision) ?? null;
}

// Commit a provider-free notice alongside the same guarded visit revision.
// This is not a delivery queue: no destination, content or access token is saved.
export function protectedVisitNoticePatch(context: unknown, event: VisitAction, revision: number) {
  if (!Object.prototype.hasOwnProperty.call(protectedVisitNoticeTemplates, event) || !Number.isSafeInteger(revision) || revision < 0 || (revision === 0) !== (event === 'received')) return {};
  const key = event as NoticeEvent;
  const current = intentContext.safeParse(context);
  const previous = current.success ? current.data.protectedNoticeIntents.filter(entry => protectedVisitNoticeTemplates[entry.event] === entry.template) : [];
  if (previous.some(entry => entry.revision === revision)) return {};
  return {
    protectedNoticeIntents: [...previous, {
      revision, event: key, template: protectedVisitNoticeTemplates[key], delivery: 'disabled' as const,
    }].slice(-maxIntents),
  };
}
