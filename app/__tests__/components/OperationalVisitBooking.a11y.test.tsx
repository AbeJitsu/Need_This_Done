import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import OperationalVisitBooking from '@/components/public/OperationalVisitBooking';
import OperationalVisitProposal from '@/components/dashboard/OperationalVisitProposal';
import { visitMeteredRates } from '@/lib/visit-pricing';

const { refresh, verifyBank } = vi.hoisted(() => ({ refresh: vi.fn(), verifyBank: vi.fn() }));
vi.mock('@/lib/stripe-visit-bank-verification', () => ({ runVisitBankVerification: verifyBank }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
const reference = '00000000-0000-4000-8000-000000000001';
const suggestionId = '00000000-0000-4000-8000-000000000002';
const quote = { suggestionId, revision: 2, start: '2026-12-10T15:00:00Z', end: '2026-12-10T16:00:00Z',
  estimateMinutes: { work: 30, travel: 10 }, capMinutes: { work: 60, travel: 20 }, rates: visitMeteredRates,
  scope: 'Organize kitchen cupboards', charge: 'disabled' };
const json = (payload: unknown, status = 200) => Response.json(payload, { status });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); refresh.mockClear(); });

describe('ordinary no-charge booking controls', () => {
  it('reserves only after explicit consent to the exact fictional hold', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json({ ...quote, cardSetup: 'test_verified', simulateCardSetup: true,
      fictionalBookingHold: { amountCents: 5000, version: 'visit_booking_hold_v1' } }))
      .mockResolvedValueOnce(json({ booked: true, revision: quote.revision + 1, charge: 'disabled' }));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitBooking reference="visit-ref" />);
    const button = await screen.findByRole('button', { name: 'Reserve this test time' });
    expect(button).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /fictional booking hold/ }));
    expect(button).toBeEnabled();
    fireEvent.click(button);
    await screen.findByText('Test visit reserved. No payment was taken.');
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({
      action: 'accept', acceptNoChargeTerms: true,
      fictionalHoldConsent: { amountCents: 5000, policyVersion: 'visit_booking_hold_v1', renewAfterExpiry: true },
    });
  });

  it('requires explicit agreement and sends only the shown decision revision', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json(quote)).mockResolvedValueOnce(json({ booked: true, revision: 3, charge: 'disabled' }));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitBooking reference={reference} />);
    const button = await screen.findByRole('button', { name: 'Reserve this time' });
    expect(button).toBeDisabled();
    expect(screen.getByText(/estimated total \$40\./i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(button);
    expect(await screen.findByText('Visit reserved. No payment was taken.')).toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
      action: 'accept', revision: 2, suggestionId, termsVersion: visitMeteredRates.version, acceptNoChargeTerms: true,
    });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('keeps reservation disabled when verified setup is missing but leaves decline available', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json({ ...quote, cardSetup: 'required' }));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitBooking reference={reference} />);
    const button = await screen.findByRole('button', { name: 'Reserve this time' });
    fireEvent.click(screen.getByRole('checkbox'));
    expect(button).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Decline this time' })).toBeEnabled();
    expect(screen.getByText('A verified card is required before booking. This time is not reserved.')).toBeVisible();
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('keeps the quote visible and does not claim a booking when the server requires card setup', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json(quote)).mockResolvedValueOnce(json({ code: 'card_setup_required' }, 428));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitBooking reference={reference} />);
    const button = await screen.findByRole('button', { name: 'Reserve this time' });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('This time has not been reserved');
    expect(button).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Verify fictional card' })).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('verifies the local fictional card before a separate reservation decision', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json({ ...quote, cardSetup: 'required', simulateCardSetup: true }))
      .mockResolvedValueOnce(json({ cardSetup: 'test_verified', revision: 2, charge: 'disabled' }))
      .mockResolvedValueOnce(json({ booked: true, revision: 3, charge: 'disabled' }));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitBooking reference={reference} />);
    const setup = await screen.findByRole('button', { name: 'Verify fictional card' });
    const reserve = screen.getByRole('button', { name: 'Reserve this time' });
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(reserve).toBeDisabled();
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(setup);
    await screen.findByText('Fictional card verified. This time has not been reserved.');
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ action: 'simulate_card_setup', revision: 2, suggestionId });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(refresh).not.toHaveBeenCalled();
    expect(reserve).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(reserve).toBeEnabled();
    fireEvent.click(reserve);
    await screen.findByText('Visit reserved. No payment was taken.');
    expect(JSON.parse(fetcher.mock.calls[2][1].body)).toMatchObject({ action: 'accept', revision: 2, suggestionId });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it.each([
    { cardSetup: 'test_verified', revision: 3, charge: 'disabled' },
    { cardSetup: 'test_verified', revision: 2, charge: 'disabled', booked: true },
  ])('keeps reservation blocked when fictional setup returns mismatched evidence (%j)', async response => {
    const fetcher = vi.fn().mockResolvedValueOnce(json({ ...quote, cardSetup: 'required', simulateCardSetup: true }))
      .mockResolvedValueOnce(json(response));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitBooking reference={reference} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Verify fictional card' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify the fictional card.');
    expect(screen.getByRole('button', { name: 'Reserve this time' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Verify fictional card' })).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('does not claim success when a stale decline is rejected and removes the old controls', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json(quote)).mockResolvedValueOnce(json({}, 409));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitBooking reference={reference} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Decline this time' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify your choice');
    expect(screen.queryByRole('button', { name: 'Reserve this time' })).not.toBeInTheDocument();
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ action: 'decline', revision: 2, suggestionId });
    expect(refresh).not.toHaveBeenCalled();
  });

  it.each([true, false])('requires both Eastern fields and confirms a saved alternate only with matching evidence (%s)', async (confirmed) => {
    const result = { booked: false, revision: 3, charge: 'disabled', ...(confirmed ? { alternateRequested: true } : {}) };
    const fetcher = vi.fn().mockResolvedValueOnce(json(quote)).mockResolvedValueOnce(json(result));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitBooking reference={reference} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Request another time' }));
    const submit = screen.getByRole('button', { name: 'Send preferred time' });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Preferred date (Eastern)'), { target: { value: '2026-12-11' } });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Preferred time (Eastern)'), { target: { value: '11:30' } });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    if (confirmed) {
      expect(await screen.findByText('Your preferred time was saved for review. No appointment was booked.')).toBeInTheDocument();
      expect(refresh).toHaveBeenCalledOnce();
    } else {
      expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify your choice');
      expect(refresh).not.toHaveBeenCalled();
    }
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
      action: 'decline', revision: 2, suggestionId, alternate: { date: '2026-12-11', time: '11:30' },
    });
  });

  it('renders no decision if the API does not certify no-charge', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ ...quote, charge: 'enabled' })));
    render(<OperationalVisitBooking reference={reference} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the visit proposal');
    expect(screen.queryByRole('button', { name: 'Reserve this time' })).not.toBeInTheDocument();
  });

  it('uses configured numeric constraints and posts a bounded proposal without collecting payment', async () => {
    const fetcher = vi.fn().mockResolvedValue(json({ proposed: true, revision: 2, suggestionId, charge: 'disabled' }));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitProposal reference={reference} revision={1} estimatedWork={30} preferredDate="2026-12-10" />);
    fireEvent.change(screen.getByLabelText('Start time (Eastern)'), { target: { value: '10:00' } });
    fireEvent.change(screen.getByLabelText('Estimated travel minutes'), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText('Travel cap in minutes'), { target: { value: '20' } });
    const button = screen.getByRole('button', { name: 'Save proposal' });
    fireEvent.submit(button.closest('form')!);
    await waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
      action: 'propose', revision: 1, date: '2026-12-10', time: '10:00', quotedTravelMinutes: 12, caps: { travel: 20, work: 30 },
    });
    expect(await screen.findByRole('status')).toHaveTextContent('No booking, charge or email yet.');
  });
});

