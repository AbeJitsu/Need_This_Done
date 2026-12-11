import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { protectedVisitNoticeAtRevision, summarizeProtectedVisitNotices } from '@/lib/protected-visit-notice-intents';
import { describeVisitEmail, renderVisitEmail, testVisitEmailLinks } from '@/lib/visit-email-content';
import { visitTestCanSimulateEmail } from '@/lib/visit-notifications';
import type { DurableTransactionalEmail } from '@/lib/transactional-email-service';
import { visitStatusPath } from '@/lib/visit-receipt-link';
import type { OperationalLifecycleNoticeKind } from '@/lib/operational-lifecycle-notice-kind';
import { operationalVisitMode } from '@/lib/operational-visit-access';

const inputSchema = z.object({
  kind: z.literal('visit_request'),
  requestMode: z.literal(operationalVisitMode),
  workflow: z.object({ revision: z.number().int().nonnegative() }),
});
const emailSchema = z.email();
const ledgerSchema = z.object({
  idempotency_key: z.string(),
  status: z.enum(['succeeded', 'reconciled']),
  provider_reference: z.string(),
  request_metadata: z.object({ domain_reference: z.string(), recipient_hash: z.string(), subject: z.string() }),
});

export async function simulateOperationalVisitLifecycleNotice(input: {
  reference: string;
  context: unknown;
  savedEmail: string;
  accountEmail: string;
  siteUrl: string | undefined;
  expectedEvent?: OperationalLifecycleNoticeKind;
  clockMilestone?: 'depart' | 'arrive' | 'checkout' | 'no_answer';
}, ports: {
  readLedger: (key: string) => Promise<readonly unknown[]>;
  sendFake: (email: DurableTransactionalEmail) => Promise<string | null>;
}): Promise<'simulated' | 'already_simulated' | 'disabled' | 'needs_review'> {
  const to = input.savedEmail.trim().toLowerCase();
  if (!visitTestCanSimulateEmail(to)) return 'disabled';
  if (!emailSchema.safeParse(to).success || to !== input.accountEmail.trim().toLowerCase()) return 'needs_review';
  const snapshot = inputSchema.safeParse(input.context);
  const revisions = summarizeProtectedVisitNotices(input.context);
  const revision = snapshot.success ? snapshot.data.workflow.revision : -1;
  const notice = revisions?.at(-1)?.revision === revision ? protectedVisitNoticeAtRevision(input.context, revision) : null;
  if (!notice || (input.expectedEvent !== undefined && notice.event !== input.expectedEvent)) return 'needs_review';
  const links = testVisitEmailLinks(input.siteUrl, undefined, undefined, input.reference);
  if (!links.suggestion || !links.help) return 'disabled';
  if (input.clockMilestone !== undefined && notice.event !== input.clockMilestone) return 'needs_review';
  const statusPath = input.clockMilestone && input.clockMilestone !== 'checkout' ? visitStatusPath(input.reference) : null;
  if (input.clockMilestone && input.clockMilestone !== 'checkout' && !statusPath) return 'disabled';
  // Use the already verified loopback origin; keep manual simulations and
  // checkout receipt destinations unchanged.
  const destinations = { portal: statusPath ? new URL(statusPath, links.suggestion).href : links.suggestion, suggestion: links.suggestion, help: links.help, receipt: links.receipt };
  const key = 'visit-v2-ordinary-offline:' + input.reference + ':' + revision + ':' + notice.event + ':customer';
  const providerRef = 'fake-resend-' + key;
  const expectedSubject = '[Test] ' + describeVisitEmail(notice.template, destinations, true).title;
  const recipientHash = createHash('sha256').update(to).digest('hex');
  const verifiedDelivery = (rows: readonly unknown[]) => {
    if (rows.length !== 1) return false;
    const entry = ledgerSchema.safeParse(rows[0]);
    return entry.success && entry.data.idempotency_key === key
      && entry.data.provider_reference === providerRef && entry.data.request_metadata.domain_reference === key
      && entry.data.request_metadata.subject === expectedSubject
      && entry.data.request_metadata.recipient_hash === recipientHash;
  };
  try {
    const rows = await ports.readLedger(key);
    if (rows.length > 0) return verifiedDelivery(rows) ? 'already_simulated' : 'needs_review';
    const body = await renderVisitEmail(notice.template, destinations, true);
    if (!visitTestCanSimulateEmail(to)) return 'disabled';
    const accepted = await ports.sendFake({ ...body, to, projectId: input.reference, operationKey: key, domainReference: key });
    if (accepted !== providerRef) return 'needs_review';
    return verifiedDelivery(await ports.readLedger(key)) ? 'simulated' : 'needs_review';
  } catch {
    return 'needs_review';
  }
}
