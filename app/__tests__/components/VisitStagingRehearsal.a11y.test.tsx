import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { afterEach, expect, it, vi } from 'vitest';
import OperationsPage from '@/app/admin/operations/page';
import VisitStagingRehearsal from '@/components/dashboard/VisitStagingRehearsal';

const mocks = vi.hoisted(() => ({ operator: vi.fn(), fixture: vi.fn(), local: vi.fn(), clock: vi.fn(), headers: vi.fn() }));
vi.mock('@/lib/visit-request-pilot', () => ({ visitRequestPilotSettings: () => null }));
vi.mock('@/lib/general-inquiries', () => ({ generalInquirySettings: () => null }));
vi.mock('@/lib/owner-expense-preview', () => ({ ownerExpensePreviewOwner: () => null }));
vi.mock('@/lib/operator-access', () => ({ requireOperator: mocks.operator }));
vi.mock('@/lib/request-only-staging-profile.mjs', () => ({ requestOnlyStagingFixture: mocks.fixture }));
vi.mock('@/lib/visit-request-test-mode', () => ({ visitRequestTestEnabled: mocks.local, visitRequestOnlyRehearsalEnabled: () => false }));
vi.mock('@/components/dashboard/DashboardWorkspace', () => ({ default: () => <p>Standard dashboard</p> }));
vi.mock('@/components/dashboard/VisitTestWorkspace', () => ({ default: () => <p>Local test dashboard</p> }));
vi.mock('@/lib/operational-hosted-visit-clock', () => ({ hostedOperationalOwnerClockSettings: mocks.clock }));
vi.mock('next/headers', () => ({ headers: mocks.headers }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); } }));

expect.extend(toHaveNoViolations);

const reference = '00000000-0000-4000-8000-000000000002';
const receipt = { reference, status: 'received', requestOnly: true, testMode: true };
const fixture = { requestId: reference, ownerId: 'pinned-owner' };

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it('requires a configured staging profile and the pinned owner to render', async () => {
  vi.stubEnv('ENV_TARGET', 'staging');
  mocks.fixture.mockReturnValue(null);
  await expect(OperationsPage()).rejects.toThrow('not found');
  expect(mocks.operator).not.toHaveBeenCalled();
  mocks.fixture.mockReturnValue(fixture);
  mocks.operator.mockResolvedValueOnce({ id: 'different-admin' });
  await expect(OperationsPage()).rejects.toThrow('not found');
  mocks.operator.mockResolvedValueOnce({ id: fixture.ownerId });
  render(await OperationsPage());
  expect(screen.getByRole('heading', { name: 'Request rehearsal' })).toBeVisible();
});

it('preserves the existing Operations screen outside staging', async () => {
  vi.stubEnv('ENV_TARGET', 'cloud');
  mocks.fixture.mockReturnValue(fixture);
  mocks.operator.mockResolvedValue({ id: fixture.ownerId });
  mocks.local.mockReturnValue(false);
  render(await OperationsPage());
  expect(screen.getByText('Standard dashboard')).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Request rehearsal' })).toBeNull();
  expect(mocks.fixture).not.toHaveBeenCalled();
});

it('saves only on tap and checks the same reference after remount without posting again', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json(receipt, { status: 201 }))
    .mockResolvedValueOnce(Response.json(receipt));
  const first = render(<VisitStagingRehearsal />);
  expect(fetchSpy).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Save sample request' }));
  expect(await screen.findByText('Sample request saved. No visit is booked.')).toBeVisible();
  expect(screen.getByText('Reference: ' + reference)).toBeVisible();
  first.unmount();
  const fresh = render(<VisitStagingRehearsal />);
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Check saved request' }));
  expect(await screen.findByText('Sample request found. No visit is booked.')).toBeVisible();
  expect(screen.getByText('Reference: ' + reference)).toBeVisible();
  expect(fetchSpy.mock.calls.map(([url, options]) => [url, options?.method, options?.body])).toEqual([
    ['/api/visit-requests/staging-rehearsal', 'POST', undefined],
    ['/api/visit-requests/staging-rehearsal', 'GET', undefined],
  ]);
  expect(await axe(fresh.container)).toHaveNoViolations();
});