const stripeQuote = { ...quote, cardSetup: 'required', stripeTestCardSetup: true };

it('prepares an explicitly scoped checkout link without verifying, reserving, or visiting Stripe', async () => {
  const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_Fictional#fixture';
  const fetcher = vi.fn().mockResolvedValueOnce(json(stripeQuote))
    .mockResolvedValueOnce(json({ outcome: 'card_setup_started', checkoutUrl }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitBooking reference={reference} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Prepare Stripe test card setup' }));
  const link = await screen.findByRole('link', { name: 'Open Stripe test checkout' });
  expect(link).toHaveAttribute('href', checkoutUrl);
  expect(link).toHaveAttribute('rel', 'noreferrer');
  expect(screen.getByRole('button', { name: 'Check card setup' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Reserve this time' })).toBeDisabled();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][0]).toBe(`/api/visit-requests/operational/booking/${reference}`);
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ action: 'start_stripe_test_card_setup', revision: 2, suggestionId });
  expect(refresh).not.toHaveBeenCalled();
});

it.each(['http://checkout.stripe.com/c/pay/cs_test_Fictional', 'https://checkout.stripe.com.example.org/c/pay/cs_test_Fictional'])(
  'rejects a noncanonical Stripe checkout link', async checkoutUrl => {
    const fetcher = vi.fn().mockResolvedValueOnce(json(stripeQuote))
      .mockResolvedValueOnce(json({ outcome: 'card_setup_started', checkoutUrl }));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitBooking reference={reference} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Prepare Stripe test card setup' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not prepare Stripe test setup');
    expect(screen.queryByRole('link', { name: 'Open Stripe test checkout' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Reserve this time' })).toBeDisabled();
    expect(fetcher).toHaveBeenCalledTimes(2);
  },
);

it('requires saved Stripe verification on return before a separate reservation decision', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json({ ...stripeQuote, stripeTestCardStarted: true }))
    .mockResolvedValueOnce(json({ outcome: 'card_setup_verified', cardSetup: { status: 'test_verified' } }))
    .mockResolvedValueOnce(json({ booked: true, revision: 3, charge: 'disabled' }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitBooking reference={reference} />);
  const verify = await screen.findByRole('button', { name: 'Check card setup' });
  const reserve = screen.getByRole('button', { name: 'Reserve this time' });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(reserve).toBeDisabled();
  expect(screen.getByRole('checkbox')).toBeDisabled();
  fireEvent.click(verify);
  await screen.findByText('Stripe test card verified. This time has not been reserved.');
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ action: 'verify_stripe_test_card_setup', revision: 2, suggestionId });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(refresh).not.toHaveBeenCalled();
  expect(reserve).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(reserve);
  await screen.findByText('Visit reserved. No payment was taken.');
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toMatchObject({ action: 'accept', revision: 2, suggestionId });
});

it('accepts neither an unverified Stripe result nor an outcome that claims a booking', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json({ ...stripeQuote, stripeTestCardStarted: true }))
    .mockResolvedValueOnce(json({ outcome: 'card_setup_verified', cardSetup: { status: 'test_verified' }, booked: true }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitBooking reference={reference} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Check card setup' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify Stripe test setup.');
  expect(screen.getByRole('button', { name: 'Reserve this time' })).toBeDisabled();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('reopens a saved setup after reload without treating it as verified', async () => {
  const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_Fictional';
  const fetcher = vi.fn().mockResolvedValueOnce(json({ ...stripeQuote, stripeTestCardStarted: true }))
    .mockResolvedValueOnce(json({ outcome: 'card_setup_started', checkoutUrl }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitBooking reference={reference} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Reopen Stripe test checkout' }));
  expect(await screen.findByRole('link', { name: 'Open Stripe test checkout' })).toHaveAttribute('href', checkoutUrl);
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ action: 'start_stripe_test_card_setup', revision: 2, suggestionId });
  expect(screen.getByRole('button', { name: 'Check card setup' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Reserve this time' })).toBeDisabled();
});


it('in the hosted preview, allows only explicit no-charge reservation after Stripe card verification', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json({ ...stripeQuote, stripeTestCardStarted: true }))
    .mockResolvedValueOnce(json({ outcome: 'card_setup_verified', cardSetup: { status: 'test_verified' } }))
    .mockResolvedValueOnce(json({ booked: true, revision: 3, charge: 'disabled' }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitBooking reference={reference} hostedTestCard />);
  const verify = await screen.findByRole('button', { name: 'Check card setup' });
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByRole('button', { name: /reserve|decline|request another time/i })).toBeNull();
  fireEvent.click(verify);
  const reserve = await screen.findByRole('button', { name: 'Reserve this test time' });
  expect(reserve).toBeDisabled();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('button', { name: /decline|request another time/i })).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: /without authorizing payment/i }));
  fireEvent.click(reserve);
  await screen.findByText('Test visit reserved. No payment was taken.');
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toMatchObject({ action: 'accept', acceptNoChargeTerms: true });
});

