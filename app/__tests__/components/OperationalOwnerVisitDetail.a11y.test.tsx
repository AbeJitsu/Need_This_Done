import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Page from '@/app/admin/operations/visit-requests/[reference]/page';
import { planOperationalVisitClock } from '@/lib/operational-visit-clock';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { projectOwnerOperationalCheckout, summarizeOwnerOperationalCheckouts } from '@/lib/owner-operational-checkout-summary';
import { customerApprovedCheckoutMode } from '@/lib/visit-payment-review';
import { readSavedTravelRehearsalForOwner, readTravelRehearsal, travelRehearsalKey } from '@/lib/operational-travel-cancellation-rehearsal';
import { initialVisitWorkflow } from '@/lib/visit-workflow';

const fakes = vi.hoisted(() => ({
  owner: vi.fn(), booking: vi.fn(), clock: vi.fn(), from: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); } }));
vi.mock('@/lib/operator-access', () => ({ requireOperator: fakes.owner }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: fakes.from }) }));
vi.mock('@/lib/operational-visit-booking', async load => ({
  ...await load<typeof import('@/lib/operational-visit-booking')>(), operationalVisitBookingSettings: fakes.booking,
}));
vi.mock('@/lib/operational-visit-clock', async load => ({
  ...await load<typeof import('@/lib/operational-visit-clock')>(), operationalOwnerClockSettings: fakes.clock,
}));
vi.mock('@/components/dashboard/OperationalLifecycleEmailPanel', () => ({ default: () => null }));
vi.mock('@/components/dashboard/OperationalOwnerIntakeAlertStatus', () => ({ default: () => null }));
vi.mock('@/components/dashboard/OperationalCustomerIntakeNoticeStatus', () => ({ default: () => null }));

const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const [owner, customer, reference, agreement, booking, other] = [1, 2, 3, 4, 5, 6].map(uuid);
const at = (m: number) => new Date(Date.parse('2026-12-09T15:00:00Z') + m * 60000).toISOString();
const args = { params: Promise.resolve({ reference }) };

function savedVisit() {
  const time = { start: at(0), end: at(120), scope: 'Organize shelves', revision: 2 };
  const offer = prepareTestMeteredOffer({ estimateMinutes: { travel: 8, work: 30 }, capMinutes: { travel: 10, work: 45 } }, time);
  const consent = snapshotTestMeteredConsent(offer, { agreementId: agreement, userId: customer, consentedAt: at(-5) });
  const workflow = initialVisitWorkflow(at(-45));
  const context = {
    kind: 'visit_request', requestMode: operationalVisitMode, operationalBookingPaymentMode: 'no_charge',
    goals: time.scope, estimatedMinutes: 30,
    workflow: { ...workflow, state: 'accepted', revision: 3, events: [...workflow.events,
      { state: 'under_review', at: at(-30), actor: owner },
      { state: 'accepted', at: at(-10), actor: customer },
      { state: 'accepted', at: at(-5), actor: customer }] },
    timeSuggestion: { id: booking, start: time.start, end: time.end, date: '2026-12-09', time: '10:00', reply: 'works' },
    customerBookedSuggestionId: booking, billingApprovalRevision: 2, meteredBillingOffer: offer, meteredBillingConsentHistory: [consent],
  };
  const row = { id: reference, user_id: customer, email: 'customer@example.invalid', updated_at: at(40),
    visit_scheduled_start: time.start, visit_scheduled_end: time.end, visit_change_request: null, intake_context: context };
  (['depart', 'arrive', 'with_customer', 'pause', 'resume', 'checkout'] as const).forEach((step, i) => {
    const result = planOperationalVisitClock(row, { step, revision: 3 + i, ...(step === 'checkout' ? { confirmCheckout: true } : {}) }, owner,
      Date.parse(at([1, 9, 10, 11, 14, 25][i])));
    if (!result) throw Error('Invalid clock fixture: ' + step);
    Object.assign(row.intake_context, result.next);
  });
  return row;
}

function queryFor(row: ReturnType<typeof savedVisit>) {
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: row }) };
  fakes.from.mockReturnValue(query);
  fakes.booking.mockReturnValue({ ownerId: owner });
  fakes.owner.mockResolvedValue({ id: owner });
  fakes.clock.mockReturnValue({ ownerId: owner });
  return query;
}

afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllEnvs(); });

it('links authenticated owner from visit details to checkout and displays only verified, redacted milestones', async () => {
  queryFor(savedVisit());
  render(await Page(args));
  expect(screen.getByRole('heading', { name: 'Completed visit' })).toBeVisible();
  expect(screen.getByRole('textbox', { name: 'Job reference' })).toHaveValue(reference);
  expect(screen.getByRole('textbox', { name: 'Job reference' })).toHaveAttribute('readonly');
  expect(screen.queryByRole('link', { name: 'Open receipt preview for this job' })).toBeNull();
  expect(screen.getByRole('link', { name: 'Open timer and checkout' })).toHaveAttribute('href', '/admin/operations/clock/' + reference);
  const history = screen.getByRole('region', { name: 'Visit history' });
  expect(history.innerText ?? history.textContent).toContain('Request received');
  expect(history).toHaveTextContent('Time booked');
  expect(history).toHaveTextContent('Booking moved');
  expect(history).toHaveTextContent('Paused');
  expect(history).toHaveTextContent('Resumed');
  expect(history).toHaveTextContent('Checked out');
  expect(history).not.toHaveTextContent(owner);
  expect(history).not.toHaveTextContent(customer);
  expect(history).not.toHaveTextContent('Paid');
});

