import { takeRepeatVisitPreference } from '@/lib/repeat-visit-preference';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import OperationalVisitReceipt from '@/components/public/OperationalVisitReceipt';

const bank = vi.hoisted(() => vi.fn());
vi.mock('@/lib/stripe-visit-bank-verification', () => ({ runVisitBankVerification: bank }));

const initial = { revision: 4, outcome: 'completed', travelMinutes: 15, onSiteMinutes: 30,
  travelCents: 1500, onSiteCents: 3000, totalCents: 4500, rebookingDismissed: false, payment: 'not_collected', rating: null, review: null, tipAllowed: true, tip: null };
const endpoint = '/api/visit-requests/operational/receipt/receipt-ref';
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Customer visit summary', () => {
  it('verifies the latest revision before saving an optional tip and offers next-visit choices', async () => {
    const request = vi.fn().mockResolvedValueOnce(json(initial))
      .mockResolvedValueOnce(json({ ...initial, revision: 5, rating: 'happy' }))
      .mockResolvedValueOnce(json({ ...initial, revision: 6, rating: 'happy', tip: { percent: 15, cents: 450 } }))
      .mockResolvedValueOnce(json({ ...initial, revision: 7, rating: 'happy', tip: { percent: 15, cents: 450 }, rebookingDismissed: true }));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" />);
    expect(await screen.findByText('No payment was collected.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Happy' }));
    await screen.findByText('Thanks for your feedback: Happy.');
    fireEvent.click(screen.getByText('Optional tip', { exact: true }));
    fireEvent.click(screen.getByLabelText('15% ($4.5)'));
    fireEvent.click(screen.getByRole('button', { name: 'Save tip choice' }));
    await screen.findByText('Tip choice saved: $4.5. No payment was collected.');
    expect(request).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({
      body: JSON.stringify({ action: 'tip', percent: 15, revision: 5 }),
    }));
    expect(screen.getByRole('link', { name: 'Choose a date and time' }).getAttribute('href')).toBe('/booking?next-visit=1#quote-date');
    fireEvent.click(screen.getByRole('button', { name: 'Not for now' }));
    await screen.findByText('No new visit was requested.');
    expect(request).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({
      body: JSON.stringify({ action: 'dismiss_rebooking', revision: 6 }),
    }));
  });

  it('suggests 7% without saving anything and lets the customer explicitly select No tip', async () => {
    const request = vi.fn().mockResolvedValueOnce(json(initial))
      .mockResolvedValueOnce(json({ ...initial, revision: 5, tip: { percent: 0, cents: 0 } }));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" />);
    fireEvent.click(await screen.findByText('Optional tip', { exact: true }));
    expect(screen.getByRole('radio', { name: /^7%/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^15%/ })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: /^25%/ })).not.toBeChecked();
    expect(screen.getByText(/Thanks for having us over/)).toBeVisible();
    expect(screen.getByText(/we’re just as glad you chose us/i)).toBeVisible();
    const none = screen.getByRole('radio', { name: 'No tip' });
    expect(none).not.toBeChecked();
    fireEvent.click(none);
    expect(request).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Save tip choice' }));
    expect(await screen.findByText('No tip selected. No payment was collected.')).toBeVisible();
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ action: 'tip', percent: 0, revision: 4 });
  });

  it('keeps public sharing unchecked and saves an anonymous review only with permission', async () => {
    const review = { permission: 'anonymous', comment: 'Very helpful' };
    const request = vi.fn().mockResolvedValueOnce(json({ ...initial, rating: 'happy' }))
      .mockResolvedValueOnce(json({ ...initial, revision: 5, rating: 'happy', review }))
      .mockResolvedValueOnce(json({ ...initial, revision: 6, rating: 'happy', review: { ...review, permission: 'private' } }));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" />);
    fireEvent.click(await screen.findByText('Leave a comment (optional)'));
    const permission = screen.getByRole('checkbox', { name: 'You may share this review on your website or social media.' }) as HTMLInputElement;
    expect(permission.checked).toBe(false);
    fireEvent.change(screen.getByLabelText('Your comment'), { target: { value: 'Very helpful' } });
    fireEvent.click(permission);
    expect(screen.queryByLabelText('Public display name')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save comment' }));
    await screen.findByText('Feedback and sharing permission saved. Nothing was published automatically.');
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ action: 'review', revision: 4, review });
    fireEvent.click(screen.getByRole('button', { name: 'Make my feedback private' }));
    await screen.findByText('Private feedback saved.');
    expect(JSON.parse(request.mock.calls[2][1].body)).toEqual({ action: 'withdraw_review_permission', revision: 5 });
    expect(screen.queryByRole('button', { name: 'Make my feedback private' })).toBeNull();
  });

  it('never offers a tip for a no-contact receipt', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ ...initial, outcome: 'no_answer', tipAllowed: false })));
    render(<OperationalVisitReceipt reference="receipt-ref" />);
    await screen.findByText('Visit ended without contact');
    expect(screen.queryByText('Optional tip', { exact: true })).toBeNull();
  });

  it('requires reloading an uncertain write before trying again', async () => {
    const request = vi.fn().mockResolvedValueOnce(json(initial)).mockResolvedValueOnce(json({}, 409))
      .mockResolvedValueOnce(json({ ...initial, revision: 5, rating: 'happy' }));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Happy' }));
    await screen.findByRole('alert');
    const happy = screen.getByRole('button', { name: 'Happy' });
    expect(happy.closest('fieldset')?.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Reload summary' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await screen.findByText('Thanks for your feedback: Happy.');
  });
});

it('requires an explicit approval of the exact displayed test amount without recording payment', async () => {
  const request = vi.fn().mockResolvedValueOnce(json({ ...initial, testPaymentApproval: 'required' }))
    .mockResolvedValueOnce(json({ ...initial, testPaymentApproval: 'approved' }, 201));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" />);
  const approve = await screen.findByRole('button', { name: 'Approve $45 in test mode' });
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(approve);
  await screen.findByText('Test payment approval saved. No charge was made.');
  expect(request).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({
    body: JSON.stringify({ action: 'approve_test_payment', totalCents: 4500, revision: 4 }),
  }));
  expect(screen.queryByRole('button', { name: /approve/i })).toBeNull();
});

it('distinguishes a verified test receipt from a real payment or a pending approval', async () => {
  const request = vi.fn().mockResolvedValue(json({
    ...initial, testPaymentApproval: 'approved', testPaymentStatus: 'verified',
  }));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" />);
  await screen.findByText('Test payment verified. No real money was collected.');
  expect(screen.queryByText('Test payment approval saved. No charge was made.')).toBeNull();
  expect(screen.queryByRole('button', { name: /in test mode/ })).toBeNull();
  expect(request).toHaveBeenCalledOnce();
});


