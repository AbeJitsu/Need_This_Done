import { fireEvent, render, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import CalmerQuoteRequest from '@/components/public/CalmerQuoteRequest';
import { visitMeteredRates } from '@/lib/visit-pricing';

afterEach(() => vi.restoreAllMocks());

it('previews Abe, Andrea or both only in the fictional quote and never submits the choice', async () => {
  const post = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
    status: 'received', testMode: true, requestOnly: true, reference: '12345678-1234-1234-1234-123456789123',
    estimatedLaborCents: 4500, rateVersion: visitMeteredRates.version,
  }), { status: 201 }));
  const view = render(<CalmerQuoteRequest testSubmissionEnabled meteredTestSubmission requestOnlyRehearsal />);
  const form = view.getByRole('form', { name: 'Preview visit request' });
  const fields = within(form);
  const helper = fields.getByLabelText('Preferred helper (optional)');
  expect(helper).toHaveAccessibleDescription(/isn’t sent or saved.*doesn’t guarantee a helper/);
  expect(within(helper).getAllByRole('option').map(option => option.textContent))
    .toEqual(['No preference', 'Abe', 'Andrea', 'Both']);
  fireEvent.change(helper, { target: { value: 'Both' } });
  fireEvent.change(fields.getByLabelText('Your goals or tasks'), { target: { value: 'Move a fictional bookshelf.' } });
  fireEvent.change(fields.getByLabelText('Service ZIP code'), { target: { value: '34442' } });
  fireEvent.change(fields.getByLabelText('Name'), { target: { value: 'Fictional Customer' } });
  fireEvent.change(fields.getByLabelText('Email'), { target: { value: 'sample@example.invalid' } });
  fireEvent.click(fields.getByRole('button', { name: '45 min work', exact: true }));
  fireEvent.submit(form);
  expect(view.getByText('Helper preference (preview only)').nextElementSibling).toHaveTextContent('Both');
  expect(view.getByText('$65.00')).toBeVisible();
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole('button', { name: 'Save fictional test request' }));
  expect(await view.findByText('Test request received. You’re not booked yet.')).toBeVisible();
  const body = JSON.parse(String(post.mock.calls[0][1]?.body));
  expect(body).toMatchObject({ minutes: 45, email: 'sample@example.invalid' });
  expect(JSON.stringify(body)).not.toContain('Both');
  fireEvent.click(fields.getByRole('button', { name: 'Clear draft' }));
  expect(helper).toHaveValue('No preference');
});

it('keeps the preference off public and real intake, including when rehearsal props overlap', () => {
  const publicPage = render(<CalmerQuoteRequest />);
  expect(publicPage.queryByLabelText('Preferred helper (optional)')).toBeNull();
  publicPage.unmount();
  const live = render(<CalmerQuoteRequest operationalIntakeOpen testSubmissionEnabled requestOnlyRehearsal />);
  expect(live.queryByLabelText('Preferred helper (optional)')).toBeNull();
});

it('submits the configured preference only as a hint to ordinary intake', async () => {
  const post = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
    status: 'received', appointmentConfirmed: false, reference: '12345678-1234-1234-1234-123456789123',
  }), { status: 201 }));
  const view = render(<CalmerQuoteRequest operationalIntakeOpen operationalHelperPreferenceEnabled />);
  const form = view.getByRole('form', { name: 'Request a visit' });
  const fields = within(form);
  fireEvent.change(fields.getByLabelText('Preferred helper (optional)'), { target: { value: 'Andrea' } });
  fireEvent.change(fields.getByLabelText('Your goals or tasks'), { target: { value: 'Move a fictional bookshelf.' } });
  fireEvent.change(fields.getByLabelText('Service ZIP code'), { target: { value: '34442' } });
  fireEvent.change(fields.getByLabelText('Name'), { target: { value: 'Fictional Customer' } });
  fireEvent.change(fields.getByLabelText('Email'), { target: { value: 'sample@example.invalid' } });
  fireEvent.submit(form);
  fireEvent.click(view.getByRole('button', { name: 'Send visit request' }));
  await view.findByText('Request received. You’re not booked yet.');
  expect(post.mock.calls[0][0]).toBe('/api/visit-requests/operational');
  const body = JSON.parse(String(post.mock.calls[0][1]?.body));
  expect(body).toMatchObject({ providerPreference: 'Andrea' });
  expect(body).not.toHaveProperty('assignedProvider');
});
