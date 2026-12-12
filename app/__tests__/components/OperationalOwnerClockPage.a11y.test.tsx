import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Page from '@/app/admin/operations/clock/[reference]/page';

const mocks = vi.hoisted(() => ({ cloud: vi.fn(), local: vi.fn(), checkout: vi.fn(), checkoutSettings: vi.fn(), settlementSettings: vi.fn(), settlement: vi.fn(), scope: vi.fn(), quota: vi.fn(), registration: vi.fn(), travel: vi.fn(), readTravel: vi.fn(), hosted: vi.fn(), headers: vi.fn(), hostedProject: vi.fn(), operator: vi.fn(), from: vi.fn(), project: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: mocks.headers }));
vi.mock('@/lib/operational-hosted-visit-clock', () => ({
  hostedOperationalOwnerClockSettings: mocks.hosted, projectHostedOperationalOwnerClock: mocks.hostedProject,
}));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); } }));
vi.mock('@/lib/operator-access', () => ({ requireOperator: mocks.operator }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));
vi.mock('@/lib/operational-visit-clock', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/operational-visit-clock')>(),
  operationalOwnerClockSettings: mocks.cloud, localOperationalClockNoticeSettings: mocks.local,
  projectOperationalOwnerClock: mocks.project, localOperationalTravelCancellationSettings: mocks.travel,
}));
vi.mock('@/lib/operational-travel-cancellation-rehearsal', () => ({ readSavedTravelRehearsalForOwner: mocks.readTravel }));
vi.mock('@/lib/owner-operational-checkout-summary', () => ({
  projectOwnerOperationalCheckout: mocks.checkout, operationalOwnerCheckoutSettings: mocks.checkoutSettings,
}));
vi.mock('@/lib/ordinary-visit-test-settlement-status', () => ({
  ordinaryTestSettlementSettings: mocks.settlementSettings, loadOrdinaryVisitTestSettlementStatus: mocks.settlement,
}));
vi.mock('@/lib/operational-visit-booked-stripe-test-checkout', () => ({ closedOperationalVisitCheckoutScope: mocks.scope }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: mocks.quota }));
vi.mock('@/lib/ordinary-visit-test-settlement-register', () => ({ ownerTestSettlementRegistrationScope: mocks.registration }));
vi.mock('@/components/dashboard/OperationalLifecycleEmailPanel', () => ({
  default: () => <p>Hosted email controls</p>,
}));
vi.mock('@/components/dashboard/OperationalOwnerVisitClock', () => ({
  default: () => <button type="button">On my way</button>,
}));

const id = (i: number) => '00000000-0000-4000-8000-00000000000' + i;
const visitId = id(1), ownerId = id(2), userId = id(3);
const props = (reference = visitId) => ({ params: Promise.resolve({ reference }) });
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllEnvs(); });

it('shows the rehearsal timer only for the pinned owner, visit and customer, never with hosted send controls', async () => {
  mocks.local.mockReturnValue({ origin: 'http://localhost:3000', visitId, ownerId, userId });
  await expect(Page(props(id(7)))).rejects.toThrow('not found');
  expect(mocks.operator).not.toHaveBeenCalled();
  mocks.operator.mockResolvedValueOnce({ id: id(8) });
  await expect(Page(props())).rejects.toThrow('not found');
  expect(mocks.from).not.toHaveBeenCalled();

  mocks.operator.mockResolvedValue({ id: ownerId });
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn() };
  const stamp = '2026-12-09T15:00:00.000Z';
  const row = { id: visitId, user_id: userId, updated_at: stamp, visit_scheduled_start: stamp,
    visit_scheduled_end: stamp, visit_change_request: null, intake_context: {} };
  mocks.from.mockReturnValue(query);
  query.maybeSingle.mockResolvedValueOnce({ data: { ...row, user_id: id(9) } })
    .mockResolvedValueOnce({ data: row });
  mocks.project.mockReturnValue({ revision: 3 });

  render(await Page(props()));
  expect(screen.queryByRole('button', { name: 'On my way' })).toBeNull();
  expect(mocks.project).not.toHaveBeenCalled();
  cleanup();

  render(await Page(props()));
  expect(screen.getByRole('button', { name: 'On my way' })).toBeInTheDocument();
  expect(screen.getByText(/No real email or payment/)).toBeInTheDocument();
  expect(screen.queryByText('Hosted email controls')).toBeNull();
  expect(query.eq).toHaveBeenCalledWith('user_id', userId);
});


