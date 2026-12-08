import { z } from 'zod';
import {
  decideVisitWorkExtension, prepareVisitWorkExtension, visitWorkExtensionDecisionInput,
} from '@/lib/visit-work-extension';

const revision = z.number().int().nonnegative();
const actionInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('propose'), revision, nextWorkCapMinutes: z.number().int().positive() }).strict(),
  visitWorkExtensionDecisionInput.extend({ action: z.literal('decide'), revision }).strict(),
]);
export const existingVisitWorkExtensionInput = actionInput;

type Snapshot = Parameters<typeof prepareVisitWorkExtension>[0];
type Offer = NonNullable<ReturnType<typeof prepareVisitWorkExtension>>;
type Decision = ReturnType<typeof decideVisitWorkExtension>;
type Pending = { offer: Offer; revision: number; decision: Decision };

const readPending = z.object({ offer: z.unknown(), revision, decision: z.null() });

export function currentExistingVisitWorkExtension(snapshot: Snapshot, liveRevision: number) {
  const entry = readPending.safeParse(snapshot.context.protectedWorkExtension);
  if (!entry.success || entry.data.revision > liveRevision) return null;
  const prior = z.object({ proposalId: z.uuid(), approvalRevision: z.number().int().positive() }).safeParse(entry.data.offer);
  if (!prior.success) return null;
  const verified = decideVisitWorkExtension(snapshot, snapshot.userId, entry.data.offer, { ...prior.data, decision: 'accept' });
  if (!verified) return null;
  return {
    proposalId: verified.proposalId, approvalRevision: verified.approvalRevision,
    previousWorkCapMinutes: verified.previousWorkCapMinutes, nextWorkCapMinutes: verified.nextWorkCapMinutes,
    extraMaximumCents: verified.extraMaximumCents, revision: liveRevision,
  };
}

export function planExistingVisitWorkExtension(snapshot: Snapshot, input: z.infer<typeof actionInput>,
  session: { role: 'owner' | 'customer'; userId: string }, proposalId: string) {
  const workflow = z.object({ state: z.literal('accepted'), revision }).passthrough().safeParse(snapshot.context.workflow);
  if (!workflow.success || workflow.data.revision !== input.revision) return null;
  const nextRevision = input.revision + 1;
  let entry: Pending;
  if (input.action === 'propose') {
    // Never overwrite accepted assent. An expired or declined proposal may be replaced.
    const prior = z.object({ decision: z.object({ decision: z.string() }).nullable() }).safeParse(snapshot.context.protectedWorkExtension);
    if (session.role !== 'owner' || prior.data?.decision?.decision === 'accept'
      || currentExistingVisitWorkExtension(snapshot, input.revision)) return null;
    const offer = prepareVisitWorkExtension(snapshot, proposalId, input.nextWorkCapMinutes);
    if (!offer) return null;
    entry = { offer, revision: nextRevision, decision: null };
  } else {
    if (session.role !== 'customer' || !currentExistingVisitWorkExtension(snapshot, input.revision)) return null;
    const saved = readPending.safeParse(snapshot.context.protectedWorkExtension);
    if (!saved.success) return null;
    const decision = decideVisitWorkExtension(snapshot, session.userId, saved.data.offer, {
      proposalId: input.proposalId, approvalRevision: input.approvalRevision, decision: input.decision,
    });
    if (!decision) return null;
    const offer = prepareVisitWorkExtension(snapshot, input.proposalId, decision.nextWorkCapMinutes);
    if (!offer) return null;
    entry = { offer: { ...offer, proposedAt: decision.proposedAt }, revision: nextRevision, decision };
  }
  return {
    context: { ...snapshot.context, workflow: { ...workflow.data, revision: nextRevision }, protectedWorkExtension: entry },
    entry, revision: nextRevision,
  };
}