it('does not expose any hosted-preview actions without an explicitly verified Stripe test profile', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json({ ...quote, cardSetup: 'test_verified', simulateCardSetup: true }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitBooking reference={reference} hostedTestCard />);
  await screen.findByText('No eligible test quote is available.');
  expect(screen.queryByRole('button')).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

describe('Ordinary booking when secure card setup is unavailable', () => {
  const unavailableQuote = { ...quote, cardSetup: 'required', cardSetupUnavailable: true };

  it('shows an unreserved quote with decline and alternate, but no reservation or fake setup controls', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json(unavailableQuote))
      .mockResolvedValueOnce(json({ booked: false, revision: 3, charge: 'disabled', alternateRequested: true }));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitBooking reference={reference} />);
    expect(await screen.findByText('This time isn’t reserved. You can ask for another time while secure card setup is unavailable.')).toBeVisible();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /reserve|fictional|stripe/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Decline this time' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Request another time' }));
    fireEvent.change(screen.getByLabelText('Preferred date (Eastern)'), { target: { value: '2026-12-11' } });
    fireEvent.change(screen.getByLabelText('Preferred time (Eastern)'), { target: { value: '11:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send preferred time' }));
    await screen.findByText('Your preferred time was saved for review. No appointment was booked.');
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
      action: 'decline', revision: 2, suggestionId, alternate: { date: '2026-12-11', time: '11:30' },
    });
  });

  it('withdraws stale reservation controls after 428 and requires a fresh quote before another attempt', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json(quote))
      .mockResolvedValueOnce(json({ code: 'card_setup_unavailable' }, 428))
      .mockResolvedValueOnce(json({ ...unavailableQuote, revision: 3, scope: 'Updated quote scope' }));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitBooking reference={reference} />);
    const button = await screen.findByRole('button', { name: 'Reserve this time' });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('This time isn’t reserved');
    expect(screen.queryByRole('button', { name: /reserve|fictional|stripe/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Request another time' })).toBeEnabled();
    expect(fetcher).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Reload quote' }));
    expect(await screen.findByText('Visit scope: Updated quote scope')).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reserve this time' })).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls[2][1].method).toBeUndefined();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('rejects contradictory unavailable and simulated setup capabilities', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({ ...unavailableQuote, simulateCardSetup: true })));
    render(<OperationalVisitBooking reference={reference} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the visit proposal');
    expect(screen.queryByRole('button', { name: /reserve|fictional|stripe/i })).toBeNull();
  });
});

