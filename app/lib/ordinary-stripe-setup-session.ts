import 'server-only';

import { z } from 'zod';

const session = z.object({
  id: z.string().regex(/^cs_(?:test|live)_[A-Za-z0-9]{1,240}$/),
  object: z.literal('checkout.session'), livemode: z.boolean(), mode: z.literal('setup'),
  status: z.enum(['open', 'complete', 'expired']), payment_status: z.enum(['unpaid', 'no_payment_required']),
  amount_total: z.union([z.null(), z.literal(0)]), payment_intent: z.null(),
  client_reference_id: z.uuid(), customer: z.string().regex(/^cus_[A-Za-z0-9]+$/),
  setup_intent: z.string().regex(/^seti_[A-Za-z0-9]+$/).nullable(),
  metadata: z.record(z.string(), z.string()), url: z.string().nullable(),
});

type SetupPlan = { parameters: { customer: string; client_reference_id: string; metadata: Record<string, string> } };

/** Compare trusted Checkout retrievals; browser return parameters are not evidence. */
export function readOrdinarySetupSession(raw: unknown, plan: SetupPlan, mode: 'test' | 'live', expectedId?: string) {
  const parsed = session.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;
  const tags = plan.parameters.metadata;
  if (data.livemode !== (mode === 'live') || !data.id.startsWith(mode === 'live' ? 'cs_live_' : 'cs_test_')
    || (expectedId !== undefined && data.id !== expectedId) || data.customer !== plan.parameters.customer
    || data.client_reference_id !== plan.parameters.client_reference_id
    || Object.keys(tags).length !== Object.keys(data.metadata).length
    || !Object.entries(tags).every(([key, value]) => Object.prototype.hasOwnProperty.call(data.metadata, key) && data.metadata[key] === value)) return null;
  return data;
}
