import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import OwnerExpensePreviewPage from '@/app/admin/operations/expenses/page';

const { operator, notFound } = vi.hoisted(() => ({
  operator: vi.fn(), notFound: vi.fn(() => { throw new Error('not found'); }),
}));
vi.mock('@/lib/operator-access', () => ({ requireOperator: operator }));
vi.mock('next/navigation', () => ({ notFound }));
vi.mock('server-only', () => ({}));
const owner = 'a3c1588b-5199-415d-8651-f0e1ba7eaf1e';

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
  await expect(OwnerExpensePreviewPage()).rejects.toThrow('not found');
  vi.stubEnv('CALMER_OWNER_EXPENSE_PREVIEW_ENABLED', 'true');
  vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'false');
  await expect(OwnerExpensePreviewPage()).rejects.toThrow('not found');
  expect(operator).not.toHaveBeenCalled();
});

it('requires the configured owner even among operators', async () => {
  operator.mockResolvedValueOnce({ id: 'another operator' }).mockResolvedValueOnce({ id: owner });
  await expect(OwnerExpensePreviewPage()).rejects.toThrow('not found');
  await expect(OwnerExpensePreviewPage()).resolves.toMatchObject({ type: 'section' });
});