it('shows guest arrival simulation only on the pinned local screen after arrival and with both flags', async () => {
  const settings = { origin: 'http://localhost:3000', visitId, ownerId, userId };
  mocks.local.mockReturnValue(settings);
  mocks.operator.mockResolvedValue({ id: ownerId });
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn() };
  const stamp = '2026-12-09T15:00:00.000Z';
  query.maybeSingle.mockResolvedValue({ data: { id: visitId, user_id: userId, updated_at: stamp,
    visit_scheduled_start: stamp, visit_scheduled_end: stamp, visit_change_request: null, intake_context: {} } });
  mocks.from.mockReturnValue(query);
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_ARRIVAL_SIMULATION_ENABLED', 'false');
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_ARRIVAL_STATUS_ENABLED', 'true');
  const button = () => screen.queryByRole('button', { name: 'Simulate guest arrival email' });
  mocks.project.mockReturnValue({ revision: 3, stage: 'waiting' });
  render(await Page(props()));
  expect(button()).toBeNull();
  cleanup();
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_ARRIVAL_SIMULATION_ENABLED', 'true');
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_ARRIVAL_STATUS_ENABLED', 'false');
  render(await Page(props()));
  expect(button()).toBeNull();
  cleanup();
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_ARRIVAL_STATUS_ENABLED', 'true');
  for (const stage of ['ready', 'travel', 'checked_out', 'no_answer', 'waiting', 'with_customer']) {
    mocks.project.mockReturnValue({ revision: 3, stage });
    render(await Page(props()));
    expect(Boolean(button()), stage).toBe(stage === 'waiting' || stage === 'with_customer');
    cleanup();
  }
  mocks.cloud.mockReturnValue(settings);
  render(await Page(props()));
  expect(button()).toBeNull();
  expect(screen.getByText('Hosted email controls')).toBeVisible();
});


