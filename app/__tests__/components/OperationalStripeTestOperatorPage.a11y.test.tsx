import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Page from '@/app/visit/test-stripe-operator/page';

const mock = vi.hoisted(() => ({
  settings: vi.fn(), registration: vi.fn(), auth: vi.fn(),
}));
vi.mock('@/lib/operational-stripe-test-operator-settings', () => ({
  operationalStripeTestOperatorSettings: mock.settings,
  operationalStripeTestOperatorRegistration: mock.registration,
}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: mock.auth }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); } }));
vi.mock('@/app/visit/test-stripe-operator/OperationalStripeTestOperator', () => ({
  default: ({ canRegister }: { canRegister: boolean }) => <p>{canRegister ? 'Registration available' : 'Read only'}</p>,
}));

afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('does not check auth or registration when the local operator screen is disabled', async () => {
  mock.settings.mockReturnValue(null);
  await expect(Page()).rejects.toThrow('not found');
  expect(mock.auth).not.toHaveBeenCalled();
  expect(mock.registration).not.toHaveBeenCalled();
});

it('does not show controls to any other account', async () => {
  mock.settings.mockReturnValue({ ownerId: 'pinned' });
  mock.auth.mockResolvedValue({ user: { id: 'different' } });
  await expect(Page()).rejects.toThrow('not found');
  expect(mock.registration).not.toHaveBeenCalled();
});

it('passes only registration availability to the protected client', async () => {
  mock.settings.mockReturnValue({ ownerId: 'pinned' });
  mock.auth.mockResolvedValue({ user: { id: 'pinned' } });
  mock.registration.mockReturnValue({ intentId: 'pi_NeverRenderThis' });
  render(await Page());
  expect(screen.getByRole('heading', { name: 'Stripe test payment verification' })).toBeInTheDocument();
  expect(screen.getByText('Registration available')).toBeInTheDocument();
  expect(screen.queryByText(/pi_NeverRenderThis/)).not.toBeInTheDocument();
});
