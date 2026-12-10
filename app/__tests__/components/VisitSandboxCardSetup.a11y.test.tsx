import { fireEvent, render, screen, within } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MyVisitsPage from '@/app/my-visits/page';
import VisitSandboxCardSetup from '@/components/public/VisitSandboxCardSetup';

expect.extend(toHaveNoViolations);
const mock = vi.hoisted(() => {
  const limit = vi.fn();
  const eq = vi.fn(() => ({ eq, limit }));
  return { auth: vi.fn(), from: vi.fn(() => ({ select: vi.fn(() => ({ eq })) })), limit, eq };
});
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAuth: mock.auth }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mock.from }) }));

const visitId = '00000000-0000-4000-8000-000000000001';
const agreementId = '00000000-0000-4000-8000-000000000002';
const user = { id: '00000000-0000-4000-8000-000000000003', email: 'test-customer@example.invalid',
  email_confirmed_at: '2026-12-04T00:00:00.000Z', is_anonymous: false };
const consent = {
  agreementId, userId: user.id, approvalRevision: 3, scope: 'Organize a shelf.',
  startsAt: '2026-12-04T14:00:00.000Z', endsAt: '2026-12-04T16:00:00.000Z',
  maximumLaborCents: 16000, termsVersion: 'visit-labor-v1',
  authorization: 'arrival-and-final-labor', consentedAt: '2026-12-04T01:00:00.000Z',
};
const visit = {
  id: visitId, email: user.email, visit_scheduled_start: consent.startsAt, visit_scheduled_end: consent.endsAt,
  intake_context: {
    kind: 'visit_request', goals: consent.scope, estimatedLaborCents: 16000, billingApprovalRevision: 3,
    workflow: { state: 'accepted', revision: 4, events: [] }, billingConsentHistory: [consent],
  },
};
const testOptions = {
  ENV_TARGET: 'local', VISIT_REQUEST_TEST_MODE: 'true', OFFLINE_ASSEMBLY_PROOF: 'false',
  VISIT_STRIPE_SANDBOX_MODE: 'approved-test', VISIT_STRIPE_SANDBOX_SECRET_KEY: 'rk_test_UnitFixture',
  VISIT_STRIPE_SANDBOX_VISIT_ID: visitId, VISIT_STRIPE_SANDBOX_AGREEMENT_ID: agreementId,
  VISIT_STRIPE_SANDBOX_CUSTOMER_ID: 'cus_Fixture', NEXT_PUBLIC_SITE_URL: 'http://127.0.0.1:3100',
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', SKIP_EMAILS: 'true', SKIP_CACHE: 'true',
  STRIPE_INVOICE_PROVIDER: 'disabled', TRANSACTIONAL_RESEND_PROVIDER: 'fake',
};
beforeEach(() => {
  vi.clearAllMocks();
  for (const [key, value] of Object.entries(testOptions)) vi.stubEnv(key, value);
  mock.auth.mockReset().mockResolvedValue({ user });
  mock.limit.mockReset().mockResolvedValue({ data: [visit], error: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('fictional visit card setup control', () => {
  it('renders only on the matching accepted and consented visit; rendering does not contact Stripe', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const view = render(await MyVisitsPage({ searchParams: Promise.resolve({}) }));
    const box = within(view.getByRole('region', { name: 'Stripe card setup (sandbox only)' }));
    expect(box.getByText(/No payment will be taken/)).toBeVisible();
    expect(box.queryByRole('textbox')).toBeNull();
    expect(mock.eq).toHaveBeenCalledWith('user_id', user.id);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await axe(view.container)).toHaveNoViolations();
  });

  it.each([
    { env: 'OFFLINE_ASSEMBLY_PROOF', value: 'true' },
    { env: 'VISIT_STRIPE_SANDBOX_MODE', value: 'disabled' },
    { env: 'VISIT_STRIPE_SANDBOX_AGREEMENT_ID', value: '00000000-0000-4000-8000-000000000099' },
  ])('keeps card setup hidden if $env is $value', async ({ env, value }) => {
    vi.stubEnv(env, value);
    render(await MyVisitsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryByRole('heading', { name: 'Stripe card setup (sandbox only)' })).toBeNull();
  });

  it('opens the Stripe test booking fixture only for the pinned customer without a provider call', async () => {
    vi.stubEnv('VISIT_STRIPE_SANDBOX_MODE', 'disabled');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP', 'true');
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED', 'true');
    vi.stubEnv('CALMER_PRE_BOOKING_STRIPE_TEST_ENABLED', 'true');
    vi.stubEnv('CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID', visitId);
    vi.stubEnv('CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID', user.id);
    vi.stubEnv('CALMER_REQUEST_PILOT_OWNER_ID', agreementId);
    vi.stubEnv('CALMER_PRE_BOOKING_STRIPE_TEST_CUSTOMER_ID', 'cus_BookingFixture');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const page = await MyVisitsPage({ searchParams: Promise.resolve({}) });
    expect(page.props).toEqual({ ownerId: agreementId, fixture: { reference: visitId, userId: user.id } });
    expect(mock.from).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('keeps card setup hidden for a no-longer-current consent', async () => {
    mock.limit.mockResolvedValueOnce({ data: [{ ...visit, intake_context: { ...visit.intake_context, billingApprovalRevision: 4 } }], error: null });
    render(await MyVisitsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryByRole('heading', { name: 'Stripe card setup (sandbox only)' })).toBeNull();
  });

  it('offers an explicit Stripe link and verifies separately without sending card or provider IDs', async () => {
    const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_Fixture';
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ checkoutUrl }))
      .mockResolvedValueOnce(Response.json({ setup: 'verified' }));
    const view = render(<VisitSandboxCardSetup />);
    expect(view.queryByRole('link')).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'Prepare test card setup' }));
    const link = await view.findByRole('link', { name: 'Open Stripe test checkout' });
    expect(link).toHaveAttribute('href', checkoutUrl);
    expect(link).toHaveAttribute('rel', 'noreferrer');
    fireEvent.click(view.getByRole('button', { name: 'Check test card setup' }));
    expect(await view.findByText('Test card setup verified. No payment was made.')).toBeVisible();
    expect(fetchSpy.mock.calls.map(([url, data]) => [url, data?.method, data?.body])).toEqual([
      ['/api/visit-billing/sandbox-setup?action=start', 'POST', undefined],
      ['/api/visit-billing/sandbox-setup?action=verify', 'POST', undefined],
    ]);
    expect(await axe(view.container)).toHaveNoViolations();
  });

  it('does not display an unexpected URL or mark a failed verification successful', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ checkoutUrl: 'https://checkout.stripe.com.example.invalid/c/pay/test' }))
      .mockResolvedValueOnce(Response.json({ setup: 'verified' }, { status: 409 }));
    const view = render(<VisitSandboxCardSetup />);
    fireEvent.click(view.getByRole('button', { name: 'Prepare test card setup' }));
    expect(await view.findByRole('alert')).toHaveTextContent('Test card setup was not confirmed');
    expect(view.queryByRole('link')).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'Check test card setup' }));
    expect(await view.findByRole('alert')).toHaveTextContent('Setup is not confirmed.');
    expect(view.queryByText('Test card setup verified.')).toBeNull();
  });
});