it('opens only the exact hosted preview clock for its pinned operator and never renders delivery controls', async () => {
  const origin = 'https://approved-preview.example';
  const settings = { origin, visitId, ownerId, userId };
  vi.stubEnv('CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED', 'true');
  vi.stubEnv('CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_CLOCK_ENABLED', 'true');
  await expect(Page(props())).rejects.toThrow('not found');
  expect(mocks.cloud).not.toHaveBeenCalled();

  mocks.hosted.mockReturnValue(settings);
  mocks.headers.mockResolvedValue(new Headers({ host: 'unapproved.example', 'x-forwarded-host': 'approved-preview.example' }));
  await expect(Page(props())).rejects.toThrow('not found');
  expect(mocks.operator).not.toHaveBeenCalled();

  mocks.headers.mockResolvedValue(new Headers({ host: 'approved-preview.example' }));
  await expect(Page(props(id(7)))).rejects.toThrow('not found');
  expect(mocks.operator).not.toHaveBeenCalled();

  mocks.operator.mockResolvedValueOnce({ id: userId });
  await expect(Page(props())).rejects.toThrow('not found');
  expect(mocks.from).not.toHaveBeenCalled();

  mocks.operator.mockResolvedValue({ id: ownerId });
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn() };
  const stamp = '2026-12-09T15:00:00.000Z';
  const row = { id: visitId, user_id: userId, updated_at: stamp, visit_scheduled_start: stamp,
    visit_scheduled_end: stamp, visit_change_request: null, intake_context: { operationalHostedCardTestFixture: true } };
  mocks.from.mockReturnValue(query);
  query.maybeSingle.mockResolvedValue({ data: row });
  mocks.hostedProject.mockReturnValue({ revision: 3, actions: ['depart'], stage: 'ready', paused: false, elapsedSeconds: 0, payment: 'disabled' });
  render(await Page(props()));
  expect(screen.getByRole('heading', { name: 'Private test visit timer' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'On my way' })).toBeVisible();
  expect(screen.queryByText('Hosted email controls')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Back to visit schedule' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Simulate guest arrival email' })).toBeNull();
  expect(query.eq).toHaveBeenCalledWith('user_id', userId);
  expect(query.eq).toHaveBeenCalledWith('intake_context->>operationalHostedCardTestFixture', 'true');
  expect(mocks.hostedProject).toHaveBeenCalledWith(row, settings, expect.any(Number));
  expect(mocks.project).not.toHaveBeenCalled();
  cleanup();

  const checkButton = () => screen.queryByRole('button', { name: 'Check test payment status' });
  for (const key of ['CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED', 'CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_RECEIPT_ENABLED',
    'CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_PAYMENT_STATUS_ENABLED']) vi.stubEnv(key, 'true');
  for (const stage of ['ready', 'no_answer']) {
    mocks.hostedProject.mockReturnValue({ revision: 7, stage });
    render(await Page(props()));
    expect(checkButton()).toBeNull();
    cleanup();
  }
  mocks.hostedProject.mockReturnValue({ revision: 7, stage: 'checked_out' });
  vi.stubEnv('CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_PAYMENT_STATUS_ENABLED', 'false');
  render(await Page(props()));
  expect(checkButton()).toBeNull();
  cleanup();
  vi.stubEnv('CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_PAYMENT_STATUS_ENABLED', 'true');
  const fetchSpy = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ status: 'verified' }))
    .mockResolvedValueOnce(Response.json({ status: 'unverified' }))
    .mockResolvedValueOnce(Response.json({ status: 'verified' }, { status: 503 }));
  try {
    render(await Page(props()));
    expect(fetchSpy).not.toHaveBeenCalled();
    fireEvent.click(checkButton()!);
    expect(await screen.findByText(/matches this visit and its saved total/)).toBeVisible();
    expect(fetchSpy).toHaveBeenLastCalledWith('/api/visit-requests/owner/clock/' + visitId + '/test-payment',
      expect.objectContaining({ method: 'GET', cache: 'no-store', credentials: 'same-origin' }));
    fireEvent.click(checkButton()!);
    expect(await screen.findByText(/matching test payment could not be verified/)).toBeVisible();
    expect(screen.queryByText(/matches this visit and its saved total/)).toBeNull();
    fireEvent.click(checkButton()!);
    expect(await screen.findByText(/Test payment status is unavailable/)).toBeVisible();
  } finally { fetchSpy.mockRestore(); }
  cleanup();

  // Marked preview fixtures must never be acted on in the ordinary lane.
  vi.stubEnv('CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED', 'false');
  vi.stubEnv('CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_CLOCK_ENABLED', 'false');
  mocks.hosted.mockReturnValue(null);
  mocks.cloud.mockReturnValue({ origin: 'https://ordinary.example', ownerId });
  mocks.project.mockReturnValue({ revision: 3 });
  await expect(Page(props())).rejects.toThrow('not found');
  expect(mocks.project).not.toHaveBeenCalled();
});