describe('Read-only fictional summary', () => {
  it.each([
    ['completed', 'Your visit is complete'], ['no_answer', 'Visit ended without contact'],
  ])('loads %s once without rendering any write controls', async (outcome, heading) => {
    const request = vi.fn().mockResolvedValue(json({ ...initial, outcome, tipAllowed: false }));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" readOnly />);
    expect(await screen.findByRole('heading', { name: heading })).toBeVisible();
    expect(screen.getByText('$45')).toBeVisible();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByText('Optional tip')).toBeNull();
    expect(request).toHaveBeenCalledExactlyOnceWith(endpoint, { cache: 'no-store', signal: expect.any(AbortSignal) });
  });

  it('moves from fictional checkout to a saved No tip on the same private receipt', async () => {
    const summary = { ...initial, tipAllowed: false };
    const gate = { revision: 4, totalCents: 4500, charge: 'disabled' };
    const view = (stage: string, extra = {}) => json({
      ...summary, fictionalHoldCheckout: { ...gate, stage, ...extra },
    });
    const request = vi.fn().mockResolvedValueOnce(view('review_total')).mockResolvedValueOnce(json({}, 201))
      .mockResolvedValueOnce(view('choose_tip')).mockResolvedValueOnce(json({}, 201))
      .mockResolvedValueOnce(view('tip_saved', { tip: { percent: 0, cents: 0 }, nextVisit: null }))
      .mockResolvedValueOnce(json({}, 201))
      .mockResolvedValueOnce(view('tip_saved', { tip: { percent: 0, cents: 0 }, nextVisit: { choice: 'not_now' } }));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" readOnly />);
    fireEvent.click(await screen.findByRole('button', { name: 'Simulate $45 checkout' }));
    expect(await screen.findByRole('radio', { name: '7% ($2.1)' })).toBeChecked();
    expect(request).toHaveBeenCalledTimes(3); // Rendering the suggested tip does not save it.
    fireEvent.click(screen.getByRole('radio', { name: 'No tip' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save test tip choice' }));
    await screen.findByText(/No tip was selected/);
    fireEvent.click(screen.getByRole('button', { name: 'Not for now' }));
    await screen.findByText('No new visit was requested.');
    expect(request.mock.calls[5][1]).toMatchObject({ method: 'POST',
      body: JSON.stringify({ action: 'save_fictional_next_visit', nextVisit: { choice: 'not_now' }, revision: 4, totalCents: 4500 }) });
    expect(request.mock.calls[1][1]).toMatchObject({ method: 'POST',
      body: JSON.stringify({ action: 'simulate_booking_hold_checkout', approveExactTestTotal: true, revision: 4, totalCents: 4500 }) });
    expect(request.mock.calls[3][1]).toMatchObject({ method: 'POST',
      body: JSON.stringify({ action: 'simulate_booking_hold_tip', confirmExactTestTip: true, percent: 0, tipCents: 0, revision: 4, totalCents: 4500 }) });
    expect(screen.queryByRole('button', { name: 'Save test tip choice' })).toBeNull();
  });

  it('requires explicit overlap acknowledgment before simulating a full replacement', async () => {
    const summary = { ...initial, tipAllowed: false, totalCents: 5500, onSiteCents: 4000 };
    const view = (stage: string) => json({ ...summary, fictionalHoldCheckout: { stage, revision: 4, totalCents: 5500, charge: 'disabled' } });
    const request = vi.fn().mockResolvedValueOnce(view('replacement_required')).mockResolvedValueOnce(json({}, 201))
      .mockResolvedValueOnce(view('choose_tip'));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" readOnly />);
    const button = await screen.findByRole('button', { name: 'Simulate $55 replacement checkout' });
    expect(button).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /both holds/i }));
    expect(button).toBeEnabled();
    fireEvent.click(button);
    await screen.findByRole('radio', { name: '7% ($2.8)' });
    expect(request.mock.calls[1][1]).toMatchObject({ method: 'POST',
      body: JSON.stringify({ action: 'simulate_booking_hold_checkout', approveExactTestTotal: true,
        acknowledgeTemporaryOverlap: true, revision: 4, totalCents: 5500 }) });
  });

  it('fails closed when a live-feedback or payment approval payload appears', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ ...initial, testPaymentApproval: 'required' })));
    render(<OperationalVisitReceipt reference="receipt-ref" readOnly />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify your visit summary.');
    expect(screen.queryByText('$45')).toBeNull();
    expect(screen.queryByRole('button', { name: /approve/i })).toBeNull();
  });
});

it('refreshes hosted test payment evidence without write controls or calling POST', async () => {
  const receipt = { ...initial, tipAllowed: false };
  const request = vi.fn()
    .mockResolvedValueOnce(json({ ...receipt, previewPaymentStatus: 'unavailable' }))
    .mockResolvedValueOnce(json({ ...receipt, previewPaymentStatus: 'unverified' }))
    .mockResolvedValueOnce(json({ ...receipt, previewPaymentStatus: 'verified' }));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" hostedPreview />);
  await screen.findByText('Stripe test payment verification is unavailable. No real payment was taken.');
  expect(screen.queryByText('Stripe test payment verified. No real payment was taken.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Reload summary' }));
  await screen.findByText('Stripe test payment not verified. No real payment was taken.');
  fireEvent.click(screen.getByRole('button', { name: 'Reload summary' }));
  await screen.findByText('Stripe test payment verified. No real payment was taken.');
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByText('Optional tip')).toBeNull();
  expect(request).toHaveBeenCalledTimes(3);
  for (const [url, options] of request.mock.calls) {
    expect(url).toBe(endpoint);
    expect(options.method).toBeUndefined();
  }
});

it('fails closed when hosted content contains write permissions or private provider identifiers', async () => {
  const request = vi.fn().mockResolvedValueOnce(json({ ...initial, previewPaymentStatus: 'verified' }))
    .mockResolvedValueOnce(json({ ...initial, tipAllowed: false, previewPaymentStatus: 'verified', intentId: 'pi_Fixture' }));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" hostedPreview />);
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: 'Reload summary' }));
  await screen.findByRole('alert');
  expect(screen.queryByText(/Stripe test payment verified|pi_Fixture/)).toBeNull();
});

