import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  protectedVisitNoticeAtRevision,
  summarizeProtectedVisitNotices,
} from '@/lib/protected-visit-notice-intents';
import { visitStatusPath } from '@/lib/visit-receipt-link';
import type { DurableTransactionalEmail } from '@/lib/transactional-email-service';
import { configuredVisitEmailLinks, describeVisitEmail, renderVisitEmail } from '@/lib/visit-email-content';

type SavedVisit = {
  reference: string;
  revision: number;
  savedContext: unknown;
  // Both addresses must be taken from the saved visit and verified linked
  // account respectively, by the caller, not from a request body.
  savedCustomerEmail: string;
  verifiedLinkedEmail: string;
};

type LedgerEvidence = {
  idempotency_key: string;
  status: string;
  provider_reference: string | null;
  request_metadata?: unknown;
};

const workflowRevision = z.object({ workflow: z.object({ revision: z.number().int().nonnegative() }) });
const emailAddress = z.string().trim().email().transform(value => value.toLowerCase());
const evidenceMetadata = z.object({
  domain_reference: z.string(),
  recipient_hash: z.string(),
  subject: z.string(),
});

// Output is a server-side handoff, not dispatch. No environment flag can turn
// this into a provider call. Input is one committed snapshot with authoritative
// linked-account proof and an authoritative lookup of the exact Resend
// transactional send-email ledger key.
// A linked customer's email is not interchangeable with an operator address.
export async function prepareVisitLifecycleDelivery(input: SavedVisit, options: {
  siteUrl: string | undefined;
  readOperations?: (operationKey: string) => Promise<readonly LedgerEvidence[]>;
}): Promise<
  | { outcome: 'disabled' | 'needs_review' }
  | { outcome: 'already_accepted'; operationKey: string }
  | { outcome: 'prepared'; email: DurableTransactionalEmail }
> {
  if (!options.readOperations || !options.siteUrl) return { outcome: 'disabled' };
  const links = configuredVisitEmailLinks(options.siteUrl, input.reference);
  const appointmentPath = visitStatusPath(input.reference);
  if (!appointmentPath || !links.help) return { outcome: 'disabled' };

  const snapshot = workflowRevision.safeParse(input.savedContext);
  const recipient = emailAddress.safeParse(input.savedCustomerEmail);
  const account = emailAddress.safeParse(input.verifiedLinkedEmail);
  if (!snapshot.success || snapshot.data.workflow.revision !== input.revision
    || !recipient.success || !account.success || recipient.data !== account.data) return { outcome: 'needs_review' };

  const revisions = summarizeProtectedVisitNotices(input.savedContext);
  const notice = revisions?.[revisions.length - 1]?.revision === input.revision
    ? protectedVisitNoticeAtRevision(input.savedContext, input.revision) : null;
  if (!notice) return { outcome: 'needs_review' };

  const operationKey = 'visit-v2:' + input.reference + ':' + notice.revision + ':' + notice.event + ':customer';
  // Never attach a guest capability to this account-scoped path. Guest
  // request/arrival notices use their separate verified-token contracts.
  const appointment = new URL(appointmentPath, links.help).href;
  const destinations = { portal: appointment, suggestion: appointment, help: links.help, receipt: links.receipt };
  try {
    const existing = await options.readOperations(operationKey);
    if (existing.length > 0) {
      const operation = existing[0];
      const metadata = evidenceMetadata.safeParse(operation.request_metadata);
      if (existing.length !== 1 || operation.idempotency_key !== operationKey
        || !['succeeded', 'reconciled'].includes(operation.status) || !operation.provider_reference?.trim()
        || !metadata.success || metadata.data.domain_reference !== operationKey
        || metadata.data.subject !== describeVisitEmail(notice.template, destinations, false).title
        || metadata.data.recipient_hash !== createHash('sha256').update(recipient.data).digest('hex')) {
        return { outcome: 'needs_review' };
      }
      return { outcome: 'already_accepted', operationKey };
    }

    return {
      outcome: 'prepared',
      email: {
        ...await renderVisitEmail(notice.template, destinations, false),
        to: recipient.data,
        projectId: input.reference,
        operationKey,
        domainReference: operationKey,
      },
    };
  } catch {
    return { outcome: 'needs_review' };
  }
}
