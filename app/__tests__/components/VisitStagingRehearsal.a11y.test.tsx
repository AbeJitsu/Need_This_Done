import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { afterEach, expect, it, vi } from 'vitest';
import OperationsPage from '@/app/admin/operations/page';
import VisitStagingRehearsal from '@/components/dashboard/VisitStagingRehearsal';

const mocks = vi.hoisted(() => ({ operator: vi.fn(), fixture: vi.fn(), local: vi.fn() }));
vi.mock('@/lib/visit-request-pilot', () => ({ visitRequestPilotSettings: () => null }));
vi.mock('@/lib/operator-access', () => ({ requireOperator: mocks.operator }));
vi.mock('@/lib/request-only-staging-profile.mjs', () => ({ requestOnlyStagingFixture: mocks.fixture }));
vi.mock('@/lib/visit-request-test-mode', () => ({ visitRequestTestEnabled: mocks.local }));
vi.mock('@/components/dashboard/DashboardWorkspace', () => ({ default: () => <p>Standard dashboard</p> }));
vi.mock('@/components/dashboard/VisitTestWorkspace', () => ({ default: () => <p>Local test dashboard</p> }));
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
