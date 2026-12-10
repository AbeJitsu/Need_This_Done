import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from }) }));

import { readOwnerCanceledVisits } from '@/lib/owner-canceled-visits';
import { protectedVisitNoticePatch } from '@/lib/protected-visit-notice-intents';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';

const owner = '00000000-0000-4000-8000-000000000001';
const reference = '00000000-0000-4000-8000-000000000002';
const at = '2026-12-09T23:21:00Z';
const visit = {
  id: reference, name: 'Sample Client', email: 'not-projected@example.invalid',
  workflow: { state: 'canceled', revision: 5, events: [{ state: 'canceled', at, actor: owner }] },
  ...protectedVisitNoticePatch({}, 'canceled', 5),
};
const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(), limit: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  for (const [key, value] of Object.entries({
    CALMER_OPERATIONAL_VISIT_OWNER_INBOX_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_CHANGE_ENABLED: 'true',
    CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED: 'true', STRIPE_INVOICE_PROVIDER: 'disabled',
    CALMER_REQUEST_PILOT_OWNER_ID: owner, NEXT_PUBLIC_SITE_URL: 'https://preview.example.invalid',
    SKIP_CACHE: 'false', REDIS_URL: 'mock-only', ENV_TARGET: 'cloud',
    VERCEL_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
  })) vi.stubEnv(key, value);
  from.mockReturnValue(query);
  query.limit.mockResolvedValue({ data: [visit] });
});
afterEach(() => vi.unstubAllEnvs());

it('reads only the owner’s linked workflow for released slots and returns minimal display data', async () => {
  expect(await readOwnerCanceledVisits(owner)).toEqual({
    outcome: 'ready', visits: [{ reference, name: 'Sample Client', canceledAt: at }],
  });
  expect(query.eq.mock.calls).toEqual([
    ['service', 'visit-request'], ['status', 'submitted'], ['intake_context->>requestMode', 'operational_visit_v1'],
    ['intake_context->workflow->>state', 'canceled'],
  ]);
  expect(query.is.mock.calls).toEqual([
    ['visit_scheduled_start', null], ['visit_scheduled_end', null], ['visit_change_request', null],
  ]);
  expect(query.limit).toHaveBeenCalledWith(25);
});

it('does not query for the wrong owner or for a disabled inbox', async () => {
  expect(await readOwnerCanceledVisits(reference)).toEqual({ outcome: 'disabled' });
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_OWNER_INBOX_ENABLED', 'false');
  expect(await readOwnerCanceledVisits(owner)).toEqual({ outcome: 'disabled' });
  expect(from).not.toHaveBeenCalled();
});

it('omits unmatched saved evidence and distinguishes a failed query from an empty history', async () => {
  query.limit.mockResolvedValueOnce({ data: [
    { ...visit, workflow: { ...visit.workflow, revision: 6 } },
    { ...visit, workflow: { ...visit.workflow, events: [{ state: 'canceled', at, actor: reference }] } },
    { ...visit, workflow: { ...visit.workflow, state: 'accepted' } },
  ] });
  expect(await readOwnerCanceledVisits(owner)).toEqual({ outcome: 'ready', visits: [] });
  query.limit.mockRejectedValueOnce(new Error('read failed'));
  expect(await readOwnerCanceledVisits(owner)).toEqual({ outcome: 'unavailable' });
});