describe('Ordinary Stripe setup rehearsal', () => {
  const ordinaryQuote = { ...quote, cardSetup: 'required', ordinaryStripeTestCardSetup: true };
  const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_Ordinary#fixture';

  it('starts and verifies only on explicit clicks without ever allowing reservation', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json(ordinaryQuote))
      .mockResolvedValueOnce(json({ outcome: 'card_setup_started', checkoutUrl }))
      .mockResolvedValueOnce(json({ outcome: 'card_setup_verified', cardSetup: { status: 'test_verified' } }));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitBooking reference={reference} />);
    const prepare = await screen.findByRole('button', { name: 'Prepare Stripe test card setup' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /reserve|fictional/i })).toBeNull();
    fireEvent.click(prepare);
    expect(await screen.findByRole('link', { name: 'Open Stripe test card setup' })).toHaveAttribute('href', checkoutUrl);
    fireEvent.click(screen.getByRole('button', { name: 'Check card setup' }));
    await screen.findByText('Stripe test card verified. No appointment was reserved and no payment was authorized.');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /reserve/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Request another time' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Decline this time' })).toBeEnabled();
    expect(fetcher.mock.calls.slice(1).map(([, init]) => JSON.parse(init.body))).toEqual([
      { action: 'start_ordinary_stripe_test_card_setup', revision: 2, suggestionId },
      { action: 'verify_ordinary_stripe_test_card_setup', revision: 2, suggestionId },
    ]);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('shows persisted verification as test-only with no return setup or reservation controls', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json({ ...ordinaryQuote, cardSetup: 'test_verified' }));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitBooking reference={reference} />);
    await screen.findByText('Test card setup verified. You won’t be charged.');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /reserve|card setup/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Decline this time' })).toBeEnabled();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('rejects unsafe setup links and refreshes the saved ordinary setup state without repeating the action', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json(ordinaryQuote))
      .mockResolvedValueOnce(json({ outcome: 'card_setup_started', checkoutUrl: 'https://not-stripe.example/c/pay/cs_test_Fictional' }))
      .mockResolvedValueOnce(json({ ...ordinaryQuote, ordinaryStripeTestCardStarted: true }));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitBooking reference={reference} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Prepare Stripe test card setup' }));
    await screen.findByRole('alert');
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button', { name: /reserve|prepare/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reload quote' }));
    await screen.findByRole('button', { name: 'Check card setup' });
    expect(fetcher.mock.calls[2][1].method).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});

