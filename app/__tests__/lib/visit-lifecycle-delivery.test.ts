import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { currentProtectedVisitDeliveryNotice, protectedVisitNoticePatch } from '@/lib/protected-visit-notice-intents';
import { prepareVisitLifecycleDelivery } from '@/lib/visit-lifecycle-delivery';

vi.mock('server-only', () => ({}));

const reference = 'abcdefab-1234-4123-8123-abcdefabcdef';
const siteUrl = 'https://needthisdone.com';
const recipient = 'customer@example.invalid';
const operationKey = 'visit-v2:' + reference + ':5:replacement_offered:customer';
const input = {
  reference,
  revision: 5,
  savedContext: {
    workflow: { revision: 5 },
    ...protectedVisitNoticePatch(undefined, 'replacement_offered', 5),
  },
  savedCustomerEmail: recipient,
  verifiedLinkedEmail: 'Customer@example.invalid',
};

describe('saved lifecycle email handoff', () => {
  it('prepares a revision-keyed payload to the verified account with an exact sign-in destination', async () => {
    const readOperations = vi.fn().mockResolvedValue([]);
    const result = await prepareVisitLifecycleDelivery(input, { siteUrl, readOperations });
    expect(readOperations).toHaveBeenCalledTimes(1);
    expect(readOperations).toHaveBeenCalledWith(operationKey);
    expect(result).toMatchObject({ outcome: 'prepared', email: {
      to: recipient, operationKey, domainReference: operationKey,
      subject: 'A new time is available for your visit',
    } });
    if (result.outcome !== 'prepared') throw Error('Expected a prepared email');
    expect(result.email.html).toContain(siteUrl + '/my-visits?visit=' + reference);
    expect(result.email.html).not.toContain('/visit#');
  });

  it.each(['quote_ready', 'booked', 'rescheduled', 'canceled', 'depart', 'arrive', 'no_answer'] as const)(
    'keeps %s linked to the exact appointment through sign-in', async event => {
      const result = await prepareVisitLifecycleDelivery({
        ...input, savedContext: { workflow: { revision: 5 }, ...protectedVisitNoticePatch(undefined, event, 5) },
      }, { siteUrl, readOperations: vi.fn().mockResolvedValue([]) });
      if (result.outcome !== 'prepared') throw Error('Expected a prepared email');
      for (const field of ['html', 'text'] as const) {
        expect(result.email[field]).toContain(siteUrl + '/my-visits?visit=' + reference);
        expect(result.email[field]).not.toMatch(/\/visit(?:\/claim)?#|\/my-visits#visit-/);
      }
    },
  );

  it('prepares an ordinary checkout feedback email pointing to the exact signed-in receipt', async () => {
    const checkout = {
      ...input,
      savedContext: { workflow: { revision: 5 }, ...protectedVisitNoticePatch(undefined, 'checkout', 5) },
    };
    const result = await prepareVisitLifecycleDelivery(checkout, { siteUrl, readOperations: vi.fn().mockResolvedValue([]) });
    if (result.outcome !== 'prepared') throw Error('Expected a prepared email');
    for (const field of ['html', 'text'] as const) {
      expect(result.email[field]).toContain(siteUrl + '/my-visits?receipt=' + reference);
      expect(result.email[field]).not.toMatch(/\/visit(?:\/claim)?#|\/my-visits#visit-/);
    }
  });

  it('keeps only a completed checkout eligible across later unstaged revisions', () => {
    const checkout = protectedVisitNoticePatch({}, 'checkout', 5);
    const workflow = { state: 'completed', revision: 6 };
    expect(currentProtectedVisitDeliveryNotice({ ...checkout, workflow })).toMatchObject({ event: 'checkout', revision: 5 });
    expect(currentProtectedVisitDeliveryNotice({ ...checkout, workflow: { ...workflow, state: 'accepted' } })).toBeNull();
    expect(currentProtectedVisitDeliveryNotice({ ...protectedVisitNoticePatch({}, 'quote_ready', 5), workflow })).toBeNull();
    expect(currentProtectedVisitDeliveryNotice({
      ...protectedVisitNoticePatch(checkout, 'canceled', 6), workflow,
    })).toMatchObject({ event: 'canceled', revision: 6 });
  });

  it('fails closed before reading the ledger if disabled, mismatched or stale', async () => {
    const readOperations = vi.fn();
    expect(await prepareVisitLifecycleDelivery(input, { siteUrl })).toEqual({ outcome: 'disabled' });
    expect(await prepareVisitLifecycleDelivery(input, { siteUrl: 'http://localhost:3000', readOperations })).toEqual({ outcome: 'disabled' });
    expect(await prepareVisitLifecycleDelivery({ ...input, revision: 4 }, { siteUrl, readOperations })).toEqual({ outcome: 'needs_review' });
    expect(await prepareVisitLifecycleDelivery({ ...input, verifiedLinkedEmail: 'other@example.invalid' }, { siteUrl, readOperations })).toEqual({ outcome: 'needs_review' });
    expect(readOperations).not.toHaveBeenCalled();
  });

  it('recognizes accepted evidence only when tied to the exact event and intended recipient', async () => {
    const operation = {
      idempotency_key: operationKey, status: 'succeeded', provider_reference: 'accepted-id',
      request_metadata: {
        domain_reference: operationKey,
        recipient_hash: createHash('sha256').update(recipient).digest('hex'),
        subject: 'A new time is available for your visit',
      },
    };
    const readOperations = vi.fn().mockResolvedValueOnce([operation])
      .mockResolvedValueOnce([{ ...operation, status: 'failed_retryable' }])
      .mockResolvedValueOnce([{ ...operation, request_metadata: { ...operation.request_metadata, recipient_hash: 'wrong' } }])
      .mockResolvedValueOnce([operation, operation])
      .mockRejectedValueOnce(new Error('unavailable'));
    const options = { siteUrl, readOperations };
    expect(await prepareVisitLifecycleDelivery(input, options)).toEqual({ outcome: 'already_accepted', operationKey });
    for (let i = 0; i < 4; i += 1) {
      expect(await prepareVisitLifecycleDelivery(input, options)).toEqual({ outcome: 'needs_review' });
    }
  });
});
