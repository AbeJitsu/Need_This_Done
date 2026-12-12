import { saveRepeatVisitPreference } from '@/lib/repeat-visit-preference';
import { fireEvent, render, within } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import ContactPage from '@/app/contact/page';
import CalmerQuoteRequest from '@/components/public/CalmerQuoteRequest';

vi.mock("server-only", () => ({}));

expect.extend(toHaveNoViolations);

function fillFictionalDraft(form: HTMLElement, time = '2 hours') {
  const fields = within(form);
  fireEvent.change(fields.getByLabelText('Your goals or tasks'), { target: { value: 'Organize a fictional shelf.' } });
  fireEvent.change(fields.getByLabelText('Service ZIP code'), { target: { value: '34442' } });
  fireEvent.change(fields.getByLabelText('Name', { exact: true }), { target: { value: 'Fictional Customer' } });
  fireEvent.change(fields.getByLabelText('Email', { exact: true }), { target: { value: 'fictional@example.invalid' } });
  fireEvent.click(fields.getByRole('button', { name: time, exact: true }));
}

describe('CALMER inquiry and quote preview', () => {
  afterEach(() => vi.restoreAllMocks());

  it('offers accessible next steps without collecting an inquiry in contact preview', async () => {
    const view = render(<ContactPage />);
    expect(view.getByRole('heading', { level: 1, name: /find the right\s*next step/i })).toBeVisible();
    expect(view.getByText(/This page doesn’t send a message/)).toBeVisible();
    expect(view.getByRole('link', { name: 'Plan a visit' })).toHaveAttribute('href', '/#request-visit');
    expect(view.getByRole('link', { name: 'Common questions' })).toHaveAttribute('href', '/faq');
    expect(view.queryByRole('textbox')).toBeNull();
    expect(await axe(view.container)).toHaveNoViolations();
  });

  it('reviews and edits a quote accessibly without a category or network write', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const view = render(<CalmerQuoteRequest />);
    const form = view.getByRole('form', { name: 'Preview visit request' });
    expect(within(form).getByLabelText('Your goals or tasks')).toBeRequired();
    expect(within(form).getByLabelText('Email', { exact: true })).toBeRequired();
    fillFictionalDraft(form, '45 min work');
    fireEvent.submit(form);
    expect(view.getByRole('heading', { name: '5. Review your draft' })).toHaveFocus();
    expect(view.getByText('No category selected')).toBeVisible();
    expect(view.getByText('45 min · $45.00')).toBeVisible();
    expect(view.getByText('$65.00')).toBeVisible();
    expect(view.queryByRole('button', { name: 'Save fictional test request' })).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await axe(view.container)).toHaveNoViolations();

    fireEvent.click(view.getByRole('button', { name: 'Edit request' }));
    const goals = within(form).getByLabelText('Your goals or tasks');
    expect(goals).toHaveFocus();
    expect(goals).toHaveValue('Organize a fictional shelf.');
  });

  it('preserves the draft and the request key when a fictional local submit must retry', async () => {
    const reference = '12345678-1234-1234-1234-123456789123';
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        status: 'received', testMode: true, reference, estimatedLaborCents: 16000,
      }), { status: 201 }));
    const view = render(<CalmerQuoteRequest testSubmissionEnabled />);
    const form = view.getByRole('form', { name: 'Preview visit request' });
    fillFictionalDraft(form);
    fireEvent.submit(form);
    fireEvent.click(view.getByRole('button', { name: 'Save fictional test request' }));
    expect(await view.findByText('Could not verify receipt. Retry the same draft.')).toBeVisible();
    expect(within(form).getByLabelText('Your goals or tasks')).toHaveValue('Organize a fictional shelf.');

    fireEvent.click(view.getByRole('button', { name: 'Save fictional test request' }));
    expect(await view.findByText('Test request saved.')).toBeVisible();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const calls = fetchSpy.mock.calls.map(([url, init]) => {
      expect(url).toBe('/api/visit-requests');
      expect(init?.method).toBe('POST');
      return JSON.parse(String(init?.body));
    });
    expect(calls[0]).toEqual(calls[1]);
    expect(calls[0]).toMatchObject({
      goals: 'Organize a fictional shelf.', email: 'fictional@example.invalid', minutes: 120,
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    expect(await axe(view.container)).toHaveNoViolations();
  });
  it('starts a blank repeat request without an automatic submission', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const view = render(<CalmerQuoteRequest operationalIntakeOpen repeatVisit />);
    expect(view.getByText('Plan another visit.')).toBeVisible();
    const preferredDate = view.getByLabelText('Preferred date (optional)');
    expect(preferredDate).toHaveAccessibleDescription(/fresh request, not a confirmed booking/);
    expect(preferredDate).toHaveValue('');
    expect(view.getByLabelText('Name')).toHaveValue('');
    expect(view.getByLabelText('Email')).toHaveValue('');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('submits the minimal ordinary request to its own lane and waits for an unconfirmed receipt', async () => {
    const reference = '12345678-1234-1234-1234-123456789123';
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'received', requestOnly: true, reference }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'received', appointmentConfirmed: false, reference }), { status: 201 }));
    const view = render(<CalmerQuoteRequest operationalIntakeOpen requestPilotOpen testSubmissionEnabled />);
    const form = view.getByRole('form', { name: 'Request a visit' });
    fillFictionalDraft(form, '45 min work');
    fireEvent.submit(form);
    const submit = view.getByRole('button', { name: 'Send visit request' });
    fireEvent.click(submit);
    expect(await view.findByRole('alert')).toHaveTextContent('Could not verify receipt');
    expect(view.getByRole('button', { name: 'Edit request' })).toBeDisabled();
    expect(view.getByRole('button', { name: 'Clear draft' })).toBeDisabled();
    fireEvent.click(view.getByRole('button', { name: 'Retry original request' }));
    expect(await view.findByText('Request received. You’re not booked yet.')).toBeVisible();
    expect(view.getByText('Nothing was booked or charged. Keep this reference for your records.')).toBeVisible();
    expect(view.getByText('We haven’t confirmed a status email. There’s no need to send another request.')).toBeVisible();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const calls = fetchSpy.mock.calls.map(([url, init]) => {
      expect(url).toBe('/api/visit-requests/operational');
      expect(init?.method).toBe('POST');
      return JSON.parse(String(init?.body));
    });
    expect(calls[0]).toEqual(calls[1]);
    expect(calls[0]).toEqual({
      requestId: expect.any(String), categories: [], goals: 'Organize a fictional shelf.',
      minutes: 45, date: '', block: 'Flexible', participation: 'Flexible', zip: '34442',
      name: 'Fictional Customer', email: 'fictional@example.invalid',
    });
    expect(await axe(view.container)).toHaveNoViolations();
  });


  it('explains the private status email without claiming it was delivered or offering a token', async () => {
    const reference = '12345678-1234-1234-1234-123456789123';
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({
      status: 'received', reference, appointmentConfirmed: false, confirmationEmailScheduled: true,
    }, { status: 201 }));
    const view = render(<CalmerQuoteRequest operationalIntakeOpen />);
    const form = view.getByRole('form', { name: 'Request a visit' });
    fillFictionalDraft(form, '45 min work');
    fireEvent.submit(form);
    fireEvent.click(view.getByRole('button', { name: 'Send visit request' }));
    expect(await view.findByText('Check your email for a private status link. It may take a few minutes.')).toBeVisible();
    expect(view.getByText('Reference: ' + reference)).toBeVisible();
    expect(view.queryByRole('link', { name: /status/i })).toBeNull();
  });

  it('shows first-name helper profiles only in the protected booking rehearsal', () => {
    const site = render(<CalmerQuoteRequest operationalIntakeOpen operationalHelperPreferenceEnabled />);
    expect(site.getByLabelText('Preferred helper (optional)')).toBeVisible();
    expect(site.queryByText('Meet the helpers')).toBeNull();
    site.unmount();

    const preview = render(<CalmerQuoteRequest testSubmissionEnabled requestOnlyRehearsal meteredTestSubmission />);
    const profiles = preview.getByText('Meet the helpers').closest('details');
    expect(profiles).not.toBeNull();
    profiles?.setAttribute('open', '');
    expect(within(profiles!).getByText('Abe', { exact: true })).toBeVisible();
    expect(within(profiles!).getByText('Andrea', { exact: true })).toBeVisible();
    expect(within(profiles!).getByText(/preferences aren’t guaranteed/i)).toBeVisible();
    const form = preview.getByRole('form', { name: 'Preview visit request' });
    fillFictionalDraft(form, '45 min work');
    fireEvent.change(preview.getByLabelText('Preferred helper (optional)'), { target: { value: 'Both' } });
    fireEvent.submit(form);
    expect(preview.getByText('Helper preference (preview only)')).toBeVisible();
    expect(preview.getByText('Both', { selector: 'dd' })).toBeVisible();
    expect(preview.getByText('A preference doesn’t guarantee a helper or change your estimate.', { exact: false })).toBeVisible();
  });

  it('uses a chosen next-visit preference once without submitting or carrying old details', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    saveRepeatVisitPreference({ date: future, preferredTime: '10:30' });
    const view = render(<CalmerQuoteRequest operationalIntakeOpen repeatVisit />);
    expect(view.getByLabelText('Preferred date (optional)')).toHaveValue(future);
    expect(view.getByLabelText('Specific time, if you have one (Eastern)')).toHaveValue('10:30');
    expect(view.getByLabelText('Name')).toHaveValue('');
    expect(view.getByLabelText('Your goals or tasks')).toHaveValue('');
    expect(fetchSpy).not.toHaveBeenCalled();
    view.unmount();
    const fresh = render(<CalmerQuoteRequest operationalIntakeOpen repeatVisit />);
    expect(fresh.getByLabelText('Preferred date (optional)')).toHaveValue('');
  });

});