it('prefills the verified reference only for the isolated expense preview owner', async () => {
  queryFor(savedVisit());
  vi.stubEnv('CALMER_OWNER_EXPENSE_PREVIEW_ENABLED', 'true');
  vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'true');
  vi.stubEnv('SKIP_EMAILS', 'true');
  vi.stubEnv('STRIPE_INVOICE_PROVIDER', 'disabled');
  vi.stubEnv('CALMER_REQUEST_PILOT_OWNER_ID', owner);
  render(await Page(args));
  expect(screen.getByRole('link', { name: 'Open receipt preview for this job' }))
    .toHaveAttribute('href', '/admin/operations/expenses?job=' + reference);
});

it('does not read for another operator or expose clock milestones from unverified evidence', async () => {
  const row = savedVisit();
  const query = queryFor(row);
  fakes.owner.mockResolvedValueOnce({ id: other });
  await expect(Page(args)).rejects.toThrow('not found');
  expect(query.maybeSingle).not.toHaveBeenCalled();
  const context = row.intake_context as Record<string, unknown>;
  const savedClock = context.operationalVisitClock as { events: { actorId: string }[] };
  savedClock.events[0].actorId = other;
  render(await Page(args));
  const history = screen.getByRole('region', { name: 'Visit history' });
  expect(history).toHaveTextContent('Time booked');
  expect(history).not.toHaveTextContent('Checked out');
  expect(history).not.toHaveTextContent('Paused');
});

it('keeps exact billing-review totals separate from no-charge totals and excludes invalid or pinned checkout rows', () => {
  const ordinary = savedVisit();
  const paidMode = savedVisit();
  paidMode.intake_context.operationalBookingPaymentMode = customerApprovedCheckoutMode;
  const clockNow = Date.parse(at(45));
  const observed = projectOwnerOperationalCheckout(ordinary, owner, clockNow);
  const reviewed = projectOwnerOperationalCheckout(paidMode, owner, clockNow);
  expect(observed?.outcome).toBe('completed');
  expect(reviewed).toMatchObject({ ...observed, outcome: 'payment_review' });
  expect(reviewed).not.toHaveProperty('paid');
  const projection = (row: ReturnType<typeof savedVisit>) => {
    const data = row.intake_context as Record<string, unknown>;
    return { user_id: row.user_id, visit_scheduled_start: row.visit_scheduled_start, visit_scheduled_end: row.visit_scheduled_end,
      visit_change_request: row.visit_change_request, request_mode: data.requestMode, kind: data.kind,
      goals: data.goals, approval_revision: data.billingApprovalRevision, offer: data.meteredBillingOffer,
      booking_id: data.customerBookedSuggestionId, suggestion: data.timeSuggestion,
      consent_history: data.meteredBillingConsentHistory, workflow: data.workflow, workflow_state: 'completed',
      operational_clock: data.operationalVisitClock, payment_mode: data.operationalBookingPaymentMode,
    };
  };
  const payment = projection(paidMode);
  const summary = summarizeOwnerOperationalCheckouts([
    projection(ordinary), payment, { ...payment, operational_clock: null },
    { ...payment, test_card_fixture: true }, { ...payment, hosted_card_fixture: true },
  ], owner, clockNow);
  expect(summary).toMatchObject({ completed: 1, needsReview: 1, totalCents: 2100,
    paymentReview: { completed: 1, totalCents: 2100, travelCents: 800, onSiteCents: 1300 } });
});

it('restores the exact fictional en-route choice after checkout without authorizing a new quote or charge', () => {
  const row = savedVisit();
  const pin = { origin: 'http://localhost:3000', visitId: reference, ownerId: owner, userId: customer };
  const snapshot = { kind: 'simulated_travel_cancellation', revision: 4, capturedAt: at(4), travelMinutes: 3, travelCents: 300 };
  const fixture = { ...row, intake_context: { ...row.intake_context, [travelRehearsalKey]: snapshot } };
  const clockNow = Date.parse(at(45));
  // The normal receipt read still cannot offer a mutable cancellation after checkout.
  expect(readTravelRehearsal(fixture, pin, clockNow)).toBeNull();
  expect(readSavedTravelRehearsalForOwner(fixture, pin, clockNow)).toEqual(snapshot);
  expect(readSavedTravelRehearsalForOwner({ ...fixture, email: 'customer@example.com' }, pin, clockNow)).toBeNull();
  expect(readSavedTravelRehearsalForOwner(fixture, { ...pin, userId: other }, clockNow)).toBeNull();
  for (const invalid of [{ travelCents: 301 }, { revision: 8 }, { capturedAt: at(10) }]) {
    expect(readSavedTravelRehearsalForOwner({ ...fixture, intake_context: {
      ...fixture.intake_context, [travelRehearsalKey]: { ...snapshot, ...invalid },
    } }, pin, clockNow)).toBeNull();
  }
});

it('projects only a versioned saved helper preference in owner detail', async () => {
  const row = savedVisit();
  const context = Object.assign(row.intake_context, { providerPreference: { version: 1, helper: 'Andrea' } });
  try {
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_HELPER_PREFERENCE_ENABLED', 'true');
    queryFor(row);
    const view = render(await Page(args));
    expect(screen.getByText('Andrea').parentElement).toHaveTextContent('Preference only; no helper assigned.');
    view.unmount();
    context.providerPreference.version = 99;
    queryFor(row);
    render(await Page(args));
    expect(screen.queryByText('Andrea')).toBeNull();
  } finally { vi.unstubAllEnvs(); }
});
