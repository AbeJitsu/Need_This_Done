import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { configuredVisitEmailLinks, describeVisitEmail, testVisitEmailLinks } from '@/lib/visit-email-content';
import { isVisitClaimPath, operationalClaimRehearsalQuery, operationalClaimRehearsalValue, visitClaimPrefix } from '@/lib/visit-link';
import { issueTestTracking, issueTestVisitClaim, verifiedVisitStatusPath, visitClaimDigest } from '@/lib/visit-tracking';
import { workflowSchema } from '@/lib/visit-workflow';

export const operationalInvitationFields = 'id,email,user_id,status,updated_at,intake_context,visit_claim_digest,visit_claim_expires_at';

const rowSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  user_id: z.null(),
  status: z.literal('submitted'),
  updated_at: z.string().min(1),
  visit_claim_digest: z.nullable(z.string()),
  visit_claim_expires_at: z.nullable(z.string()),
  intake_context: z.object({
    kind: z.literal('visit_request'),
    requestMode: z.literal(operationalVisitMode),
    workflow: workflowSchema,
    tracking: z.unknown().optional(),
    arrivalTracking: z.unknown().optional(),
  }).passthrough(),
});

type InvitationWrite = {
  intake_context: Record<string, unknown>;
  visit_claim_digest: string;
  visit_claim_expires_at: string;
};

export async function issueOperationalVisitInvitation(input: {
  reference: string;
  siteUrl: string;
  saved: unknown;
}, compareAndSave: (patch: InvitationWrite) => Promise<unknown>) {
  const parsed = rowSchema.safeParse(input.saved);
  if (!parsed.success || parsed.data.id !== input.reference) return { state: 'unavailable' } as const;
  const row = parsed.data;
  const context = row.intake_context;
  if (row.email !== row.email.trim().toLowerCase() || row.email.endsWith('.invalid')
    || context.workflow.state !== 'received' || context.workflow.revision !== 0
    || context.workflow.events[0]?.actor !== 'intake'
    || !configuredVisitEmailLinks(input.siteUrl, row.id).portal) return { state: 'unavailable' } as const;
  if (row.visit_claim_digest !== null || row.visit_claim_expires_at !== null
    || context.tracking !== undefined || context.arrivalTracking !== undefined) return { state: 'already_recorded' } as const;

  const status = issueTestTracking();
  const claim = issueTestVisitClaim();
  // Preserve the unparsed JSON: schema validation must not discard unknown
  // fields on existing intake or workflow events.
  const nextContext = { ...(input.saved as { intake_context: typeof context }).intake_context, tracking: status.record };
  try {
    const result = await compareAndSave({
      intake_context: nextContext,
      visit_claim_digest: claim.digest,
      visit_claim_expires_at: claim.expiresAt,
    });
    if (result === null) return { state: 'conflict' } as const;
    const committed = rowSchema.safeParse(result);
    if (!committed.success || committed.data.id !== row.id || committed.data.email !== row.email
      || committed.data.visit_claim_digest !== visitClaimDigest(claim.token)
      || Date.parse(committed.data.visit_claim_expires_at ?? '') !== Date.parse(claim.expiresAt)
      || !isDeepStrictEqual((result as { intake_context: unknown }).intake_context, nextContext)) return { state: 'uncertain' } as const;

    const path = verifiedVisitStatusPath({
      reference: row.id, tracking: committed.data.intake_context.tracking,
    }, status.token);
    const claimPath = visitClaimPrefix + row.id + '.' + claim.token;
    const links = path ? configuredVisitEmailLinks(input.siteUrl, row.id, path) : {};
    if (!links.tracking || !isVisitClaimPath(claimPath) || Date.parse(claim.expiresAt) <= Date.now())
      return { state: 'uncertain' } as const;

    // Ephemeral and server-only. Do not return through the HTTP boundary or
    // write these descriptions to logs, the ledger, or the project's JSON.
    return { state: 'prepared', privateNotices: {
      recipient: row.email,
      request: describeVisitEmail('customer_received', links, false),
      claim: describeVisitEmail('customer_account_invite', { claim: new URL(claimPath, input.siteUrl).href }, false),
    } } as const;
  } catch {
    // A lost response could have recorded the digests. Never auto-reissue.
    return { state: 'uncertain' } as const;
  }
}

// Offline claim-only rehearsal. Preserve any status link that was already
// sent to the disposable inbox, and never replace a recorded claim.
async function prepareOperationalClaim(input: {
  reference: string;
  siteUrl: string;
  saved: unknown;
}, mode: 'configured' | 'disposable', compareAndSave: (patch: Pick<InvitationWrite, 'visit_claim_digest' | 'visit_claim_expires_at'>) => Promise<unknown>) {
  const parsed = rowSchema.safeParse(input.saved);
  if (!parsed.success || parsed.data.id !== input.reference) return null;
  const row = parsed.data;
  const { workflow } = row.intake_context;
  if (row.email.endsWith('.invalid') !== (mode === 'disposable') || row.email !== row.email.toLowerCase()
    || workflow.state !== 'received' || workflow.revision !== 0 || workflow.events[0]?.actor !== 'intake'
    || row.visit_claim_digest !== null || row.visit_claim_expires_at !== null) return null;
  const base = mode === 'disposable' ? testVisitEmailLinks(input.siteUrl, undefined, undefined, row.id)
    : configuredVisitEmailLinks(input.siteUrl, row.id);
  if (!base.portal) return null;
  const claim = issueTestVisitClaim();
  const commit = await compareAndSave({ visit_claim_digest: claim.digest, visit_claim_expires_at: claim.expiresAt });
  const saved = rowSchema.safeParse(commit);
  if (!saved.success || saved.data.id !== row.id || saved.data.email !== row.email
    || saved.data.visit_claim_digest !== claim.digest
    || Date.parse(saved.data.visit_claim_expires_at ?? '') !== Date.parse(claim.expiresAt)
    || !isDeepStrictEqual(saved.data.intake_context, row.intake_context)) return null;
  const claimPath = visitClaimPrefix + row.id + '.' + claim.token;
  if (!isVisitClaimPath(claimPath) || Date.parse(claim.expiresAt) <= Date.now()) return null;
  const url = new URL(claimPath, base.portal);
  if (mode === 'disposable') url.searchParams.set(operationalClaimRehearsalQuery, operationalClaimRehearsalValue);
  return { to: row.email, links: { claim: url.href } };
}

export function prepareSimulatedOperationalClaim(input: Parameters<typeof prepareOperationalClaim>[0],
  compareAndSave: Parameters<typeof prepareOperationalClaim>[2]) {
  return prepareOperationalClaim(input, 'disposable', compareAndSave);
}

export function prepareConfiguredOperationalClaim(input: Parameters<typeof prepareOperationalClaim>[0],
  compareAndSave: Parameters<typeof prepareOperationalClaim>[2]) {
  return prepareOperationalClaim(input, 'configured', compareAndSave);
}
