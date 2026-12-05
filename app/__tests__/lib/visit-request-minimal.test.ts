import { describe, expect, it } from 'vitest';
import { buildVisitRequestContext, meteredVisitRequestSchema, requestOnlyVisitRequestSchema } from '@/lib/visit-request';

const request = {
  requestId: '00000000-0000-4000-8000-000000000002', categories: ['home'], goals: 'Organize an example shelf.',
  minutes: 30, date: '', block: 'Flexible', participation: 'Flexible', zip: '34442',
  name: 'Sample visitor', email: 'SAMPLE@EXAMPLE.INVALID',
};

describe('request-only contact fields', () => {
  it('accepts a name, email and ZIP and does not save additional contact data', () => {
    const result = requestOnlyVisitRequestSchema.parse(request);
    expect(result.email).toBe('sample@example.invalid');
    expect(buildVisitRequestContext(result, true)).toMatchObject({
      serviceZip: '34442', serviceAddress: null, phone: null, smsConsent: false, estimatedLaborCents: 3000,
    });
  });

  it.each([{ serviceAddress: '' }, { phone: '' }, { smsConsent: false }, { card: 'unused' }])(
    'rejects extra contact or billing fields: %j', extra => {
      expect(requestOnlyVisitRequestSchema.safeParse({ ...request, ...extra }).success).toBe(false);
    },
  );

  it('does not change the existing full metered rehearsal schema', () => {
    expect(meteredVisitRequestSchema.safeParse({ ...request, phone: '', smsConsent: false, serviceAddress: '12 Example Lane' }).success).toBe(true);
  });
});