it('checks availability after ordinary test card verification without offering to reserve', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json({
    ...quote, cardSetup: 'test_verified', ordinaryStripeTestCardSetup: true,
  })).mockResolvedValueOnce(json({
    outcome: 'test_availability_checked', revision: 2, reserved: false, charge: 'disabled',
  }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitBooking reference={reference} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Check test availability' }));
  expect(await screen.findByText('This time passed the availability check. It was not reserved and no payment was taken.')).toBeVisible();
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
    action: 'check_ordinary_stripe_test_availability', revision: 2, suggestionId,
  });
  expect(screen.queryByRole('button', { name: /reserve/i })).toBeNull();
  expect(refresh).not.toHaveBeenCalled();
});

it('saves an explicit ordinary test acceptance without presenting it as a booking', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json({
    ...quote, cardSetup: 'test_verified', ordinaryStripeTestCardSetup: true,
  })).mockResolvedValueOnce(json({
    outcome: 'test_quote_accepted', revision: 2, reserved: false, charge: 'disabled',
  }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitBooking reference={reference} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Accept test quote without booking' }));
  expect(await screen.findByText('Test quote acceptance saved. No time was reserved and no payment was taken.')).toBeVisible();
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
    action: 'accept_ordinary_stripe_test_quote', revision: 2, suggestionId,
    acceptNoChargeTerms: true, termsVersion: quote.rates.version,
  });
  expect(screen.queryByRole('button', { name: /reserve|accept test quote/i })).toBeNull();
  expect(refresh).not.toHaveBeenCalled();
});

it('connects regular setup to Stripe and requires a separate no-charge reservation click', async () => {
  const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_live_Fictional';
  const fetcher = vi.fn()
    .mockResolvedValueOnce(json({ ...quote, cardSetup: 'required', ordinaryLiveCardSetup: true, ordinaryLiveReservation: true }))
    .mockResolvedValueOnce(json({ outcome: 'card_setup_started', checkoutUrl, charge: 'disabled' }))
    .mockResolvedValueOnce(json({ outcome: 'card_setup_verified', cardSetup: { status: 'verified' }, charge: 'disabled' }))
    .mockResolvedValueOnce(json({ booked: true, revision: 3, charge: 'disabled' }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitBooking reference={reference} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Set up card' }));
  expect(await screen.findByRole('link', { name: 'Open Stripe card setup' })).toHaveAttribute('href', checkoutUrl);
  expect(screen.getByRole('button', { name: 'Reserve this time' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Check card setup' }));
  expect(await screen.findByText('Card setup verified. No payment was taken.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Reserve this time' })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Reserve this time' }));
  expect(await screen.findByText('Visit reserved. No payment was taken.')).toBeVisible();
  expect(fetcher.mock.calls.slice(1).map(([, options]) => JSON.parse(options.body).action)).toEqual([
    'start_ordinary_live_card_setup', 'verify_ordinary_live_card_setup', 'accept',
  ]);
});

it('does not offer a reservation when only regular card setup is enabled', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ ...quote, cardSetup: 'verified', ordinaryLiveCardSetup: true })));
  render(<OperationalVisitBooking reference={reference} />);
  expect(await screen.findByText('Reservations aren’t open for this quote yet.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Reserve this time' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Request another time' })).toBeEnabled();
});

it('clears verified card status and disables reservation when replacing a card', async () => {
  const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_live_Replacement';
  const fetcher = vi.fn().mockResolvedValueOnce(json({
    ...quote, cardSetup: 'verified', ordinaryLiveCardSetup: true, ordinaryLiveReservation: true,
  })).mockResolvedValueOnce(json({ outcome: 'card_setup_started', checkoutUrl, charge: 'disabled' }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitBooking reference={reference} />);
  const replace = await screen.findByRole('button', { name: 'Replace an expired or removed card' });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(replace);
  expect(await screen.findByRole('link', { name: 'Open Stripe card setup' })).toHaveAttribute('href', checkoutUrl);
  expect(screen.queryByText('Card setup verified. No payment was taken.')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Reserve this time' })).toBeDisabled();
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ action: 'start_ordinary_live_card_setup', suggestionId });
});

it('requires accepting distinct final-total review terms before reserving', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json({ ...quote, cardSetup: 'verified', ordinaryLiveCardSetup: true,
    ordinaryLiveReservation: true, reviewTermsVersion: 'visit_total_review_v1' }))
    .mockResolvedValueOnce(json({ booked: true, revision: 3, charge: 'disabled' }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitBooking reference={reference} />);
  const agreement = await screen.findByRole('checkbox', { name: /review the final total after the visit/i });
  const reserve = screen.getByRole('button', { name: 'Reserve this time' });
  expect(reserve).toBeDisabled();
  fireEvent.click(agreement);
  fireEvent.click(reserve);
  expect(await screen.findByText('Visit reserved. No payment was taken.')).toBeVisible();
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({
    action: 'accept_visit_total_review', acceptTotalReviewTerms: true, reviewTermsVersion: 'visit_total_review_v1',
  });
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).not.toHaveProperty('acceptNoChargeTerms');
});