it('shows the saved breakdown only to the scoped fictional operator, without a payment action', async () => {
  const pin = { origin: 'http://localhost:3000', visitId, ownerId, userId };
  const stamp = '2026-12-09T15:00:00.000Z';
  const row = { id: visitId, user_id: userId, email: 'fictional@example.invalid', updated_at: stamp,
    visit_scheduled_start: stamp, visit_scheduled_end: stamp, visit_change_request: null, intake_context: {} };
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: row }) };
  mocks.from.mockReturnValue(query);
  mocks.local.mockReturnValue(pin);
  mocks.operator.mockResolvedValue({ id: ownerId });
  mocks.project.mockReturnValue({ revision: 4, stage: 'travel' });
  const heading = () => screen.queryByRole('heading', { name: 'Fictional cancellation result' });

  render(await Page(props()));
  expect(heading()).toBeNull();
  expect(mocks.readTravel).not.toHaveBeenCalled();
  expect(query.select.mock.lastCall?.[0]).not.toContain(',email');
  cleanup();

  mocks.travel.mockReturnValue(pin);
  mocks.readTravel.mockReturnValueOnce(null).mockReturnValue({ travelMinutes: 3, travelCents: 300 });
  render(await Page(props()));
  expect(screen.getByText('No matching test cancellation is recorded.')).toBeVisible();
  cleanup();

  render(await Page(props()));
  expect(heading()).toBeVisible();
  expect(screen.getByText('3 completed travel minutes · $3')).toBeVisible();
  expect(screen.getByText('The appointment was not canceled and no payment was taken.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Refresh test cancellation result' }).closest('form')).toHaveAttribute('method', 'get');
  expect(screen.queryByText(row.email)).toBeNull();
  expect(mocks.readTravel).toHaveBeenLastCalledWith(row, pin, expect.any(Number));
  cleanup();

  mocks.project.mockReturnValue(null);
  render(await Page(props()));
  expect(heading()).toBeVisible();
  expect(screen.getByText('3 completed travel minutes · $3')).toBeVisible();
  cleanup();

  mocks.cloud.mockReturnValue({ origin: 'https://ordinary.example', ownerId });
  mocks.readTravel.mockClear();
  render(await Page(props()));
  expect(heading()).toBeNull();
  expect(mocks.readTravel).not.toHaveBeenCalled();
});


it('shows the exact saved ordinary checkout even after timer actions disappear', async () => {
  const stamp = '2026-12-09T15:00:00.000Z';
  const row = { id: visitId, user_id: userId, updated_at: stamp, visit_scheduled_start: stamp,
    visit_scheduled_end: stamp, visit_change_request: null, intake_context: {} };
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: row }) };
  mocks.cloud.mockReturnValue({ origin: 'https://service.example', ownerId });
  mocks.checkoutSettings.mockReturnValue({ ownerId, origin: 'https://feature.example' });
  mocks.operator.mockResolvedValue({ id: ownerId });
  mocks.from.mockReturnValue(query);
  mocks.project.mockReturnValue(null);
  mocks.registration.mockReturnValue({ origin: 'https://service.example', visitId, ownerId });
  mocks.checkout.mockReturnValueOnce({ outcome: 'completed', travelMinutes: 8, onSiteMinutes: 12,
    travelCents: 800, onSiteCents: 1200, totalCents: 2000 });
  render(await Page(props()));
  expect(screen.getByRole('heading', { name: 'Saved checkout' })).toBeVisible();
  expect(screen.getByText('8 min · $8')).toBeVisible();
  expect(screen.getByText('12 min · $12')).toBeVisible();
  expect(screen.getByText('The timer did not collect a payment.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Register existing test payment' })).toBeVisible();
  expect(mocks.checkout).toHaveBeenCalledWith({ ...row, email: null }, ownerId, expect.any(Number), 'https://feature.example');
  expect(screen.queryByRole('button', { name: 'On my way' })).toBeNull();
  expect(mocks.settlement).not.toHaveBeenCalled();
  cleanup();

  mocks.settlementSettings.mockReturnValue({ ownerId });
  mocks.checkout.mockReturnValueOnce({ outcome: 'hold_payment_verified', travelMinutes: 8, onSiteMinutes: 12,
    travelCents: 800, onSiteCents: 1200, totalCents: 2000 });
  render(await Page(props()));
  expect(screen.getByRole('heading', { name: 'Visit payment verified' })).toBeVisible();
  expect(screen.getByText('Verified service payment collected against the booking hold. A separate tip is not included.')).toBeVisible();
  cleanup();

  mocks.checkout.mockReturnValueOnce({ outcome: 'no_answer' });
  render(await Page(props()));
  expect(screen.getByRole('heading', { name: 'Visit ended without contact' })).toBeVisible();
  expect(screen.queryByText('Recorded visit total')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Register existing test payment' })).toBeNull();
  expect(mocks.scope).not.toHaveBeenCalled();
  cleanup();

  mocks.checkout.mockReturnValueOnce({ outcome: 'payment_review', travelMinutes: 8, onSiteMinutes: 12,
    travelCents: 800, onSiteCents: 1200, totalCents: 2000 });
  render(await Page(props()));
  expect(screen.getByRole('heading', { name: 'Saved total for payment review' })).toBeVisible();
  expect(screen.getByText('This shows the recorded visit amount, not payment approval or collection.')).toBeVisible();
  expect(screen.getByText('Recorded visit total')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Register existing test payment' })).toBeNull();
  expect(mocks.scope).not.toHaveBeenCalled();
  expect(mocks.settlement).not.toHaveBeenCalled();
  cleanup();

  mocks.checkoutSettings.mockReturnValue(null);
  mocks.checkout.mockClear();
  render(await Page(props()));
  expect(screen.queryByRole('region', { name: 'Saved visit wrap-up' })).toBeNull();
  expect(mocks.checkout).not.toHaveBeenCalled();
});


