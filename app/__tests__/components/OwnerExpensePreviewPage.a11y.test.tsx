import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import OwnerExpensePreviewPage from '@/app/admin/operations/expenses/page';

const { operator, notFound, from } = vi.hoisted(() => ({
  operator: vi.fn(), from: vi.fn(), notFound: vi.fn(() => { throw new Error('not found'); }),
}));
vi.mock('@/lib/operator-access', () => ({ requireOperator: operator }));
vi.mock('next/navigation', () => ({ notFound }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from }) }));
vi.mock('server-only', () => ({}));
const owner = 'a3c1588b-5199-415d-8651-f0e1ba7eaf1e';

const job = 'b0f1f4e6-8c54-4137-b46e-6d9b2bf8c811';
const params = (query: { job?: string | string[] } = {}) => ({ searchParams: Promise.resolve(query) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('CALMER_OWNER_EXPENSE_PREVIEW_ENABLED', 'true');
  vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'true');
  vi.stubEnv('SKIP_EMAILS', 'true');
  vi.stubEnv('STRIPE_INVOICE_PROVIDER', 'disabled');
  vi.stubEnv('CALMER_REQUEST_PILOT_OWNER_ID', owner);
});
afterEach(() => vi.unstubAllEnvs());

it('hides the preview by default and refuses non-isolated configuration before checking identity', async () => {
  vi.stubEnv('CALMER_OWNER_EXPENSE_PREVIEW_ENABLED', '');
  await expect(OwnerExpensePreviewPage(params())).rejects.toThrow('not found');
  vi.stubEnv('CALMER_OWNER_EXPENSE_PREVIEW_ENABLED', 'true');
  vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'false');
  await expect(OwnerExpensePreviewPage(params())).rejects.toThrow('not found');
  expect(operator).not.toHaveBeenCalled();
});

it('requires the configured owner even among operators', async () => {
  operator.mockResolvedValueOnce({ id: 'another operator' }).mockResolvedValueOnce({ id: owner });
  await expect(OwnerExpensePreviewPage(params())).rejects.toThrow('not found');
  await expect(OwnerExpensePreviewPage(params())).resolves.toMatchObject({ type: 'section' });
});

it('reads only the exact scoped job ID, after owner authorization', async () => {
  operator.mockResolvedValueOnce({ id: 'another operator' }).mockResolvedValue({ id: owner });
  const db = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValueOnce({ data: { id: job } }).mockResolvedValueOnce({ data: null }) };
  from.mockReturnValue(db);
  await expect(OwnerExpensePreviewPage(params({ job }))).rejects.toThrow('not found');
  await expect(OwnerExpensePreviewPage(params({ job: [job, job] }))).rejects.toThrow('not found');
  expect(from).not.toHaveBeenCalled();
  const page = await OwnerExpensePreviewPage(params({ job }));
  expect(from).toHaveBeenCalledExactlyOnceWith('projects');
  expect(db.select).toHaveBeenCalledExactlyOnceWith('id');
  expect(db.eq.mock.calls).toEqual([['id', job], ['service', 'visit-request'], ['status', 'submitted'],
    ['intake_context->>requestMode', 'operational_visit_v1']]);
  expect(page.props.children[1].props.linkedJob).toBe(job);
  await expect(OwnerExpensePreviewPage(params({ job }))).rejects.toThrow('not found');
});
