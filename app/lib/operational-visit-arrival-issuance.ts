import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { projectOperationalVisitArrival } from '@/lib/operational-visit-arrival';
import { operationalClockRow } from '@/lib/operational-visit-clock';
import { renderVisitEmail, testVisitEmailLinks } from '@/lib/visit-email-content';
import { issueTestTracking, verifiedVisitTrackingPath } from '@/lib/visit-tracking';
import type { DurableTransactionalEmail } from '@/lib/transactional-email-service';
import { workflowSchema } from '@/lib/visit-workflow';

export const operationalArrivalIssuanceFields = 'id,user_id,updated_at,intake_context,visit_scheduled_start,visit_scheduled_end,visit_change_request,email';

const rowSchema = operationalClockRow.extend({ email: z.email() });
type Row = z.infer<typeof rowSchema>;
type Ports = {
  /** A configured sink must be ready to take custody before minting. */
  takeCustody: (message: DurableTransactionalEmail) => Promise<string | null>;
  compareAndSave: (previous: Row, next: Row['intake_context']) => Promise<unknown>;
};

export async function simulateOperationalArrivalIssuance(input: {
  reference: string;
  saved: unknown;
  verifiedAccountEmail: string;
  siteUrl: string;
  now: number;
}, ports: Ports | null) {
  // This adapter is fake-only. Never spend a clean row on a disabled sink.
  if (!ports) return 'disabled';
  const parsed = rowSchema.safeParse(input.saved);
  if (!parsed.success || !Number.isSafeInteger(input.now) || !Number.isFinite(new Date(input.now).getTime())) return 'unavailable';
  const row = parsed.data;
  const context = row.intake_context;
  const to = row.email.toLowerCase();
  const workflow = workflowSchema.safeParse(context.workflow);
  if (input.reference !== row.id || !to.endsWith('.invalid') || to !== input.verifiedAccountEmail.trim().toLowerCase()
    || !testVisitEmailLinks(input.siteUrl, undefined, undefined, row.id).portal
    || context.kind !== 'visit_request' || context.requestMode !== operationalVisitMode
    || !workflow.success || workflow.data.state !== 'in_progress'
    || !projectOperationalVisitArrival(context, row, workflow.data.state, input.now)) return 'unavailable';
  // A previous uncertain handoff is not a reason to rotate the capability.
  if (context.arrivalTracking !== undefined) return 'already_recorded';

  const issued = issueTestTracking(new Date(input.now));
  const next = { ...context, arrivalTracking: issued.record };
  const candidate = verifiedVisitTrackingPath({
    reference: row.id, tracking: context.tracking, arrivalTracking: issued.record,
  }, issued.token, 'arrival', input.now);
  const links = candidate ? testVisitEmailLinks(input.siteUrl, candidate, undefined, row.id) : {};
  if (!links.tracking) return 'unavailable';

  try {
    // Prepare the existing template before mutating the visit. After CAS
    // only a matching readback may transfer the raw link to the fake sink.
    const body = await renderVisitEmail('customer_metered_arrived', links, true);
    const saved = await ports.compareAndSave(row, next);
    if (saved === null) return 'conflict';
    const committed = rowSchema.safeParse(saved);
    if (!committed.success || committed.data.id !== row.id || committed.data.user_id !== row.user_id
      || committed.data.email !== row.email || committed.data.visit_scheduled_start !== row.visit_scheduled_start
      || committed.data.visit_scheduled_end !== row.visit_scheduled_end
      || !isDeepStrictEqual(committed.data.intake_context, next)
      || verifiedVisitTrackingPath({
        reference: row.id, tracking: committed.data.intake_context.tracking,
        arrivalTracking: committed.data.intake_context.arrivalTracking,
      }, issued.token, 'arrival', input.now) !== candidate) return 'needs_review';

    const key = 'visit-v2-ordinary-arrival-offline:' + row.id + ':' + workflow.data.revision + ':customer';
    const accepted = await ports.takeCustody({ ...body, to, projectId: row.id, operationKey: key, domainReference: key });
    return accepted === 'fake-resend-' + key ? 'simulated' : 'needs_review';
  } catch {
    // A lost response may already have committed. No automatic rotation.
    return 'needs_review';
  }
}
