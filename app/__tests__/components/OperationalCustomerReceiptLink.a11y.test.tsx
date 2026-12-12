import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import MyVisitsPage from '@/app/my-visits/page';
import OperationalCustomerVisits from '@/components/public/OperationalCustomerVisits';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';

const stub = vi.hoisted(() => {
  const limit = vi.fn();
  const eq = vi.fn(() => ({ eq, limit, order: () => ({ limit }) }));
  return { auth: vi.fn(), from: vi.fn(() => ({ select: () => ({ eq }) })), eq, limit,
    ordinary: vi.fn(), regular: vi.fn(), headers: vi.fn(), local: vi.fn(), travelRehearsal: vi.fn(), hosted: vi.fn(), clock: vi.fn(), redirect: vi.fn((path: string) => { throw new Error(path); }) };
});
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: stub.headers }));
vi.mock('@/lib/ordinary-stripe-test-card-setup', () => ({ ordinaryStripeTestCardSetupSettings: stub.ordinary }));
vi.mock('next/navigation', () => ({ redirect: stub.redirect }));
vi.mock('@/lib/operational-visit-clock', () => ({ localOperationalClockNoticeSettings: stub.local, localOperationalTravelCancellationSettings: stub.travelRehearsal }));
vi.mock('@/lib/operational-signed-in-visit-clock', () => ({ projectOperationalSignedInVisitClock: stub.clock }));
vi.mock('@/components/public/OperationalVisitClockStatus', () => ({ default: ({ status, elapsedMinutes, cancellationRehearsalReference }: {
  status: string; elapsedMinutes: number; cancellationRehearsalReference?: string;
}) => <><p>{status}: {elapsedMinutes} minutes</p>
  {cancellationRehearsalReference && <p>Cancellation rehearsal: {cancellationRehearsalReference}</p>}</> }));
vi.mock('@/lib/operational-pre-booking-stripe-test', () => ({
  hostedStripeTestPreBookingCardSettings: stub.hosted, localStripeTestPreBookingCardSettings: () => null,
}));
vi.mock('@/components/public/OperationalVisitBooking', () => ({
  default: ({ hostedTestCard }: { hostedTestCard?: boolean }) => <p>{hostedTestCard ? 'Hosted card setup controls' : 'Booking controls'}</p>,
}));
vi.mock('@/lib/operational-visit-booking', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/operational-visit-booking')>(),
  operationalVisitBookingSettings: stub.regular,
}));
vi.mock('@/lib/api-auth', () => ({ verifyAuth: stub.auth }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: stub.from }) }));
vi.mock('@/components/public/OperationalVisitReceipt', () => ({ default: ({ reference, readOnly }: { reference: string; readOnly?: boolean }) =>
  <p>{readOnly ? 'Read-only summary reference: ' : 'Summary reference: '}{reference}</p> }));

const reference = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const owner = '00000000-0000-4000-8000-000000000003';
const customer = { id: '00000000-0000-4000-8000-000000000004', email: 'customer@example.org',
  email_confirmed_at: '2026-12-09T00:00:00Z' };
const row = { id: reference, user_id: customer.id, email: customer.email,
  intake_context: { kind: 'visit_request', requestMode: 'operational_visit_v1', goals: 'Organize a shelf',
    workflow: { state: 'completed', revision: 8, events: [] } } };