describe('Private hosted test follow-up', () => {
  const hosted = { ...initial, tipAllowed: false, previewFollowupEnabled: true, previewRebookingDate: null };
  const preferredDate = '2027-01-05';

  it('saves only a test rating and date, then can dismiss without booking or touching payment', async () => {
    const rated = { ...hosted, revision: 5, rating: 'okay' };
    const planned = { ...rated, revision: 6, previewRebookingDate: preferredDate };
    const dismissed = { ...rated, revision: 7, rebookingDismissed: true };
    const request = vi.fn()
      .mockResolvedValueOnce(json({ ...hosted, previewPaymentStatus: 'verified' }))
      .mockResolvedValueOnce(json(rated)).mockResolvedValueOnce(json(planned))
      .mockResolvedValueOnce(json(dismissed)).mockResolvedValueOnce(json({ ...dismissed, previewPaymentStatus: 'verified' }));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" readOnly hostedPreview hostedFollowup />);
    fireEvent.click(await screen.findByRole('button', { name: 'Meh' }));
    await screen.findByText('Thanks for your feedback: Meh.');
    fireEvent.change(screen.getByLabelText('Preferred test date (Eastern)'), { target: { value: preferredDate } });
    fireEvent.click(screen.getByRole('button', { name: 'Save test date' }));
    expect(await screen.findByText('Test preference saved. No appointment was requested or booked.')).toBeVisible();
    expect(screen.getByText('Stripe test payment verified. No real payment was taken.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Not for now' }));
    await screen.findByText('No new visit was requested.');
    fireEvent.click(screen.getByRole('button', { name: 'Reload summary' }));
    await screen.findByText('No new visit was requested.');
    expect(screen.queryByText('Optional tip')).toBeNull();
    expect(screen.queryByText('Leave a comment (optional)')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(request.mock.calls.slice(1, 4).map(([url, init]) => [url, JSON.parse(init.body)])).toEqual([
      [endpoint, { action: 'rating', rating: 'okay', revision: 4 }],
      [endpoint, { action: 'plan_rebooking', date: preferredDate, revision: 5 }],
      [endpoint, { action: 'dismiss_rebooking', revision: 6 }],
    ]);
  });

  it.each([false, true])('requires both page and response capability (%s)', async page => {
    const request = vi.fn().mockResolvedValue(json({
      ...(page ? { ...initial, tipAllowed: false } : hosted), previewPaymentStatus: 'unverified',
    }));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" readOnly hostedPreview hostedFollowup={page} />);
    await screen.findByText('Stripe test payment not verified. No real payment was taken.');
    expect(screen.queryByRole('button', { name: 'Happy' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save test date' })).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not show saved success for a returned date that differs from the one requested', async () => {
    const rated = { ...hosted, rating: 'happy' };
    const request = vi.fn().mockResolvedValueOnce(json({ ...rated, previewPaymentStatus: 'unverified' }))
      .mockResolvedValueOnce(json({ ...rated, revision: 5, previewRebookingDate: '2027-01-06' }));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" readOnly hostedPreview hostedFollowup />);
    fireEvent.change(await screen.findByLabelText('Preferred test date (Eastern)'), { target: { value: preferredDate } });
    fireEvent.click(screen.getByRole('button', { name: 'Save test date' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify your choice.');
    expect(screen.queryByText(/Test preference saved/)).toBeNull();
  });
  it('lets a customer skip the optional rating and still save not now', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(json({ ...hosted, previewPaymentStatus: 'unavailable' }))
      .mockResolvedValueOnce(json({ ...hosted, revision: hosted.revision + 1, rebookingDismissed: true }));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="preview-visit" hostedPreview hostedFollowup />);
    fireEvent.click(await screen.findByRole('button', { name: 'Not for now' }));
    expect(await screen.findByText('No new visit was requested.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Happy' })).toBeVisible();
  });

});

describe('Ordinary test payment readback', () => {
  it.each([
    ['verified', 'Stripe test payment verified for this visit.'],
    ['needs_review', 'Stripe test payment needs review.'],
    ['not_recorded', 'No Stripe test payment was recorded for this visit.'],
    ['unavailable', 'Stripe test payment verification is unavailable.'],
  ])('describes %s without offering a payment or interfering with feedback', async (ordinaryTestPaymentStatus, copy) => {
    const request = vi.fn().mockResolvedValueOnce(json({ ...initial, ordinaryTestPaymentStatus }));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" />);
    expect(await screen.findByText(copy + ' No real payment was taken.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Happy' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /approve|pay|charge/i })).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('clears old evidence after saving feedback and only restores it from a fresh GET', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(json({ ...initial, ordinaryTestPaymentStatus: 'verified' }))
      .mockResolvedValueOnce(json({ ...initial, revision: 5, rating: 'happy' }))
      .mockResolvedValueOnce(json({ ...initial, revision: 5, rating: 'happy', ordinaryTestPaymentStatus: 'needs_review' }));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" />);
    await screen.findByText('Stripe test payment verified for this visit. No real payment was taken.');
    fireEvent.click(screen.getByRole('button', { name: 'Happy' }));
    await screen.findByText('Thanks for your feedback: Happy.');
    expect(screen.queryByText(/Stripe test payment verified for this visit/)).toBeNull();
    expect(screen.getByText(/Reload the summary to check Stripe test payment evidence/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Reload summary' }));
    await screen.findByText('Stripe test payment needs review. No real payment was taken.');
    expect(request.mock.calls[2][1].method).toBeUndefined();
  });

  it.each([
    [{ outcome: 'no_answer', tipAllowed: false }, {}],
    [{ totalCents: 0, travelCents: 0, onSiteCents: 0 }, {}],
    [{ tipAllowed: false }, { readOnly: true }],
    [{ tipAllowed: false, previewPaymentStatus: 'verified' }, { hostedPreview: true }],
    [{ testPaymentApproval: 'approved' }, {}],
  ])('rejects out-of-lane ordinary status (%j, %j)', async (variant, props) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({ ...initial, ...variant, ordinaryTestPaymentStatus: 'verified' })));
    render(<OperationalVisitReceipt reference="receipt-ref" {...props} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify your visit summary.');
    expect(screen.queryByText(/Stripe test payment verified for this visit/)).toBeNull();
  });
});

it('lets the customer remove an uncollected tip without reopening a dismissed rebooking prompt', async () => {
  const saved = { ...initial, tip: { percent: 10, cents: 300 }, rebookingDismissed: true };
  const request = vi.fn().mockResolvedValueOnce(json(saved))
    .mockResolvedValueOnce(json({ ...saved, revision: 5, tip: { percent: 0, cents: 0 } }));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Remove tip choice' }));
  expect(await screen.findByText('No tip selected. No payment was collected.')).toBeVisible();
  expect(screen.getByText('No new visit was requested.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Remove tip choice' })).toBeNull();
  expect(request).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({
    body: JSON.stringify({ action: 'withdraw_tip', revision: 4 }),
  }));
});


it('hands off only the next date and time when the customer opens the new request', async () => {
  const request = vi.fn().mockResolvedValue(json({ ...initial, tip: { percent: 0, cents: 0 } }));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" />);
  fireEvent.click(await screen.findByText('Enter a preferred time now (optional)'));
  const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  fireEvent.change(screen.getByLabelText('Next visit date'), { target: { value: future } });
  fireEvent.change(screen.getByLabelText('Next visit time (Eastern)'), { target: { value: '10:30' } });
  expect(takeRepeatVisitPreference()).toBeNull();
  const link = screen.getByRole('link', { name: 'Choose a date and time' });
  expect(link).toHaveAttribute('href', '/booking?next-visit=1#quote-date');
  fireEvent.click(link);
  expect(takeRepeatVisitPreference()).toEqual({ date: future, preferredTime: '10:30' });
  expect(request).toHaveBeenCalledTimes(1);
});

it('shows an ordinary test payment attempt as awaiting confirmation without offering a retry', async () => {
  const request = vi.fn().mockResolvedValue(json({ ...initial, ordinaryTestPaymentStatus: 'awaiting_confirmation' }));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" />);
  expect(await screen.findByText('A test payment attempt is recorded, but Stripe has not confirmed it here. No real payment was taken.')).toBeVisible();
  expect(screen.queryByRole('button', { name: /retry|approve|charge/i })).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});

it('shows and records only an explicit approval for the exact itemized amount, not a paid receipt', async () => {
  const review = { outcome: 'review_visit_total', revision: 4, currency: 'usd',
    travelMinutes: 15, onSiteMinutes: 30, travelCents: 1500, onSiteCents: 3000,
    totalCents: 4500, approval: 'required', charge: 'disabled' };
  const request = vi.fn().mockResolvedValueOnce(json(review))
    .mockResolvedValueOnce(json({ ...review, approval: 'approved' }, 201));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" />);
  const approve = await screen.findByRole('button', { name: /Approve .*45.* total/ });
  expect(request).toHaveBeenCalledTimes(1);
  expect(screen.getByText('On site · 30 min')).toBeVisible();
  fireEvent.click(approve);
  expect(await screen.findByText('Total approved. No payment was taken.')).toBeVisible();
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ action: 'approve_visit_total', revision: 4, totalCents: 4500 });
  expect(screen.queryByRole('button', { name: /approve|tip/i })).not.toBeInTheDocument();
});

