import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const dependencies = vi.hoisted(() => ({ from: vi.fn(), settings: vi.fn(), requireOperator: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('Not found'); } }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: dependencies.from }) }));
vi.mock('@/lib/general-inquiries', () => ({ generalInquirySettings: dependencies.settings }));
vi.mock('@/lib/operator-access', () => ({ requireOperator: dependencies.requireOperator }));

import OwnerGeneralInquiries from '@/app/admin/operations/inquiries/page';

const table = { select: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: vi.fn() };
beforeEach(() => {
  vi.clearAllMocks();
  dependencies.settings.mockReturnValue({ ownerId: 'owner' });
  dependencies.requireOperator.mockResolvedValue({ id: 'owner' });
  dependencies.from.mockReturnValue(table);
  table.limit.mockResolvedValue({ data: [{ id: 'fixture', name: 'Reader', email: 'reader@example.org', question: 'A <script> in a question.' }] });
});
afterEach(() => cleanup());

it('shows only the narrow question inbox to the pinned operator, with no booking or send controls', async () => {
  const view = render(await OwnerGeneralInquiries());
  expect(dependencies.from).toHaveBeenCalledExactlyOnceWith('general_inquiries');
  expect(table.limit).toHaveBeenCalledWith(30);
  expect(screen.getByRole('heading', { name: 'General inquiries' })).toBeVisible();
  expect(screen.getByText('A <script> in a question.')).toBeVisible();
  expect(view.container.querySelector('script')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it('fails closed for disabled intake and a different operator before reading questions', async () => {
  dependencies.settings.mockReturnValueOnce(null);
  await expect(OwnerGeneralInquiries()).rejects.toThrow('Not found');
  expect(dependencies.requireOperator).not.toHaveBeenCalled();
  dependencies.requireOperator.mockResolvedValueOnce({ id: 'different-owner' });
  await expect(OwnerGeneralInquiries()).rejects.toThrow('Not found');
  expect(dependencies.from).not.toHaveBeenCalled();
});