describe('private Stripe booking hold', () => {
  const holdQuote = { ...quote, cardSetup: 'test_verified', ordinaryStripeTestCardSetup: true,
    ordinaryStripeTestBookingHold: { amountCents: 5000, version: 'visit_booking_hold_v1', consentSaved: false, attemptRecorded: false } };
  const holdResult = { revision: 2, amountCents: 5000, reserved: false, charge: 'disabled' };
  it('requires explicit $50 consent and then a verified hold before fake quote acceptance', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json(holdQuote))
      .mockResolvedValueOnce(json({ ...holdResult, outcome: 'test_hold_consent_saved' }))
      .mockResolvedValueOnce(json({ ...holdResult, outcome: 'test_hold_verified' }))
      .mockResolvedValueOnce(json({ revision: 2, reserved: false, charge: 'disabled', outcome: 'test_quote_accepted' }));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitBooking reference={reference} />);
    const authorize = await screen.findByRole('button', { name: 'Place $50 test hold' });
    const accept = screen.getByRole('button', { name: 'Accept test quote without booking' });
    expect(authorize).toBeDisabled();
    expect(accept).toBeDisabled();
    expect(fetcher).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('checkbox', { name: /renewal only after expiration/i }));
    fireEvent.click(authorize);
    fireEvent.click(authorize);
    await screen.findByText('Test hold verified. No payment was taken.');
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
      action: 'authorize_ordinary_stripe_test_booking_hold', revision: 2, suggestionId,
      amountCents: 5000, holdTermsVersion: 'visit_booking_hold_v1', acceptTestBookingHold: true, renewAfterExpiry: true,
    });
    expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({
      action: 'start_ordinary_stripe_test_booking_hold', revision: 2, suggestionId,
    });
    fireEvent.click(accept);
    expect(await screen.findByText('Test quote acceptance saved. No time was reserved and no payment was taken.')).toBeVisible();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('offers explicit replacement only after the saved generation is confirmed expired', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json({ ...holdQuote,
      ordinaryStripeTestBookingHold: { ...holdQuote.ordinaryStripeTestBookingHold, consentSaved: true, attemptRecorded: true },
    })).mockResolvedValueOnce(json({ ...holdResult, outcome: 'test_hold_expired', expiredGeneration: 1 }))
      .mockResolvedValueOnce(json({ ...holdResult, outcome: 'test_hold_verified' }));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitBooking reference={reference} />);
    const check = await screen.findByRole('button', { name: 'Check test hold' });
    expect(screen.queryByRole('button', { name: 'Renew expired test hold' })).not.toBeInTheDocument();
    fireEvent.click(check);
    const renew = await screen.findByRole('button', { name: 'Renew expired test hold' });
    expect(fetcher).toHaveBeenCalledTimes(2);
    fireEvent.click(renew);
    fireEvent.click(renew);
    expect(await screen.findByText('Test hold verified. No payment was taken.')).toBeVisible();
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({
      action: 'renew_ordinary_stripe_test_booking_hold', revision: 2, suggestionId, expiredGeneration: 1,
    });
  });

  it('uses a status-only read after reload and does not accept a bank challenge as a hold', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json({ ...holdQuote,
      ordinaryStripeTestBookingHold: { ...holdQuote.ordinaryStripeTestBookingHold, consentSaved: true, attemptRecorded: true },
    })).mockResolvedValueOnce(json({ ...holdResult, outcome: 'test_hold_bank_verification_required' }))
      .mockResolvedValueOnce(json({ outcome: 'verify_test_hold_with_bank', revision: 2, amountCents: 5000,
        account: 'acct_Fake', publishableKey: 'pk_test_Fake', clientSecret: 'pi_Fake_secret_Fake' }))
      .mockResolvedValueOnce(json({ ...holdResult, outcome: 'test_hold_bank_verification_required' }))
      .mockResolvedValueOnce(json({ ...holdResult, outcome: 'test_hold_verified' }));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitBooking reference={reference} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Check test hold' }));
    expect(await screen.findByText(/Stripe needs bank verification/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Accept test quote without booking' })).toBeDisabled();
    expect(JSON.parse(fetcher.mock.calls[1][1].body).action).toBe('read_ordinary_stripe_test_booking_hold');
    verifyBank.mockRejectedValueOnce(new Error('The test bank dialog closed'));
    fireEvent.click(screen.getByRole('button', { name: 'Verify test hold with bank' }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Check test hold' })).toBeEnabled());
    expect(verifyBank).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Accept test quote without booking' })).toBeDisabled();
    expect(fetcher.mock.calls.slice(2).map(call => JSON.parse(call[1].body).action)).toEqual([
      'start_ordinary_stripe_test_hold_bank_verification', 'read_ordinary_stripe_test_booking_hold',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Check test hold' }));
    expect(await screen.findByText('Test hold verified. No payment was taken.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Accept test quote without booking' })).toBeEnabled();
  });
});

it('keeps a temporary hold separate from booking and rereads after bank verification', async () => {
  const hold = { amountCents: 5000, version: 'visit_booking_hold_v1', attemptRecorded: false };
  const current = { revision: 2, amountCents: 5000, reserved: false };
  const handoff = { outcome: 'verify_live_hold_with_bank', revision: 2, amountCents: 5000, account: 'acct_Fictional',
    publishableKey: 'pk_live_Fictional', clientSecret: 'pi_Fictional_secret_Fictional' };
  verifyBank.mockResolvedValue(undefined);
  const fetcher = vi.fn().mockResolvedValueOnce(json({ ...quote, cardSetup: 'verified', ordinaryLiveCardSetup: true,
    ordinaryLiveReservation: true, reviewTermsVersion: 'visit_total_review_v1', ordinaryLiveBookingHold: hold }))
    .mockResolvedValueOnce(json({ ...current, outcome: 'live_hold_bank_verification_required' }))
    .mockResolvedValueOnce(json(handoff))
    .mockResolvedValueOnce(json({ ...current, outcome: 'live_hold_verified' }))
    .mockResolvedValueOnce(json({ booked: true, revision: 3, charge: 'disabled' }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitBooking reference={reference} />);
  const book = await screen.findByRole('button', { name: 'Reserve this time' });
  const place = screen.getByRole('button', { name: 'Place temporary card hold' });
  fireEvent.click(screen.getByRole('checkbox', { name: /agree to this time and these rates/i }));
  expect(book).toBeDisabled();
  expect(place).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /agree to the hold/i }));
  fireEvent.click(place);
  fireEvent.click(await screen.findByRole('button', { name: 'Verify hold with your bank' }));
  await screen.findByText('Card hold verified. You can now reserve this time.');
  expect(refresh).not.toHaveBeenCalled();
  expect(book).toBeEnabled();
  fireEvent.click(book);
  await screen.findByText('Visit reserved. No payment was taken.');
  expect(verifyBank).toHaveBeenLastCalledWith(handoff);
  expect(fetcher.mock.calls.slice(1).map(([, request]) => JSON.parse(request.body).action)).toEqual([
    'authorize_ordinary_live_booking_hold', 'verify_ordinary_live_booking_hold_with_bank',
    'read_ordinary_live_booking_hold', 'accept_visit_total_review',
  ]);
});