beforeEach(() => {
  vi.resetAllMocks();
  stub.redirect.mockImplementation((path: string) => { throw new Error(path); });
  stub.from.mockImplementation(() => ({ select: () => ({ eq: stub.eq }) }));
  stub.eq.mockImplementation(() => ({ eq: stub.eq, limit: stub.limit, order: () => ({ limit: stub.limit }) }));
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED', 'true');
  stub.auth.mockResolvedValue({ user: customer });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('opens just the linked completed visit from the email', async () => {
  stub.limit.mockResolvedValue({ data: [row, { ...row, id: other, intake_context: { ...row.intake_context, goals: 'Other visit' } }] });
  render(await OperationalCustomerVisits({ ownerId: owner, receiptReference: reference }));
  expect(stub.eq).toHaveBeenCalledWith('user_id', customer.id);
  expect(stub.eq).toHaveBeenCalledWith('email', customer.email);
  expect(stub.eq).toHaveBeenCalledWith('id', reference);
  expect(stub.limit).toHaveBeenCalledWith(1);
  expect(screen.getByText('Summary reference: ' + reference)).toBeVisible();
  expect(screen.queryByText('Other visit')).toBeNull();
});

it('does not expose a different account’s matching row', async () => {
  stub.limit.mockResolvedValue({ data: [{ ...row, user_id: other }] });
  render(await OperationalCustomerVisits({ ownerId: owner, receiptReference: reference }));
  expect(screen.getByText('This visit summary isn’t available.')).toBeVisible();
  expect(screen.queryByText('Organize a shelf')).toBeNull();
});

it('remembers the exact summary through sign-in without reading any visit', async () => {
  stub.auth.mockResolvedValue({ error: 'Not signed in' });
  await expect(OperationalCustomerVisits({ ownerId: owner, receiptReference: reference }))
    .rejects.toThrow('/login?next=%2Fmy-visits%3Freceipt%3D' + reference);
  expect(stub.from).not.toHaveBeenCalled();
});

it('does not present a receipt for a visit that has not ended', async () => {
  stub.limit.mockResolvedValue({ data: [{ ...row, intake_context: { ...row.intake_context,
    workflow: { state: 'in_progress', revision: 7, events: [] } } }] });
  render(await OperationalCustomerVisits({ ownerId: owner, receiptReference: reference }));
  expect(screen.getByText('This visit summary isn’t available.')).toBeVisible();
  expect(screen.queryByText('Summary reference: ' + reference)).toBeNull();
});

it('shows the saved fictional reservation after a reload, scoped to the pinned visit', async () => {
  stub.limit.mockResolvedValue({ data: [{ ...row,
    visit_scheduled_start: '2026-12-11T14:00:00Z',
    visit_scheduled_end: '2026-12-11T15:00:00Z',
    intake_context: { ...row.intake_context, workflow: { state: 'accepted', revision: 2, events: [] } },
  }] });
  render(await OperationalCustomerVisits({ ownerId: owner, fixture: { reference, userId: customer.id } }));
  expect(screen.getByRole('heading', { name: 'Fictional booking rehearsal' })).toBeVisible();
  expect(screen.getByText(/Reserved:/)).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Request another visit' })).toBeNull();
  expect(stub.eq).toHaveBeenCalledWith('id', reference);
});


const fictionalCustomer = { ...customer, email: 'customer@example.invalid' };
const fictionalRow = { ...row, email: fictionalCustomer.email };
const noticeFixture = { reference, userId: customer.id, view: 'visit' as const };

it('preserves the exact pinned status URL after sign-in', async () => {
  stub.auth.mockResolvedValue({ error: 'Not signed in' });
  await expect(OperationalCustomerVisits({ ownerId: owner, noticeFixture }))
    .rejects.toThrow('/login?next=%2Fmy-visits%3Fvisit%3D' + reference);
  expect(stub.from).not.toHaveBeenCalled();
});

it('accepts just one exact canonical query and never falls through with wrong or duplicate values', async () => {
  stub.local.mockReturnValue({ ownerId: owner, userId: customer.id, visitId: reference });
  for (const query of [{ visit: other }, { visit: [reference, reference] }, { visit: reference, receipt: reference },
    { visit: reference, another: '1' }, { receipt: other }]) {
    render(await MyVisitsPage({ searchParams: Promise.resolve(query) }));
    expect(screen.getByText('This fictional visit link isn’t available.')).toBeVisible();
    cleanup();
  }
  for (const view of ['visit', 'receipt'] as const) {
    const page = await MyVisitsPage({ searchParams: Promise.resolve({ [view]: reference }) });
    expect(page.type).toBe(OperationalCustomerVisits);
    expect(page.props.noticeFixture).toEqual({ reference, userId: customer.id, view });
  }
  expect(stub.from).not.toHaveBeenCalled();
});

it('projects only the exact linked fictional visit and presents receipt without write controls', async () => {
  stub.auth.mockResolvedValue({ user: fictionalCustomer });
  stub.limit.mockResolvedValue({ data: [fictionalRow, { ...fictionalRow, id: other }] });
  stub.clock.mockReturnValue({ status: 'no_answer', elapsedMinutes: 8 });
  render(await OperationalCustomerVisits({ ownerId: owner, noticeFixture: { ...noticeFixture, view: 'receipt' } }));
  expect(stub.eq).toHaveBeenCalledWith('email', fictionalCustomer.email);
  expect(stub.eq).toHaveBeenCalledWith('id', reference);
  expect(screen.getByText('no_answer: 8 minutes')).toBeVisible();
  expect(screen.getByText('Read-only summary reference: ' + reference)).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Request another visit' })).toBeNull();
  expect(stub.clock).toHaveBeenCalledTimes(1);
});

it('rejects an unverified, non-fictional or differently linked account before querying', async () => {
  for (const user of [customer, { ...fictionalCustomer, id: other }, { ...fictionalCustomer, email_confirmed_at: undefined }]) {
    stub.auth.mockResolvedValue({ user });
    render(await OperationalCustomerVisits({ ownerId: owner, noticeFixture }));
    expect(screen.getByText('This fictional visit link isn’t available.')).toBeVisible();
    cleanup();
  }
  expect(stub.from).not.toHaveBeenCalled();
});

it('does not fall through to the appointment list when both profiles are off', async () => {
  const page = await MyVisitsPage({ searchParams: Promise.resolve({ visit: reference }) });
  render(page);
  expect(screen.getByText('This appointment link isn’t available.')).toBeVisible();
  expect(stub.auth).not.toHaveBeenCalled();
  expect(stub.from).not.toHaveBeenCalled();
});

it('shows the verified fictional arrival on the linked page, without booking or receipt controls', async () => {
  stub.auth.mockResolvedValue({ user: fictionalCustomer });
  stub.limit.mockResolvedValue({ data: [{
    ...fictionalRow, intake_context: { ...fictionalRow.intake_context, workflow: { state: 'in_progress', revision: 6, events: [] } },
  }] });
  stub.clock.mockReturnValue({ status: 'arrived', elapsedMinutes: 8 });
  render(await OperationalCustomerVisits({ ownerId: owner, noticeFixture }));
  expect(screen.getByText('arrived: 8 minutes')).toBeVisible();
  expect(screen.queryByText(/summary reference/i)).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
});


it('keeps the hosted profile on the exact marked fixture without falling through to receipt or regular appointments', async () => {
  stub.hosted.mockReturnValue({ ownerId: owner, userId: customer.id, visitId: reference });
  const denied = await MyVisitsPage({ searchParams: Promise.resolve({ receipt: reference }) });
  render(denied);
  expect(screen.getByText('This preview link isn’t available.')).toBeVisible();
  cleanup();

  const page = await MyVisitsPage({ searchParams: Promise.resolve({}) });
  expect(page.props.hostedCardFixture).toEqual({ reference, userId: customer.id });
  const unmarked = {
    ...row, visit_scheduled_start: null, visit_scheduled_end: null,
    intake_context: { ...row.intake_context, estimatedMinutes: 20, workflow: { state: 'under_review', revision: 8, events: [] } },
  };
  stub.limit.mockResolvedValue({ data: [unmarked] });
  render(await OperationalCustomerVisits(page.props));
  expect(screen.getByText('Card setup isn’t available for this account or visit.')).toBeVisible();
  expect(stub.eq).toHaveBeenCalledWith('intake_context->>operationalHostedCardTestFixture', 'true');
  expect(stub.eq).toHaveBeenCalledWith('id', reference);
  cleanup();

  stub.limit.mockResolvedValue({ data: [{ ...unmarked,
    intake_context: { ...unmarked.intake_context, operationalHostedCardTestFixture: true },
  }] });
  render(await OperationalCustomerVisits(page.props));
  expect(screen.getByText('Hosted card setup controls')).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Request another visit' })).toBeNull();
  expect(screen.queryByText(/summary reference/i)).toBeNull();
});

it('opens completed hosted receipts only with both flags, the exact pinned URL and linked account', async () => {
  stub.hosted.mockReturnValue({ ownerId: owner, userId: customer.id, visitId: reference });
  vi.stubEnv('CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_RECEIPT_ENABLED', 'true');
  const props = (query: Record<string, string | string[]>) => ({ searchParams: Promise.resolve(query) });
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED', 'false');
  render(await MyVisitsPage(props({ receipt: reference })));
  expect(screen.getByText('This preview link isn’t available.')).toBeVisible();
  cleanup();

  vi.stubEnv('CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED', 'true');
  for (const rejected of [{ receipt: other }, { receipt: [reference] }, { receipt: reference, visit: reference }]) {
    render(await MyVisitsPage(props(rejected)));
    expect(screen.getByText('This preview link isn’t available.')).toBeVisible();
    cleanup();
  }
  const direct = await MyVisitsPage(props({ receipt: reference }));
  stub.auth.mockResolvedValueOnce({ error: 'Not signed in' });
  await expect(OperationalCustomerVisits(direct.props)).rejects.toThrow('/login?next=%2Fmy-visits%3Freceipt%3D' + reference);
  expect(stub.from).not.toHaveBeenCalled();
  const exact = { ...row, intake_context: { ...row.intake_context, operationalHostedCardTestFixture: true } };
  stub.limit.mockResolvedValueOnce({ data: [{ ...exact, intake_context: { ...exact.intake_context,
    workflow: { state: 'in_progress', revision: 7, events: [] } } }] });
  render(await OperationalCustomerVisits(direct.props));
  expect(screen.getByText('This visit summary isn’t available.')).toBeVisible();
  expect(screen.queryByText(/summary reference/i)).toBeNull();
  cleanup();

  for (const page of [direct, await MyVisitsPage(props({}))]) {
    stub.limit.mockResolvedValueOnce({ data: [exact] });
    render(await OperationalCustomerVisits(page.props));
    expect(screen.getByRole('heading', { name: 'Stripe test visit summary' })).toBeVisible();
    expect(screen.getByText('Read-only summary reference: ' + reference)).toBeVisible();
    expect(screen.queryByText('Hosted card setup controls')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    cleanup();
  }
});


it('shows ordinary card setup only on the approved preview and for eligible linked quotes', async () => {
  vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED', 'true');
  stub.ordinary.mockReturnValue({ origin: 'https://approved.vercel.app', ownerId: owner });
  stub.headers.mockResolvedValueOnce(new Headers({ host: 'unexpected.vercel.app' }));
  render(await MyVisitsPage({ searchParams: Promise.resolve({}) }));
  expect(screen.getByText('This preview link isn’t available.')).toBeVisible();
  expect(stub.from).not.toHaveBeenCalled();
  cleanup();

  stub.headers.mockResolvedValueOnce(new Headers({ host: 'approved.vercel.app' }));
  const quote = { ...row, visit_scheduled_start: null, visit_scheduled_end: null,
    intake_context: { ...row.intake_context, workflow: { state: 'under_review', revision: 1, events: [] } } };
  stub.limit.mockResolvedValue({ data: [
    { ...quote, intake_context: { ...quote.intake_context, goals: 'Marked quote', operationalOrdinaryCardTestEligible: true } },
    { ...quote, id: other, intake_context: { ...quote.intake_context, goals: 'Not marked' } },
  ] });
  const page = await MyVisitsPage({ searchParams: Promise.resolve({}) });
  expect(page.type).toBe(OperationalCustomerVisits);
  expect(page.props).toMatchObject({ ownerId: owner, ordinaryCardTest: true });
  render(await OperationalCustomerVisits({ ownerId: owner, ordinaryCardTest: true }));
  expect(screen.getByRole('heading', { name: 'Private test card setup' })).toBeVisible();
  expect(screen.getByText('Marked quote')).toBeVisible();
  expect(screen.queryByText('Not marked')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Request another visit' })).toBeNull();
  expect(stub.eq).toHaveBeenCalledWith('intake_context->>operationalOrdinaryCardTestEligible', 'true');
});


it('keeps a regular email link on the exact linked appointment after sign-in', async () => {
  stub.regular.mockReturnValue({ ownerId: owner });
  const page = await MyVisitsPage({ searchParams: Promise.resolve({ visit: reference }) });
  expect(page.props).toMatchObject({ ownerId: owner, visitReference: reference });
  stub.auth.mockResolvedValueOnce({ error: 'Not signed in' });
  await expect(OperationalCustomerVisits(page.props)).rejects.toThrow('/login?next=%2Fmy-visits%3Fvisit%3D' + reference);
  expect(stub.from).not.toHaveBeenCalled();
  stub.limit.mockResolvedValue({ data: [
    row, { ...row, id: other, intake_context: { ...row.intake_context, goals: 'Other visit' } },
  ] });
  render(await OperationalCustomerVisits(page.props));
  expect(stub.eq).toHaveBeenCalledWith('user_id', customer.id);
  expect(stub.eq).toHaveBeenCalledWith('email', customer.email);
  expect(stub.eq).toHaveBeenCalledWith('id', reference);
  expect(screen.getByText('Organize a shelf')).toBeVisible();
  expect(screen.queryByText('Other visit')).toBeNull();
});

it('rejects ambiguous regular links and never shows another customer or preview record', async () => {
  stub.regular.mockReturnValue({ ownerId: owner });
  for (const query of [{ visit: [reference] }, { visit: reference, receipt: other }, { visit: 'not-a-reference' }]) {
    render(await MyVisitsPage({ searchParams: Promise.resolve(query) }));
    expect(screen.getByText('This appointment link isn’t available.')).toBeVisible();
    cleanup();
  }
  expect(stub.from).not.toHaveBeenCalled();
  stub.limit.mockResolvedValue({ data: [
    { ...row, user_id: other },
    { ...row, intake_context: { ...row.intake_context, operationalHostedCardTestFixture: true } },
  ] });
  render(await OperationalCustomerVisits({ ownerId: owner, visitReference: reference }));
  expect(screen.getByText('This appointment link isn’t available.')).toBeVisible();
  expect(screen.queryByText('Organize a shelf')).toBeNull();
});


it('only forwards the cancellation rehearsal control for the named fictional customer while en route', async () => {
  stub.auth.mockResolvedValue({ user: fictionalCustomer });
  stub.limit.mockResolvedValue({ data: [fictionalRow] });
  stub.clock.mockReturnValue({ status: 'on_my_way', elapsedMinutes: 8 });
  stub.travelRehearsal.mockReturnValueOnce({ ownerId: owner, userId: other, visitId: reference })
    .mockReturnValue({ ownerId: owner, userId: customer.id, visitId: reference });
  render(await OperationalCustomerVisits({ ownerId: owner, noticeFixture }));
  expect(screen.queryByText(/Cancellation rehearsal:/)).toBeNull();
  cleanup();
  render(await OperationalCustomerVisits({ ownerId: owner, noticeFixture }));
  expect(screen.getByText('Cancellation rehearsal: ' + reference)).toBeVisible();
  cleanup();
  stub.clock.mockReturnValue({ status: 'arrived', elapsedMinutes: 8 });
  render(await OperationalCustomerVisits({ ownerId: owner, noticeFixture }));
  expect(screen.queryByText(/Cancellation rehearsal:/)).toBeNull();
});

it('opens a renewed status-only link from the signed-in appointment, not from a receipt or an active link', async () => {
  for (const [key, value] of Object.entries({
    CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED: 'true', ENV_TARGET: 'cloud', VERCEL_ENV: 'production',
    NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL, NEXT_PUBLIC_SITE_URL: 'https://preview.example.test',
    CALMER_REQUEST_PILOT_OWNER_ID: owner, SKIP_CACHE: 'false', REDIS_URL: 'redis://fixture.invalid',
  })) vi.stubEnv(key, value);
  const tokenPath = '/visit#' + reference + '.' + 'A'.repeat(43);
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ trackingPath: tokenPath, expiresAt: '2099-01-02T00:00:00Z' }));
  vi.stubGlobal('fetch', fetchMock);
  stub.limit.mockResolvedValue({ data: [row] });
  render(await OperationalCustomerVisits({ ownerId: owner, visitReference: reference }));
  fireEvent.click(screen.getByRole('button', { name: 'Get a new status link' }));
  const link = await screen.findByRole('link', { name: 'Open new status link' });
  expect(link.getAttribute('href')).toBe(tokenPath);
  expect(link.getAttribute('rel')).toBe('noreferrer');
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/visit-status/renew', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ reference }),
  }));
  cleanup();
  render(await OperationalCustomerVisits({ ownerId: owner, receiptReference: reference }));
  expect(screen.queryByRole('button', { name: 'Get a new status link' })).toBeNull();
  cleanup();
  stub.limit.mockResolvedValue({ data: [{ ...row, intake_context: { ...row.intake_context,
    tracking: { digest: 'a'.repeat(64), expiresAt: '2099-01-02T00:00:00Z' } } }] });
  render(await OperationalCustomerVisits({ ownerId: owner, visitReference: reference }));
  expect(screen.queryByRole('button', { name: 'Get a new status link' })).toBeNull();
});
