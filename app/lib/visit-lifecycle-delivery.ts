import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { currentProtectedVisitDeliveryNotice } from '@/lib/protected-visit-notice-intents';
import { visitStatusPath } from '@/lib/visit-receipt-link';
import type { DurableTransactionalEmail } from '@/lib/transactional-email-service';
import { configuredVisitEmailLinks, describeVisitEmail, renderVisitEmail, type VisitEmailKind, type VisitEmailLinks } from '@/lib/visit-email-content';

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

  const recipient = emailAddress.safeParse(input.savedCustomerEmail);
  const account = emailAddress.safeParse(input.verifiedLinkedEmail);
  if (!recipient.success || !account.success || recipient.data !== account.data) return { outcome: 'needs_review' };

  const notice = currentProtectedVisitDeliveryNotice(input.savedContext);
  if (!notice || notice.revision !== input.revision) return { outcome: 'needs_review' };

  const operationKey = 'visit-v2:' + input.reference + ':' + notice.revision + ':' + notice.event + ':customer';
  // Never attach a guest capability to this account-scoped path. Guest
  // request/arrival notices use their separate verified-token contracts.
  const appointment = new URL(appointmentPath, links.help).href;
  const destinations = { portal: appointment, suggestion: appointment, help: links.help, receipt: links.receipt };
  return prepareLedgerBackedVisitEmail(input.reference, recipient.data, operationKey, notice.template, destinations, options.readOperations);
}

export async function readVisitEmailLedgerStatus(recipient: string, operationKey: string, subject: string,
  readOperations: (operationKey: string) => Promise<readonly LedgerEvidence[]>) {
  try {
    const existing = await readOperations(operationKey);
    if (!existing.length) return 'missing';
    const operation = existing[0];
    const metadata = evidenceMetadata.safeParse(operation.request_metadata);
    return existing.length === 1 && operation.idempotency_key === operationKey
      && ['succeeded', 'reconciled'].includes(operation.status) && operation.provider_reference?.trim()
      && metadata.success && metadata.data.domain_reference === operationKey
      && metadata.data.subject === subject
      && metadata.data.recipient_hash === createHash('sha256').update(recipient).digest('hex')
      ? 'already_accepted' : 'needs_review';
  } catch { return 'needs_review'; }
}

export async function prepareLedgerBackedVisitEmail(reference: string, recipient: string, operationKey: string,
  template: VisitEmailKind, destinations: VisitEmailLinks, readOperations: (operationKey: string) => Promise<readonly LedgerEvidence[]>,
  test = false): Promise<
  | { outcome: 'needs_review' }
  | { outcome: 'already_accepted'; operationKey: string }
  | { outcome: 'prepared'; email: DurableTransactionalEmail }
> {
  const subject = (test ? '[Test] ' : '') + describeVisitEmail(template, destinations, test).title;
  try {
    const status = await readVisitEmailLedgerStatus(recipient, operationKey, subject, readOperations);
    if (status === 'already_accepted') return { outcome: 'already_accepted', operationKey };
    if (status === 'needs_review') return { outcome: 'needs_review' };

    return {
      outcome: 'prepared',
      email: {
        ...await renderVisitEmail(template, destinations, test),
        to: recipient,
        projectId: reference,
        operationKey,
        domainReference: operationKey,
      },
    };
  } catch {
    return { outcome: 'needs_review' };
  }
}
