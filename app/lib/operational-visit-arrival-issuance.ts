import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { projectOperationalVisitArrival } from '@/lib/operational-visit-arrival';
import { operationalClockRow } from '@/lib/operational-visit-clock';
import { describeVisitEmail, renderVisitEmail, testVisitEmailLinks } from '@/lib/visit-email-content';
import { activeVisitTracking, issueTestTracking, verifiedVisitTrackingPath } from '@/lib/visit-tracking';
import type { DurableTransactionalEmail } from '@/lib/transactional-email-service';
import { workflowSchema } from '@/lib/visit-workflow';

import { prepareConfiguredVisitNotice } from '@/lib/visit-notifications';
import { projectOperationalSignedInVisitClock } from '@/lib/operational-signed-in-visit-clock';
import { readVisitEmailLedgerStatus } from '@/lib/visit-lifecycle-delivery';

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

type LedgerRead = Parameters<typeof readVisitEmailLedgerStatus>[3];

export function operationalArrivalDeliveryScope(raw: unknown, reference: string, ownerId: string, now: number) {
  const parsed = rowSchema.safeParse(raw);
  if (!parsed.success || parsed.data.id !== reference || parsed.data.user_id === ownerId) return null;
  const row = parsed.data;
  const context = row.intake_context;
  const workflow = workflowSchema.safeParse(context.workflow);
  if (!workflow.success || workflow.data.state !== 'in_progress' || workflow.data.endedAt !== undefined
    || context.operationalHostedCardTestFixture === true || context.operationalOrdinaryCardTestEligible === true
    || context.trackingRevokedAt !== undefined) return null;
  const arrival = projectOperationalSignedInVisitClock(context, row, row.user_id, ownerId, now, { arrivalOnly: true });
  const email = row.email.trim().toLowerCase();
  if (!arrival || !['arrived', 'with_customer', 'paused'].includes(arrival.status) || email.endsWith('.invalid')) return null;
  return { row, revision: workflow.data.revision, email };
}

type DeliveryScope = NonNullable<ReturnType<typeof operationalArrivalDeliveryScope>>;
const arrivalEmailKey = (reference: string) => 'visit-v2:' + reference + ':metered_arrived:customer';
const arrivalSubject = describeVisitEmail('customer_metered_arrived', {}, false).title;

export async function readOperationalArrivalDelivery(scope: DeliveryScope, verifiedEmail: string, readLedger: LedgerRead, now: number) {
  if (verifiedEmail !== scope.email) return 'needs_review';
  const recorded = await readVisitEmailLedgerStatus(scope.email, arrivalEmailKey(scope.row.id), arrivalSubject, readLedger);
  const hasDigest = Object.prototype.hasOwnProperty.call(scope.row.intake_context, 'arrivalTracking');
  if (recorded === 'already_accepted' && hasDigest && activeVisitTracking(scope.row.intake_context.arrivalTracking, now)) {
    return 'already_accepted';
  }
  return recorded === 'missing' && !hasDigest ? 'ready' : 'needs_review';
}

/** Owner-confirmed handoff only. Raw token lives only in memory between the
 * existing capability helper and the transport; storage holds its digest. */
export async function deliverOperationalArrivalLink(scope: DeliveryScope, input: {
  ownerId: string; origin: string; revision: number; verifiedEmail: string;
}, ports: {
  enabled: () => boolean;
  readLedger: LedgerRead;
  compareAndSave: Ports['compareAndSave'];
  verifyCurrent: (committed: Row) => Promise<boolean>;
  send: Ports['takeCustody'];
}) {
  if (!ports.enabled() || input.revision !== scope.revision) return 'needs_review';
  const current = await readOperationalArrivalDelivery(scope, input.verifiedEmail, ports.readLedger, Date.now());
  if (current !== 'ready') return current;
  if (!ports.enabled()) return 'needs_review';

  const issued = issueTestTracking();
  const next: Row['intake_context'] = { ...scope.row.intake_context, arrivalTracking: issued.record };
  const plan = prepareConfiguredVisitNotice({ reference: scope.row.id, event: 'metered_arrived',
    trackingCapability: { token: issued.token, tracking: next.tracking, arrivalTracking: issued.record },
  }, input.origin)?.[0];
  if (!plan || !('tracking' in plan.links) || !plan.links.tracking || plan.operationKey !== arrivalEmailKey(scope.row.id)) return 'needs_review';
  try {
    const body = await renderVisitEmail(plan.template, plan.links, false);
    if (!ports.enabled()) return 'needs_review';
    const saved = await ports.compareAndSave(scope.row, next);
    const committed = operationalArrivalDeliveryScope(saved, scope.row.id, input.ownerId, Date.now());
    if (!committed || committed.revision !== scope.revision || committed.email !== scope.email
      || committed.row.user_id !== scope.row.user_id || committed.row.visit_scheduled_start !== scope.row.visit_scheduled_start
      || committed.row.visit_scheduled_end !== scope.row.visit_scheduled_end
      || !isDeepStrictEqual(committed.row.intake_context, next)
      || !await ports.verifyCurrent(committed.row) || !ports.enabled()
      || !verifiedVisitTrackingPath({ reference: committed.row.id, tracking: committed.row.intake_context.tracking,
        arrivalTracking: committed.row.intake_context.arrivalTracking }, issued.token, 'arrival')) return 'needs_review';
    const id = await ports.send({ ...body, to: scope.email, projectId: scope.row.id, operationKey: plan.operationKey,
      domainReference: plan.operationKey, redactProviderFailure: true });
    if (!id || !z.uuid().safeParse(id).success) return 'needs_review';
    const confirmed = await readVisitEmailLedgerStatus(scope.email, plan.operationKey, body.subject, async key => {
      const rows = await ports.readLedger(key);
      return rows.length === 1 && rows[0].provider_reference === id ? rows : [];
    });
    return confirmed === 'already_accepted' ? 'accepted' : 'needs_review';
  } catch { return 'needs_review'; }
}
