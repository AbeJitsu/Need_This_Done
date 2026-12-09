import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { prepareConfiguredOperationalClaim } from '@/lib/operational-visit-invitation';
import { describeVisitEmail, renderVisitEmail } from '@/lib/visit-email-content';
import type { DurableTransactionalEmail } from '@/lib/transactional-email-service';

const entrySchema = z.object({
  status: z.enum(['succeeded', 'reconciled']),
  provider_reference: z.uuid(),
  request_metadata: z.object({ domain_reference: z.string(), recipient_hash: z.string(), subject: z.string() }),
});
const inputRow = z.object({ email: z.email(), visit_claim_digest: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  visit_claim_expires_at: z.string().nullable() });

export async function deliverOperationalAccountInvitation(
  input: Parameters<typeof prepareConfiguredOperationalClaim>[0],
  ports: {
    saveDigest: Parameters<typeof prepareConfiguredOperationalClaim>[1];
    readLedger: (key: string) => Promise<readonly unknown[]>;
    send: (envelope: DurableTransactionalEmail) => Promise<string | null>;
  },
): Promise<'accepted' | 'already_accepted' | 'needs_review'> {
  const row = inputRow.safeParse(input.saved);
  if (!row.success || row.data.email.endsWith('.invalid')) return 'needs_review';
  const key = 'visit-v2-ordinary:' + input.reference + ':account_invite:customer';
  const recipient = createHash('sha256').update(row.data.email).digest('hex');
  const expectedSubject = describeVisitEmail('customer_account_invite', {}, false).title;
  const accepted = (entries: readonly unknown[]) => {
    if (entries.length !== 1) return null;
    const result = entrySchema.safeParse(entries[0]);
    if (!result.success) return null;
    const { request_metadata: meta } = result.data;
    return meta.domain_reference === key && meta.recipient_hash === recipient && meta.subject === expectedSubject
      ? result.data.provider_reference : null;
  };
  try {
    const prior = await ports.readLedger(key);
    if (prior.length) {
      return row.data.visit_claim_digest && Date.parse(row.data.visit_claim_expires_at ?? '') > Date.now()
        && accepted(prior) ? 'already_accepted' : 'needs_review';
    }
    const prepared = await prepareConfiguredOperationalClaim(input, ports.saveDigest);
    if (!prepared) return 'needs_review';
    const content = await renderVisitEmail('customer_account_invite', prepared.links, false);
    const receipt = await ports.send({ ...content, to: prepared.to, projectId: input.reference,
      operationKey: key, domainReference: key });
    if (!receipt || accepted(await ports.readLedger(key)) !== receipt) return 'needs_review';
    return 'accepted';
  } catch {
    return 'needs_review';
  }
}
