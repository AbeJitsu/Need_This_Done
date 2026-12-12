import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Page from '@/app/admin/operations/visit-requests/[reference]/page';
import { planOperationalVisitClock } from '@/lib/operational-visit-clock';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { operationalVisitMode } from '@/lib/operational-visit-access';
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

afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('links authenticated owner from visit details to checkout and displays only verified, redacted milestones', async () => {
  queryFor(savedVisit());
  render(await Page(args));
  expect(screen.getByRole('heading', { name: 'Completed visit' })).toBeVisible();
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