it.each([
  ['awaiting_confirmation', false, true, 'Test payment awaiting confirmation.'],
  ['verified', false, true, 'Test payment verified for this saved total.'],
  ['verified', true, true, 'Test payment status unavailable.'],
  ['verified', false, false, 'Test payment status unavailable.'],
] as const)('shows owner test settlement %s safely (changed=%s, quota=%s)', async (status, changed, allowed, copy) => {
  const stamp = '2026-12-09T15:00:00.000Z';
  const row = { id: visitId, user_id: userId, updated_at: stamp, visit_scheduled_start: stamp,
    visit_scheduled_end: stamp, visit_change_request: null, intake_context: {} };
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValueOnce({ data: row }).mockResolvedValue({
      data: changed ? { ...row, updated_at: '2026-12-09T16:00:00.000Z' } : row,
    }) };
  mocks.cloud.mockReturnValue({ ownerId });
  mocks.checkoutSettings.mockReturnValue({ ownerId, origin: 'https://feature.example' });
  mocks.operator.mockResolvedValue({ id: ownerId });
  mocks.from.mockReturnValue(query);
  mocks.checkout.mockReturnValue({ outcome: 'completed', travelMinutes: 8, onSiteMinutes: 12,
    travelCents: 800, onSiteCents: 1200, totalCents: 2000 });
  mocks.settlementSettings.mockReturnValue({ ownerId });
  const scope = { visitId, userId, totalCents: 2000 };
  mocks.scope.mockReturnValue(scope);
  mocks.quota.mockResolvedValue({ allowed });
  mocks.settlement.mockResolvedValue(status);

  render(await Page(props()));
  expect(screen.getByRole('status')).toHaveTextContent(copy);
  expect(screen.getByText('Test only. This does not confirm a real charge.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Refresh test payment status' }).closest('form')).toHaveAttribute('method', 'get');
  expect(mocks.scope).toHaveBeenCalledWith(row, ownerId, expect.any(Number));
  if (allowed) expect(mocks.settlement).toHaveBeenCalledWith(scope);
  else expect(mocks.settlement).not.toHaveBeenCalled();
  expect(query.maybeSingle).toHaveBeenCalledTimes(allowed && status === 'verified' ? 2 : 1);
});
