import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { operationalVisitAccessSettings, operationalVisitMode } from '@/lib/operational-visit-access';
import { workflowSchema } from '@/lib/visit-workflow';

export function operationalGuestLinkRevocationSettings(env = process.env) {
  return env.CALMER_OPERATIONAL_GUEST_LINK_REVOCATION_ENABLED === 'true' ? operationalVisitAccessSettings(env) : null;
}

const scopedRow = z.object({
  id: z.uuid(), user_id: z.uuid().nullable(), email: z.email(), updated_at: z.iso.datetime({ offset: true }),
  intake_context: z.record(z.string(), z.unknown()),
});

export function readOwnerGuestLinkRevocation(raw: unknown, reference: string, ownerId: string) {
  const saved = scopedRow.safeParse(raw);
  if (!saved.success || saved.data.id !== reference || saved.data.user_id === ownerId) return null;
  const row = saved.data;
  const context = row.intake_context;
  if (context.kind !== 'visit_request' || context.requestMode !== operationalVisitMode
    || context.operationalHostedCardTestFixture === true || context.operationalOrdinaryCardTestEligible === true
    || context.billingArrivalClaim !== undefined || !workflowSchema.safeParse(context.workflow).success) return null;
  if (context.tracking == null && context.arrivalTracking == null) return null;

  // Pin the decision to these links. An old owner screen may not remove a
  // replacement created later, even when the visit's workflow is unchanged.
  const snapshot = createHash('sha256').update(JSON.stringify([
    row.id, row.user_id, row.updated_at, context.tracking ?? null, context.arrivalTracking ?? null,
  ])).digest('hex');
  return { row, snapshot };
}