it('does not claim a receipt after a failed or malformed check', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ ...receipt, testMode: false }));
  render(<VisitStagingRehearsal />);
  fireEvent.click(screen.getByRole('button', { name: 'Check saved request' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The rehearsal could not be verified.');
  expect(screen.queryByText('Reference: ' + reference)).toBeNull();
});

it('only shows local status simulation to the pinned owner and verifies the result', async () => {
  for (const [key, value] of Object.entries({
    ENV_TARGET: 'local', CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED: 'true',
    CALMER_REQUEST_PILOT_OWNER_ID: fixture.ownerId, SKIP_EMAILS: 'true',
    STRIPE_INVOICE_PROVIDER: 'disabled', TRANSACTIONAL_RESEND_PROVIDER: 'fake', OFFLINE_ASSEMBLY_PROOF: 'true',
  })) vi.stubEnv(key, value);
  mocks.local.mockReturnValue(true);
  mocks.operator.mockResolvedValueOnce({ id: 'other-admin' });
  const other = render(await OperationsPage());
  expect(screen.queryByRole('button', { name: 'Simulate status email' })).toBeNull();
  other.unmount();
  mocks.operator.mockResolvedValueOnce({ id: fixture.ownerId });
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
    outcome: 'already_simulated', delivery: 'simulated_only',
  }));
  const shown = render(await OperationsPage());
  const button = screen.getByRole('button', { name: 'Simulate status email' });
  expect(button).toBeDisabled();
  expect(fetchSpy).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Sample request reference'), { target: { value: reference } });
  fireEvent.click(button);
  expect(await screen.findByRole('status')).toHaveTextContent('Nothing was resent');
  expect(fetchSpy).toHaveBeenCalledWith(
    '/api/visit-requests/owner/request-status/' + reference + '/simulate',
    expect.objectContaining({ method: 'POST', credentials: 'same-origin' }),
  );
  fetchSpy.mockResolvedValueOnce(Response.json({ outcome: 'simulated', delivery: 'simulated_only' }));
  fireEvent.change(screen.getByLabelText('Email to rehearse'), { target: { value: 'invitation' } });
  fireEvent.click(screen.getByRole('button', { name: 'Simulate invitation email' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Sample invitation recorded.');
  expect(fetchSpy).toHaveBeenLastCalledWith(
    '/api/visit-requests/owner/access-invitation/' + reference + '/simulate',
    expect.objectContaining({ method: 'POST', credentials: 'same-origin' }),
  );
  expect(await axe(shown.container)).toHaveNoViolations();
});

it('shows the private preview timer only to the pinned operator on the approved host', async () => {
  vi.stubEnv('ENV_TARGET', 'cloud');
  mocks.clock.mockReturnValue({ origin: 'https://preview.example', visitId: reference, ownerId: fixture.ownerId });
  mocks.operator.mockResolvedValueOnce({ id: 'other-admin' });
  const other = render(await OperationsPage());
  expect(screen.queryByRole('link', { name: 'Open test visit timer' })).toBeNull();
  expect(mocks.headers).not.toHaveBeenCalled();
  other.unmount();
  mocks.operator.mockResolvedValue({ id: fixture.ownerId });
  mocks.headers.mockResolvedValueOnce(new Headers({ host: 'other.example' }));
  const wrongHost = render(await OperationsPage());
  expect(screen.queryByRole('link', { name: 'Open test visit timer' })).toBeNull();
  wrongHost.unmount();
  mocks.headers.mockResolvedValueOnce(new Headers({ host: 'preview.example' }));
  render(await OperationsPage());
  expect(screen.getByRole('link', { name: 'Open test visit timer' }))
    .toHaveAttribute('href', '/admin/operations/clock/' + reference);
});
