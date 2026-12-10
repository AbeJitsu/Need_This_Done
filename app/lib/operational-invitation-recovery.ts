import 'server-only';

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { configuredVisitEmailLinks, describeVisitEmail, renderVisitEmail } from '@/lib/visit-email-content';
import { isVisitClaimPath, visitClaimPrefix } from '@/lib/visit-link';
import { issueTestVisitClaim } from '@/lib/visit-tracking';
import type { DurableTransactionalEmail } from '@/lib/transactional-email-service';
import { workflowSchema } from '@/lib/visit-workflow';

const snapshot = z.object({
  id: z.uuid(), email: z.email(), user_id: z.null(), status: z.literal('submitted'),
  visit_claim_digest: z.string().regex(/^[a-f0-9]{64}$/),
  visit_claim_expires_at: z.iso.datetime({ offset: true }),
  intake_context: z.object({
    kind: z.literal('visit_request'), requestMode: z.literal(operationalVisitMode), workflow: workflowSchema,
    operationalInvitationReplacement: z.object({ version: z.literal(1), expiresAt: z.iso.datetime() }).strict().optional(),
  }).passthrough(),
});
const ledgerRow = z.object({
  status: z.enum(['succeeded', 'reconciled']), provider_reference: z.uuid(),
  request_metadata: z.object({ domain_reference: z.string(), recipient_hash: z.string(), subject: z.string() }),
});

type Replacement = { intake_context: Record<string, unknown>; visit_claim_digest: string; visit_claim_expires_at: string };
type Outcome =
  | { invitation: 'accepted' | 'already_accepted'; delivery: 'provider_accepted' }
  | { invitation: 'expired'; delivery: 'provider_accepted'; expiresAt: string }
  | { invitation: 'needs_review'; delivery: 'unverified' };

function generationKey(reference: string, expiresAt?: string) {
  const base = 'visit-v2-ordinary:' + reference + ':account_invite';
  return expiresAt ? base + ':replacement:' + Date.parse(expiresAt) + ':customer' : base + ':customer';
}

export async function recoverOperationalInvitation(input: {
  reference: string; siteUrl: string; saved: unknown; confirmation: string | null;
}, ports: {
  saveReplacement: (patch: Replacement) => Promise<unknown>;
  readLedger: (key: string) => Promise<readonly unknown[]>;
  send: (envelope: DurableTransactionalEmail) => Promise<string | null>;
}): Promise<Outcome> {
  const review = { invitation: 'needs_review', delivery: 'unverified' } as const;
  const parsed = snapshot.safeParse(input.saved);
  if (!parsed.success || parsed.data.id !== input.reference) return review;
  const row = parsed.data;
  const { workflow, operationalInvitationReplacement: generation } = row.intake_context;
  const portal = configuredVisitEmailLinks(input.siteUrl, row.id).portal;
  const expiryMs = Date.parse(row.visit_claim_expires_at);
  if (!portal || !Number.isFinite(expiryMs) || row.email.endsWith('.invalid') || row.email !== row.email.toLowerCase()
    || workflow.revision !== 0 || workflow.state !== 'received' || workflow.events[0]?.actor !== 'intake'
    || (generation && Date.parse(generation.expiresAt) !== expiryMs)) return review;

  const expiry = new Date(expiryMs).toISOString();
  const oldKey = generationKey(row.id, generation?.expiresAt);
  const recipientHash = createHash('sha256').update(row.email).digest('hex');
  const subject = describeVisitEmail('customer_account_invite', {}, false).title;
  const accepted = (key: string, entries: readonly unknown[]) => {
    if (entries.length !== 1) return null;
    const recorded = ledgerRow.safeParse(entries[0]);
    if (!recorded.success) return null;
    const meta = recorded.data.request_metadata;
    return meta.domain_reference === key && meta.recipient_hash === recipientHash && meta.subject === subject
      ? recorded.data.provider_reference : null;
  };

  try {
    // Missing or uncertain prior evidence cannot authorize a replacement.
    if (!accepted(oldKey, await ports.readLedger(oldKey))) return review;
    if (expiryMs > Date.now()) return { invitation: 'already_accepted', delivery: 'provider_accepted' };
    if (input.confirmation !== '"' + expiry + '"') {
      return { invitation: 'expired', delivery: 'provider_accepted', expiresAt: expiry };
    }

    const claim = issueTestVisitClaim();
    const path = visitClaimPrefix + row.id + '.' + claim.token;
    if (!isVisitClaimPath(path) || Date.parse(claim.expiresAt) <= Date.now()) return review;
    const key = generationKey(row.id, claim.expiresAt);
    if ((await ports.readLedger(key)).length > 0) return review;
    const original = (input.saved as { intake_context: Record<string, unknown> }).intake_context;
    const nextContext = { ...original, operationalInvitationReplacement: { version: 1, expiresAt: claim.expiresAt } };
    const committed = await ports.saveReplacement({
      intake_context: nextContext, visit_claim_digest: claim.digest, visit_claim_expires_at: claim.expiresAt,
    });
    const validated = snapshot.safeParse(committed);
    if (!validated.success || validated.data.id !== row.id || validated.data.email !== row.email
      || validated.data.visit_claim_digest !== claim.digest
      || Date.parse(validated.data.visit_claim_expires_at) !== Date.parse(claim.expiresAt)
      || !isDeepStrictEqual((committed as { intake_context: unknown }).intake_context, nextContext)
      || Date.parse(claim.expiresAt) <= Date.now()) return review;

    const content = await renderVisitEmail('customer_account_invite', { claim: new URL(path, portal).href }, false);
    const receipt = await ports.send({ ...content, to: row.email, projectId: row.id,
      operationKey: key, domainReference: key });
    return receipt && accepted(key, await ports.readLedger(key)) === receipt
      ? { invitation: 'accepted', delivery: 'provider_accepted' } : review;
  } catch {
    return review;
  }
}
