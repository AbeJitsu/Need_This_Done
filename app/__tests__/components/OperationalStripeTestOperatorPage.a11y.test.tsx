import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Page from '@/app/visit/test-stripe-operator/page';

const mock = vi.hoisted(() => ({
  settings: vi.fn(), registration: vi.fn(), auth: vi.fn(), pin: vi.fn(), consent: vi.fn(),
}));
vi.mock('@/lib/operational-stripe-test-operator-settings', () => ({
  operationalStripeTestOperatorSettings: mock.settings,
  operationalStripeTestOperatorRegistration: mock.registration,
}));
vi.mock('@/lib/operational-pre-booking-stripe-test', () => ({ localStripeTestPreBookingCardSettings: mock.pin }));
vi.mock('@/lib/operational-visit-test-payment-consent', () => ({ localOperationalVisitTestPaymentConsentSettings: mock.consent }));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: mock.auth }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); } }));
vi.mock('@/app/visit/test-stripe-operator/OperationalStripeTestOperator', () => ({
  default: ({ canRegister, canStage, canReconcile, canRecoverLink }: { canRegister: boolean; canStage: boolean; canReconcile: boolean; canRecoverLink: boolean }) => <>
    <p>{canRegister ? 'Registration available' : 'Read only'}</p>
    {canStage && <p>Staging available</p>}
    {canReconcile && <p>Test recovery available</p>}
    {canRecoverLink && <p>Test link recovery available</p>}
  </>,
}));

afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllEnvs(); });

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

it('passes only availability flags to the protected client', async () => {
  mock.settings.mockReturnValue({ ownerId: 'pinned' });
  mock.auth.mockResolvedValue({ user: { id: 'pinned' } });
  mock.registration.mockReturnValue({ intentId: 'pi_NeverRenderThis' });
  render(await Page());
  expect(screen.getByRole('heading', { name: 'Stripe test payment verification' })).toBeInTheDocument();
  expect(screen.getByText('Registration available')).toBeInTheDocument();
  expect(screen.queryByText(/pi_NeverRenderThis/)).not.toBeInTheDocument();
});

it('only exposes staging when the receipt and the matching test consent lane are enabled', async () => {
  const pin = { ownerId: 'pinned', userId: 'customer', visitId: 'visit' };
  mock.settings.mockReturnValue(pin);
  mock.auth.mockResolvedValue({ user: { id: 'pinned' } });
  mock.pin.mockReturnValue(pin);
  mock.consent.mockReturnValue(pin);
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED', 'true');
  render(await Page());
  expect(screen.getByText('Staging available')).toBeInTheDocument();
  cleanup();
  mock.pin.mockReturnValue({ ...pin, visitId: 'another' });
  render(await Page());
  expect(screen.queryByText('Staging available')).toBeNull();
});

it('only exposes test recovery with the matching pin and explicit test confirmation flag', async () => {
  const pin = { ownerId: 'pinned', userId: 'customer', visitId: 'visit' };
  mock.settings.mockReturnValue(pin);
  mock.auth.mockResolvedValue({ user: { id: 'pinned' } });
  mock.pin.mockReturnValue(pin);
  mock.consent.mockReturnValue(pin);
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED', 'true');
  vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CREATE_ENABLED', 'true');
  vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CONFIRM_ENABLED', 'false');
  render(await Page());
  expect(screen.queryByText('Test recovery available')).toBeNull();
  cleanup();
  vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CONFIRM_ENABLED', 'true');
  render(await Page());
  expect(screen.getByText('Test recovery available')).toBeInTheDocument();
});

it('gates lost link lookup independently of confirmation and still requires the matching pin', async () => {
  const pin = { ownerId: 'pinned', userId: 'customer', visitId: 'visit' };
  mock.settings.mockReturnValue(pin);
  mock.auth.mockResolvedValue({ user: { id: 'pinned' } });
  mock.pin.mockReturnValue(pin);
  mock.consent.mockReturnValue(pin);
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED', 'true');
  vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CREATE_ENABLED', 'true');
  vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CONFIRM_ENABLED', 'false');
  vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_LINK_RECOVERY_ENABLED', 'false');
  render(await Page());
  expect(screen.queryByText('Test link recovery available')).toBeNull();
  cleanup();
  vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_LINK_RECOVERY_ENABLED', 'true');
  render(await Page());
  expect(screen.getByText('Test link recovery available')).toBeInTheDocument();
  expect(screen.queryByText('Test recovery available')).toBeNull();
  cleanup();
  mock.pin.mockReturnValue({ ...pin, userId: 'another' });
  render(await Page());
  expect(screen.queryByText('Test link recovery available')).toBeNull();
});