it('shows preparation without marking the visit paid and reloads without a payment action', async () => {
  const review = { outcome: 'review_visit_total', revision: 4, currency: 'usd',
    travelMinutes: 15, onSiteMinutes: 30, travelCents: 1500, onSiteCents: 3000,
    totalCents: 4500, approval: 'approved', charge: 'disabled' };
  const request = vi.fn().mockResolvedValueOnce(json({ ...review, preparation: 'needs_attention' }))
    .mockResolvedValueOnce(json({ ...review, preparation: 'prepared' }));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" />);
  expect(await screen.findByText('Payment preparation needs attention. No payment is recorded here.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Reload summary' }));
  expect(await screen.findByText('Payment prepared. No payment is recorded yet.')).toBeVisible();
  expect(screen.queryByRole('button', { name: /charge|pay|approve|tip/i })).not.toBeInTheDocument();
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls.every(([, options]) => !options.method || options.method === 'GET')).toBe(true);
});

describe('explicit payment preparation', () => {
  const review = { outcome: 'review_visit_total', revision: 4, currency: 'usd',
    travelMinutes: 15, onSiteMinutes: 30, travelCents: 1500, onSiteCents: 3000,
    totalCents: 4500, approval: 'approved', charge: 'disabled' };
  const staged = { outcome: 'visit_payment_staged', revision: 4, totalCents: 4500, charge: 'disabled' };
  const prepared = { ...staged, outcome: 'visit_stripe_payment_prepared' };
  const body = (action: string) => ({ action, revision: 4, totalCents: 4500 });

  it('stages and prepares the approved total only on an explicit click', async () => {
    const request = vi.fn().mockResolvedValueOnce(json({ ...review, preparation: 'not_prepared' }))
      .mockResolvedValueOnce(json(staged, 201)).mockResolvedValueOnce(json(prepared, 201));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" />);
    const button = await screen.findByRole('button', { name: 'Prepare payment' });
    expect(request).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByText('Payment prepared. No payment is recorded yet.')).toBeVisible();
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls.slice(1).map(([url, options]) => [url, options.method, JSON.parse(options.body)]))
      .toEqual([[endpoint, 'POST', body('stage_visit_payment')], [endpoint, 'POST', body('prepare_visit_stripe_payment')]]);
    expect(screen.queryByRole('button', { name: /charge|^pay|prepare/i })).not.toBeInTheDocument();
  });

  it('stops on a mismatched stage and waits for a reload and an explicit continuation', async () => {
    const request = vi.fn().mockResolvedValueOnce(json({ ...review, preparation: 'not_prepared' }))
      .mockResolvedValueOnce(json({ ...staged, totalCents: 4501 }, 201))
      .mockResolvedValueOnce(json({ ...review, preparation: 'preparation_pending' }))
      .mockResolvedValueOnce(json(prepared));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Prepare payment' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Reload your summary');
    expect(request).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Reload summary' }));
    const button = await screen.findByRole('button', { name: 'Continue preparing payment' });
    expect(request).toHaveBeenCalledTimes(3);
    fireEvent.click(button);
    expect(await screen.findByText('Payment prepared. No payment is recorded yet.')).toBeVisible();
    expect(request).toHaveBeenCalledTimes(4);
    expect(JSON.parse(request.mock.calls[3][1].body)).toEqual(body('prepare_visit_stripe_payment'));
  });

  it('never shows prepared if the provider handoff returns a different revision or a charge', async () => {
    const request = vi.fn().mockResolvedValueOnce(json({ ...review, preparation: 'preparation_pending' }))
      .mockResolvedValueOnce(json({ ...prepared, revision: 5, charge: 'succeeded' }));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue preparing payment' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify');
    expect(screen.queryByText('Payment prepared. No payment is recorded yet.')).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(2);
  });
});


