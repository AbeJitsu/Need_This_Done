import 'server-only';
import { z } from 'zod';
import { activeVisitTracking, issueTestTracking, verifiedVisitStatusPath } from '@/lib/visit-tracking';
import { workflowSchema } from '@/lib/visit-workflow';

const rowSchema = z.object({
  reference: z.uuid(),
  ownerId: z.uuid(),
  email: z.string().email(),
  rowVersion: z.string().min(1),
  context: z.object({
    kind: z.literal('visit_request'),
    workflow: workflowSchema.extend({ events: workflowSchema.shape.events.element.passthrough().array() }).passthrough(),
    tracking: z.unknown().optional(),
    arrivalTracking: z.unknown().optional(),
    billingArrivalClaim: z.unknown().optional(),
  }).passthrough(),
});
type Row = z.infer<typeof rowSchema>;

// This boundary can be reused after launch review. Its caller authenticates
// the linked account and atomically compares the entire loaded row snapshot.
// A replacement capability is returned only on verified committed readback.
export async function renewLinkedVisitStatus(input: {
  reference: string;
  verifiedAccount: { id: string; email: string };
  saved: unknown;
  preserveVisitRevision?: boolean;
}, compareAndSave: (before: Row, nextContext: Row['context']) => Promise<unknown>) {
  const match = (row: Row) => row.reference === input.reference
    && row.ownerId === input.verifiedAccount.id && row.email === input.verifiedAccount.email;
  const saved = rowSchema.safeParse(input.saved);
  if (!saved.success || !match(saved.data)) return { state: 'unavailable' } as const;
  const row = saved.data;
  if (activeVisitTracking(row.context.tracking)) return { state: 'still_active' } as const;
  if (row.context.billingArrivalClaim !== undefined) return { state: 'busy' } as const;
  // Ordinary status capabilities are unrelated to a saved quote, meter or
  // payment approval. The full row CAS protects rotation without changing
  // that workflow revision. Preserve the legacy rehearsal contract by default.
  const revision = row.context.workflow.revision + (input.preserveVisitRevision ? 0 : 1);
  if (!Number.isSafeInteger(revision)) return { state: 'uncertain' } as const;
  const issued = issueTestTracking();
  try {
    const result = await compareAndSave(row, {
      ...row.context, tracking: issued.record, workflow: { ...row.context.workflow, revision },
    });
    if (result === null) return { state: 'conflict' } as const;
    const committed = rowSchema.safeParse(result);
    if (!committed.success || !match(committed.data)
      || committed.data.context.workflow.revision !== revision) return { state: 'uncertain' } as const;
    const tracking = committed.data.context.tracking;
    const expiresAt = issued.record.expiresAt;
    if (!tracking || typeof tracking !== 'object' || !('expiresAt' in tracking) || tracking.expiresAt !== expiresAt)
      return { state: 'uncertain' } as const;
    const trackingPath = verifiedVisitStatusPath({
      reference: row.reference, tracking, arrivalTracking: committed.data.context.arrivalTracking,
    }, issued.token);
    return trackingPath ? { state: 'renewed', trackingPath, expiresAt } as const : { state: 'uncertain' } as const;
  } catch {
    // A lost response may have saved a digest. Do not send a link or retry automatically.
    return { state: 'uncertain' } as const;
  }
}
