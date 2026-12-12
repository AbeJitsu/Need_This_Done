import { describe, expect, it, vi } from 'vitest';
import { renewLinkedVisitStatus } from '@/lib/visit-status-renewal';
import { issueTestTracking, verifiedVisitTrackingScope } from '@/lib/visit-tracking';

vi.mock('server-only', () => ({}));

const reference = '00000000-0000-4000-8000-000000000001';
const verifiedAccount = { id: '00000000-0000-4000-8000-000000000002', email: 'visit@example.invalid' };
const arrival = issueTestTracking();
const expired = issueTestTracking(new Date(0));
const saved = {
  reference, ownerId: verifiedAccount.id, email: verifiedAccount.email, rowVersion: 'v1',
  context: { kind: 'visit_request', workflow: { revision: 5, state: 'received', events: [{ state: 'received', at: '2026-12-08', actor: 'intake', retained: true }], preserved: true },
    tracking: expired.record, arrivalTracking: arrival.record, protectedValue: { count: 1 } },
};

describe('linked customer status renewal', () => {
  it('releases only the matching saved status link and preserves separate arrival scope', async () => {
    let committedContext: { tracking: unknown; arrivalTracking?: unknown } | undefined;
    const result = await renewLinkedVisitStatus({ reference, verifiedAccount, saved }, async (before, context) => {
      expect(before).toEqual(saved);
      expect(context).toMatchObject({ workflow: { revision: 6, preserved: true, events: [{ retained: true }] },
        arrivalTracking: arrival.record, protectedValue: { count: 1 } });
      committedContext = { tracking: context.tracking, arrivalTracking: context.arrivalTracking };
      return { ...before, rowVersion: 'v2', context };
    });
    expect(result.state).toBe('renewed');
    if (result.state !== 'renewed') throw new Error('Expected a verified link');
    expect(result.trackingPath).toMatch(new RegExp('^/visit#' + reference + '\\.[A-Za-z0-9_-]{43}$'));
    expect(verifiedVisitTrackingScope(saved.context, result.trackingPath.split('.')[1])).toBeNull();
    if (!committedContext) throw new Error('Expected committed context');
    expect(verifiedVisitTrackingScope(committedContext, result.trackingPath.split('.')[1])).toBe('status');
    expect(verifiedVisitTrackingScope(saved.context, arrival.token)).toBe('arrival');
  });
  it('rotates the status capability without changing an ordinary payment or clock revision', async () => {
    const context = { ...saved.context, operationalPayment: { verified: true }, operationalVisitClock: { events: [] } };
    const renew = await renewLinkedVisitStatus({ reference, verifiedAccount, saved: { ...saved, context },
      preserveVisitRevision: true }, async (before, next) => {
      expect(next).toEqual({ ...context, tracking: expect.any(Object) });
      expect(before.context.tracking).toEqual(expired.record);
      return { ...before, rowVersion: 'v2', context: next };
    });
    expect(renew.state).toBe('renewed');
  });
  it('returns no capability for wrong accounts, active status or arrival in flight', async () => {
    const save = vi.fn();
    const input = { reference, verifiedAccount, saved };
    await expect(renewLinkedVisitStatus({ ...input, verifiedAccount: { ...verifiedAccount, email: 'other@example.invalid' } }, save))
      .resolves.toEqual({ state: 'unavailable' });
    await expect(renewLinkedVisitStatus({ ...input, saved: { ...saved, context: { ...saved.context,
      tracking: issueTestTracking().record } } }, save)).resolves.toEqual({ state: 'still_active' });
    await expect(renewLinkedVisitStatus({ ...input, saved: { ...saved, context: { ...saved.context,
      billingArrivalClaim: { active: true } } } }, save)).resolves.toEqual({ state: 'busy' });
    expect(save).not.toHaveBeenCalled();
  });
  it('withholds the link when another edit wins, the adapter fails or readback mismatches', async () => {
    const input = { reference, verifiedAccount, saved };
    await expect(renewLinkedVisitStatus(input, async () => null)).resolves.toEqual({ state: 'conflict' });
    await expect(renewLinkedVisitStatus(input, async () => { throw new Error('Lost write acknowledgement'); }))
      .resolves.toEqual({ state: 'uncertain' });
    await expect(renewLinkedVisitStatus(input, async (before, context) => ({ ...before, context: {
      ...context, tracking: { ...context.tracking as typeof expired.record, digest: expired.record.digest },
    } }))).resolves.toEqual({ state: 'uncertain' });
  });
});