describe('explicit visit payment and bank verification', () => {
  const review = { outcome: 'review_visit_total', revision: 4, currency: 'usd', travelMinutes: 15,
    onSiteMinutes: 30, travelCents: 1500, onSiteCents: 3000, totalCents: 4500,
    approval: 'approved', charge: 'disabled', preparation: 'prepared' };
  const result = { revision: 4, totalCents: 4500 };

  it('pays only once on click and waits for server status after a bank challenge', async () => {
    bank.mockReset().mockResolvedValue({ paymentIntent: { status: 'succeeded' } });
    const handoff = { ...result, outcome: 'verify_with_bank', account: 'acct_Fictional', publishableKey: 'pk_live_Fictional',
      clientSecret: 'pi_Fictional_secret_Fictional' };
    const request = vi.fn().mockResolvedValueOnce(json({ ...review, checkout: 'ready_to_pay' }))
      .mockResolvedValueOnce(json({ ...result, outcome: 'visit_payment_authorization_saved', charge: 'disabled' }))
      .mockResolvedValueOnce(json({ ...result, outcome: 'issuer_verification_required' }))
      .mockResolvedValueOnce(json(handoff))
      .mockResolvedValueOnce(json({ ...result, outcome: 'processing' }))
      .mockResolvedValueOnce(json({ ...result, outcome: 'paid' }));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" />);
    const pay = await screen.findByRole('button', { name: 'Pay $45' });
    expect(request).toHaveBeenCalledTimes(1);
    fireEvent.click(pay);
    fireEvent.click(pay);
    const verify = await screen.findByRole('button', { name: 'Verify with your bank' });
    expect(request).toHaveBeenCalledTimes(3);
    expect(bank).not.toHaveBeenCalled();
    expect(screen.queryByText('Payment verified.')).not.toBeInTheDocument();
    fireEvent.click(verify);
    expect(await screen.findByText(/Payment is processing/)).toBeVisible();
    expect(bank).toHaveBeenCalledOnce();
    expect(bank).toHaveBeenCalledWith(handoff);
    expect(screen.queryByText(handoff.clientSecret)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Check payment status' }));
    expect(await screen.findByText('Payment verified.')).toBeVisible();
    expect(request.mock.calls.slice(1).map(([, options]) => JSON.parse(options.body).action)).toEqual([
      'authorize_prepared_visit_payment', 'confirm_authorized_visit_payment', 'start_visit_bank_verification',
      'read_authorized_visit_payment', 'read_authorized_visit_payment',
    ]);
  });

  it('only captures the existing booking hold; checking does not issue another payment command', async () => {
    const request = vi.fn().mockResolvedValueOnce(json({ ...review, checkout: 'ready_to_pay', funding: 'booking_hold' }))
      .mockResolvedValueOnce(json({ ...result, outcome: 'unverified' }))
      .mockResolvedValueOnce(json({ ...result, outcome: 'paid' }));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" />);
    const pay = await screen.findByRole('button', { name: 'Pay $45' });
    expect(screen.getByText(/exact amount from your booking hold/)).toBeVisible();
    fireEvent.click(pay);
    fireEvent.click(pay);
    expect(await screen.findByText(/could not be verified/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Check payment status' }));
    expect(await screen.findByText('Payment verified.')).toBeVisible();
    expect(request.mock.calls.slice(1).map(([, options]) => JSON.parse(options.body))).toEqual([
      { ...result, action: 'capture_live_booking_hold', authorizeExactCharge: true },
      { ...result, action: 'read_live_booking_hold_capture' },
    ]);
  });

  it('never confirms a mismatched authorization or treats a mismatched status as paid', async () => {
    const request = vi.fn().mockResolvedValueOnce(json({ ...review, checkout: 'ready_to_pay' }))
      .mockResolvedValueOnce(json({ ...result, totalCents: 4501, outcome: 'visit_payment_authorization_saved', charge: 'disabled' }))
      .mockResolvedValueOnce(json({ ...result, revision: 5, outcome: 'paid' }));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pay $45' }));
    const check = await screen.findByRole('button', { name: 'Check payment status' });
    expect(request).toHaveBeenCalledTimes(2);
    fireEvent.click(check);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(screen.queryByText('Payment verified.')).not.toBeInTheDocument();
    expect(JSON.parse(request.mock.calls[2][1].body).action).toBe('read_authorized_visit_payment');
  });
});

it('switches a lost test-hold reply to an exact read-only check after reload', async () => {
  const summary = { ...initial, tipAllowed: false };
  const fetchMock = vi.fn().mockResolvedValueOnce(json({ ...summary, testHoldCheckout: 'ready_to_confirm' }))
    .mockRejectedValueOnce(new Error('Network reply lost'))
    .mockResolvedValueOnce(json({ ...summary, testHoldCheckout: 'check_payment' }))
    .mockResolvedValueOnce(json({ outcome: 'test_hold_capture_verified', revision: 4, totalCents: 4500,
      releasedRemainderCents: 500, charge: 'disabled' }));
  vi.stubGlobal('fetch', fetchMock);
  render(<OperationalVisitReceipt reference="receipt-ref" testHoldPreview />);
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm $45 test payment' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Test payment not verified');
  expect(screen.queryByRole('button', { name: /confirm/i })).toBeNull();
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
    action: 'capture_test_booking_hold', revision: 4, totalCents: 4500, confirmExactTestTotal: true,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Reload summary' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Check test payment' }));
  expect(await screen.findByText('Test payment verified. The remaining $5 of the test hold was released.')).toBeVisible();
  expect(JSON.parse(fetchMock.mock.calls[3][1].body)).toEqual({
    action: 'check_test_booking_hold_capture', revision: 4, totalCents: 4500,
  });
  expect(screen.queryByText(/How was your visit/i)).toBeNull();
});


it('requires the overlap acknowledgment for a replacement and never labels it paid', async () => {
  const preview = { ...initial, onSiteCents: 4000, totalCents: 5500, tipAllowed: false };
  const request = vi.fn().mockResolvedValueOnce(json({ ...preview, testHoldCheckout: 'ready_for_replacement' }))
    .mockRejectedValueOnce(new Error('Reply lost'))
    .mockResolvedValueOnce(json({ ...preview, testHoldCheckout: 'check_replacement' }))
    .mockResolvedValueOnce(json({ outcome: 'test_hold_replacement_recorded', revision: 4, totalCents: 5500, charge: 'disabled' }));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" testHoldPreview />);
  const authorize = await screen.findByRole('button', { name: 'Authorize $55 test hold' });
  const checkbox = screen.getByRole('checkbox', { name: /test hold.*may briefly overlap/i });
  expect(checkbox).not.toBeChecked();
  expect(authorize).toBeDisabled();
  fireEvent.click(authorize);
  expect(request).toHaveBeenCalledOnce();
  fireEvent.click(checkbox);
  fireEvent.click(authorize);
  expect(await screen.findByRole('alert')).toHaveTextContent('Replacement test hold not verified');
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ revision: 4, totalCents: 5500,
    action: 'authorize_test_hold_replacement', confirmExactTestTotal: true, acknowledgeTemporaryOverlap: true });
  fireEvent.click(screen.getByRole('button', { name: 'Reload summary' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Check replacement test hold' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Replacement test hold recorded. No payment was collected.');
  expect(JSON.parse(request.mock.calls[3][1].body)).toEqual({ revision: 4, totalCents: 5500, action: 'check_test_hold_replacement' });
  expect(screen.queryByRole('button', { name: /authorize|pay/i })).toBeNull();
});


it('offers only a status check after a replacement settlement attempt and verifies the exact test total', async () => {
  const preview = { ...initial, onSiteCents: 4000, totalCents: 5500, tipAllowed: false };
  const request = vi.fn().mockResolvedValueOnce(json({ ...preview, testHoldCheckout: 'ready_to_settle_replacement' }))
    .mockRejectedValueOnce(new Error('Reply lost'))
    .mockResolvedValueOnce(json({ ...preview, testHoldCheckout: 'check_replacement_settlement' }))
    .mockResolvedValueOnce(json({ outcome: 'test_hold_replacement_capture_verified', revision: 4, totalCents: 5500, charge: 'disabled' }));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" testHoldPreview />);
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm $55 test payment' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Test payment not verified');
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
    action: 'settle_test_hold_replacement', revision: 4, totalCents: 5500, confirmExactTestTotal: true,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Reload summary' }));
  const check = await screen.findByRole('button', { name: 'Check test payment status' });
  expect(screen.queryByRole('button', { name: /confirm/i })).toBeNull();
  fireEvent.click(check);
  expect(await screen.findByRole('status')).toHaveTextContent('Test payment verified. The original test hold was released without a payment.');
  expect(JSON.parse(request.mock.calls[3][1].body)).toEqual({
    action: 'check_test_hold_replacement_settlement', revision: 4, totalCents: 5500,
  });
});


it('offers the optional tip only after verified test payment and never saves the suggested choice automatically', async () => {
  const summary = { ...initial, tipAllowed: false, testHoldCheckout: 'check_payment' };
  const request = vi.fn().mockResolvedValueOnce(json(summary))
    .mockResolvedValueOnce(json({ outcome: 'test_hold_capture_verified', revision: 4, totalCents: 4500,
      releasedRemainderCents: 500, charge: 'disabled', optionalTip: { saved: null } }))
    .mockResolvedValueOnce(json({ outcome: 'test_hold_tip_choice_saved', revision: 4, totalCents: 4500,
      charge: 'disabled', tipChoice: { percent: 0, cents: 0 } }));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" testHoldPreview />);
  const check = await screen.findByRole('button', { name: 'Check test payment' });
  expect(screen.queryByText('Leave a tip? (Optional)')).toBeNull();
  fireEvent.click(check);
  expect(await screen.findByRole('radio', { name: /^7%/ })).toBeChecked();
  expect(screen.getByRole('radio', { name: /^15%/ })).toBeInTheDocument();
  expect(screen.getByRole('radio', { name: /^25%/ })).toBeInTheDocument();
  expect(request).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('radio', { name: 'No tip' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save test tip choice' }));
  expect(await screen.findByText('No tip selected. No tip was collected.')).toBeVisible();
  expect(JSON.parse(request.mock.calls[2][1].body)).toEqual({ action: 'save_test_hold_tip_choice', confirmChoice: true,
    revision: 4, totalCents: 4500, percent: 0, tipCents: 0 });
});

it('prepares an explicitly saved test tip and only checks after an uncertain response', async () => {
  const summary = { ...initial, tipAllowed: false, testHoldCheckout: 'check_payment' };
  const base = { revision: 4, totalCents: 4500, charge: 'disabled' };
  const tipChoice = { percent: 7, cents: 210 };
  const request = vi.fn().mockResolvedValueOnce(json(summary))
    .mockResolvedValueOnce(json({ ...base, outcome: 'test_hold_capture_verified',
      releasedRemainderCents: 500, optionalTip: { saved: null } }))
    .mockResolvedValueOnce(json({ ...base, outcome: 'test_hold_tip_choice_saved', tipChoice, preparation: 'prepare' }))
    .mockRejectedValueOnce(new Error('Lost reply'))
    .mockResolvedValueOnce(json({ ...base, tipCents: 210, outcome: 'test_hold_tip_prepared' }));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" testHoldPreview />);
  fireEvent.click(await screen.findByRole('button', { name: 'Check test payment' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Save test tip choice' }));
  const prepare = await screen.findByRole('button', { name: 'Prepare $2.1 test tip' });
  expect(request).toHaveBeenCalledTimes(3);
  fireEvent.click(prepare);
  await screen.findByText(/Test tip preparation could not be verified/);
  expect(screen.queryByRole('button', { name: 'Prepare $2.1 test tip' })).toBeNull();
  expect(JSON.parse(request.mock.calls[3][1].body)).toEqual({ action: 'prepare_test_hold_tip_payment',
    confirmPreparation: true, revision: 4, totalCents: 4500, percent: 7, tipCents: 210 });
  fireEvent.click(screen.getByRole('button', { name: 'Check test tip status' }));
  await screen.findByText(/Your test tip was prepared. No tip was collected./);
  expect(JSON.parse(request.mock.calls[4][1].body)).toEqual({ action: 'check_test_hold_tip_payment', revision: 4, totalCents: 4500 });
  expect(screen.queryByRole('button', { name: /confirm.*tip/i })).toBeNull();
});

it('confirms an exact test tip separately and only shows verified after the status check', async () => {
  const summary = { ...initial, tipAllowed: false, testHoldCheckout: 'check_payment' };
  const base = { revision: 4, totalCents: 4500, charge: 'disabled' };
  const tipChoice = { percent: 7, cents: 210 };
  const confirmed = { ...base, tipCents: 210 };
  const request = vi.fn().mockResolvedValueOnce(json(summary))
    .mockResolvedValueOnce(json({ ...base, outcome: 'test_hold_capture_verified',
      releasedRemainderCents: 500, optionalTip: { saved: tipChoice, preparation: 'check' } }))
    .mockResolvedValueOnce(json({ ...confirmed, outcome: 'test_hold_tip_prepared', confirmation: 'ready' }))
    .mockRejectedValueOnce(new Error('Lost confirmation response'))
    .mockResolvedValueOnce(json({ ...confirmed, outcome: 'test_hold_tip_settlement_verified' }));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" testHoldPreview />);
  fireEvent.click(await screen.findByRole('button', { name: 'Check test payment' }));
  const checkPreparation = await screen.findByRole('button', { name: 'Check test tip status' });
  expect(screen.queryByRole('button', { name: /save.*test tip confirmation/i })).toBeNull();
  fireEvent.click(checkPreparation);
  const confirm = await screen.findByRole('button', { name: 'Save $2.1 test tip confirmation' });
  expect(request).toHaveBeenCalledTimes(3);
  fireEvent.click(confirm);
  await screen.findByText(/Test tip payment was not verified/);
  expect(screen.queryByRole('button', { name: /save.*test tip confirmation/i })).toBeNull();
  expect(screen.queryByText(/The test tip payment was verified/)).toBeNull();
  expect(JSON.parse(request.mock.calls[3][1].body)).toEqual({ action: 'save_test_hold_tip_confirmation',
    confirmExactTestTip: true, revision: 4, totalCents: 4500, percent: 7, tipCents: 210 });
  fireEvent.click(screen.getByRole('button', { name: 'Check test tip payment' }));
  await screen.findByText(/The test tip payment was verified. No real money was charged./);
  expect(JSON.parse(request.mock.calls[4][1].body)).toEqual({ action: 'check_test_hold_tip_settlement',
    revision: 4, totalCents: 4500 });
});

it('only checks a recorded test tip confirmation after reopening the receipt', async () => {
  const request = vi.fn().mockResolvedValueOnce(json({ ...initial, tipAllowed: false, testHoldCheckout: 'check_payment' }))
    .mockResolvedValueOnce(json({ outcome: 'test_hold_capture_verified', revision: 4, totalCents: 4500, releasedRemainderCents: 500,
      charge: 'disabled', optionalTip: { saved: { percent: 7, cents: 210 }, preparation: 'check', confirmation: 'check' } }));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" testHoldPreview />);
  fireEvent.click(await screen.findByRole('button', { name: 'Check test payment' }));
  expect(await screen.findByRole('button', { name: 'Check test tip payment' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: /save.*test tip confirmation/i })).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});

it('takes one explicit exact test tip payment action and only checks after a lost reply', async () => {
  const summary = { ...initial, tipAllowed: false, testHoldCheckout: 'check_payment' };
  const base = { revision: 4, totalCents: 4500, charge: 'disabled' };
  const request = vi.fn().mockResolvedValueOnce(json(summary))
    .mockResolvedValueOnce(json({ ...base, outcome: 'test_hold_capture_verified', releasedRemainderCents: 500,
      optionalTip: { saved: { percent: 7, cents: 210 }, preparation: 'check', confirmation: 'execute' } }))
    .mockRejectedValueOnce(new Error('lost response'))
    .mockResolvedValueOnce(json({ ...base, tipCents: 210, outcome: 'test_hold_tip_settlement_verified' }));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" testHoldPreview />);
  fireEvent.click(await screen.findByRole('button', { name: 'Check test payment' }));
  const pay = await screen.findByRole('button', { name: 'Pay $2.1 test tip' });
  expect(request).toHaveBeenCalledTimes(2);
  fireEvent.click(pay);
  await screen.findByText(/Test tip payment was not verified/);
  expect(JSON.parse(request.mock.calls[2][1].body)).toEqual({ action: 'execute_test_hold_tip_confirmation',
    confirmExactTestTip: true, percent: 7, tipCents: 210, revision: 4, totalCents: 4500 });
  expect(screen.queryByRole('button', { name: 'Pay $2.1 test tip' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Check test tip payment' }));
  await screen.findByText(/The test tip payment was verified. No real money was charged./);
  expect(JSON.parse(request.mock.calls[3][1].body)).toEqual({ action: 'check_test_hold_tip_settlement', revision: 4, totalCents: 4500 });
});


it('verifies only the exact test tip challenge and independently checks settlement afterward', async () => {
  const summary = { ...initial, tipAllowed: false, testHoldCheckout: 'check_payment' };
  const base = { revision: 4, totalCents: 4500, charge: 'disabled' };
  const tip = { ...base, tipCents: 210 };
  const handoff = { outcome: 'verify_test_tip_with_bank', revision: 4, totalCents: 4500, tipCents: 210,
    clientSecret: 'pi_Tip_secret_Fake', publishableKey: 'pk_test_Fake', account: 'acct_Fake' };
  bank.mockRejectedValueOnce(new Error('Test challenge canceled after submission'));
  const request = vi.fn().mockResolvedValueOnce(json(summary))
    .mockResolvedValueOnce(json({ ...base, outcome: 'test_hold_capture_verified', releasedRemainderCents: 500,
      optionalTip: { saved: { percent: 7, cents: 210 }, preparation: 'check', confirmation: 'execute' } }))
    .mockResolvedValueOnce(json({ ...tip, outcome: 'test_hold_tip_issuer_verification_required' }))
    .mockResolvedValueOnce(json(handoff))
    .mockResolvedValueOnce(json({ ...tip, outcome: 'test_hold_tip_settlement_verified' }));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" testHoldPreview />);
  fireEvent.click(await screen.findByRole('button', { name: 'Check test payment' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Pay $2.1 test tip' }));
  const verify = await screen.findByRole('button', { name: 'Verify test tip with bank' });
  expect(screen.queryByText(/The test tip payment was verified/)).toBeNull();
  fireEvent.click(verify);
  await screen.findByText(/The test tip payment was verified/);
  expect(bank).toHaveBeenLastCalledWith(handoff);
  expect(request.mock.calls.slice(2).map(call => JSON.parse(call[1].body).action)).toEqual([
    'execute_test_hold_tip_confirmation', 'start_test_hold_tip_bank_verification', 'check_test_hold_tip_settlement',
  ]);
});

it('uses the ordinary verified receipt to offer follow-up without saying there was no visit payment', async () => {
  const paid = { ...initial, payment: 'verified_at_checkout', revision: 0 };
  const request = vi.fn().mockResolvedValueOnce(json(paid))
    .mockResolvedValueOnce(json({ ...paid, revision: 1, rating: 'happy' }))
    .mockResolvedValueOnce(json({ ...paid, revision: 2, rating: 'happy', tip: { percent: 0, cents: 0 } }));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" />);
  expect(await screen.findByText('Visit payment was verified at checkout.')).toBeVisible();
  expect(screen.queryByText('No payment was collected.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Happy' }));
  await screen.findByText('Thanks for your feedback: Happy.');
  fireEvent.click(screen.getByRole('button', { name: 'Continue without a tip' }));
  await screen.findByText('No tip selected. No tip was charged.');
  expect(screen.getByRole('link', { name: 'Choose a date and time' })).toBeVisible();
  expect(request.mock.calls[2][1]).toMatchObject({ body: JSON.stringify({ action: 'tip', percent: 0, revision: 1 }) });
});

it('only pays the exact ordinary tip after explicit confirmation and checks a pending result without retrying', async () => {
  const paid = { ...initial, payment: 'verified_at_checkout', revision: 1, tip: { percent: 7, cents: 210 } };
  const tip = { percent: 7, tipCents: 210, paymentRevision: 9 };
  const view = (state: string, extra = {}) => json({ ...paid, ordinaryTip: { ...tip, state, ...extra } });
  const request = vi.fn().mockResolvedValueOnce(view('not_authorized'))
    .mockResolvedValueOnce(view('authorized', { canPrepare: true }))
    .mockResolvedValueOnce(view('prepared', { canPay: true }))
    .mockResolvedValueOnce(view('settlement_pending', { canCheck: true, canVerifyWithBank: true }))
    .mockResolvedValueOnce(json({ outcome: 'verify_tip_with_bank', revision: 9, totalCents: 4500, tipCents: 210,
      account: 'acct_A', publishableKey: 'pk_live_Fictional', clientSecret: 'pi_Tip_secret_Fictional' }))
    .mockResolvedValueOnce(view('paid'));
  vi.stubGlobal('fetch', request);
  render(<OperationalVisitReceipt reference="receipt-ref" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Approve $2.1 tip' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Prepare tip payment' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Pay $2.1 tip' }));
  const check = await screen.findByRole('button', { name: 'Check tip payment' });
  expect(screen.queryByRole('button', { name: 'Pay $2.1 tip' })).toBeNull();
  expect(check).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Choose a date and time' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Verify tip with your bank' }));
  expect(await screen.findByText('Thank you. Your tip payment was verified.')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Choose a date and time' })).toBeVisible();
  expect(request.mock.calls.slice(1).map(([, init]) => JSON.parse(String(init.body)))).toEqual([
    { action: 'authorize_ordinary_paid_tip', authorizeExactTip: true, ...tip },
    { action: 'prepare_ordinary_paid_tip', ...tip },
    { action: 'execute_ordinary_paid_tip', confirmExactTip: true, ...tip },
    { action: 'start_ordinary_paid_tip_bank_verification', confirmExactTip: true, ...tip },
    { action: 'read_ordinary_paid_tip', ...tip },
  ]);
});

describe('live replacement for a booking hold below the final total', () => {
  const amount = { revision: 4, totalCents: 6500 };
  const review = { ...amount, outcome: 'review_visit_total', currency: 'usd', travelMinutes: 15, onSiteMinutes: 50,
    travelCents: 1500, onSiteCents: 5000, approval: 'approved', charge: 'disabled', funding: 'booking_hold_replacement' };
  const step = (replacement: string) => json({ ...review, replacement });
  const handoff = { ...amount, outcome: 'verify_with_bank', account: 'acct_Fictional', publishableKey: 'pk_live_Fictional',
    clientSecret: 'pi_Fictional_secret_Fictional' };

  it('requires consent to overlapping holds, checks authorization after the bank, then takes a distinct exact payment click', async () => {
    bank.mockReset().mockResolvedValue({ paymentIntent: { status: 'requires_capture' } });
    const request = vi.fn().mockResolvedValueOnce(step('authorize')).mockResolvedValueOnce(step('verify_bank'))
      .mockResolvedValueOnce(json(handoff)).mockResolvedValueOnce(step('ready_to_pay'))
      .mockResolvedValueOnce(step('check_payment')).mockResolvedValueOnce(json({ ...amount, outcome: 'paid', followupReady: true }))
      .mockResolvedValueOnce(json({ ...amount, outcome: 'completed', travelMinutes: 15, onSiteMinutes: 50,
        travelCents: 1500, onSiteCents: 5000, payment: 'verified_at_checkout', rating: null, review: null, tip: null, tipAllowed: true }));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" />);
    const authorize = await screen.findByRole('button', { name: 'Authorize $65 hold' });
    expect(authorize).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /original \$50 hold and the new \$65 hold/ }));
    fireEvent.click(authorize);
    fireEvent.click(authorize);
    expect(screen.queryByRole('button', { name: 'Pay $65' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Verify new hold with your bank' }));
    const pay = await screen.findByRole('button', { name: 'Pay $65' });
    expect(bank).toHaveBeenCalledExactlyOnceWith(handoff);
    expect(screen.queryByText(handoff.clientSecret)).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(4);
    fireEvent.click(pay);
    fireEvent.click(pay);
    fireEvent.click(await screen.findByRole('button', { name: 'Check payment status' }));
    expect(await screen.findByText('Your visit is complete')).toBeVisible();
    expect(request.mock.calls.filter(([, opts]) => opts.method === 'POST').map(([, opts]) => JSON.parse(String(opts.body)))).toEqual([
      { ...amount, action: 'authorize_live_booking_hold_replacement', acknowledgeHoldOverlap: true },
      { ...amount, action: 'verify_live_booking_hold_replacement_with_bank' },
      { ...amount, action: 'read_live_booking_hold_replacement' },
      { ...amount, action: 'pay_live_booking_hold_replacement', authorizeExactCharge: true },
      { ...amount, action: 'read_live_booking_hold_replacement_payment' },
    ]);
  });

  it('cannot offer payment on a changed breakdown, nor retry a possibly dispatched payment automatically', async () => {
    const request = vi.fn().mockResolvedValueOnce(step('authorize'))
      .mockResolvedValueOnce(step('ready_to_pay'))
      .mockResolvedValueOnce(json({ ...review, replacement: 'ready_to_pay', travelCents: 1400, onSiteCents: 5100 }))
      .mockResolvedValueOnce(step('ready_to_pay'))
      .mockResolvedValueOnce(json({ ...amount, revision: 5, outcome: 'paid', followupReady: true }))
      .mockResolvedValueOnce(step('ready_to_pay'));
    vi.stubGlobal('fetch', request);
    render(<OperationalVisitReceipt reference="receipt-ref" />);
    const authorize = await screen.findByRole('button', { name: 'Authorize $65 hold' });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(authorize);
    const check = await screen.findByRole('button', { name: 'Check replacement hold' });
    expect(screen.queryByRole('button', { name: 'Pay $65' })).not.toBeInTheDocument();
    fireEvent.click(check);
    fireEvent.click(await screen.findByRole('button', { name: 'Pay $65' }));
    const status = await screen.findByRole('button', { name: 'Check payment status' });
    fireEvent.click(status);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(6));
    expect(screen.queryByRole('button', { name: 'Pay $65' })).not.toBeInTheDocument();
    expect(screen.queryByText('Your visit is complete')).not.toBeInTheDocument();
  });
});

it('shows a verified travel-only cancellation receipt without a tip, rating, or on-site charge', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({
    outcome: 'travel_cancellation', revision: 0, travelMinutes: 7, onSiteMinutes: 0,
    travelCents: 700, onSiteCents: 0, totalCents: 700, payment: 'verified_at_checkout',
    rating: null, review: null, tipAllowed: false, tip: null, rebookingDismissed: false,
  })));
  render(<OperationalVisitReceipt reference="00000000-0000-4000-8000-000000000001" />);
  expect(await screen.findByRole('heading', { name: 'Cancellation receipt' })).toBeVisible();
  expect(screen.getByText('Travel payment was verified.')).toBeVisible();
  expect(screen.queryByText('How was your visit? (Optional)')).toBeNull();
  expect(screen.queryByText('Optional tip')).toBeNull();
  expect(screen.getByRole('link', { name: 'Request another visit' })).toHaveAttribute('href', '/booking');
});
