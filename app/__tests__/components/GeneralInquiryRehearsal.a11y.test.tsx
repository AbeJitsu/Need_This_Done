import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import GeneralInquiryRehearsal from '@/components/public/GeneralInquiryRehearsal';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('checks a separate fictional inquiry without claiming a message was sent', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ outcome: 'inquiry_simulated', saved: false, sent: false, booked: false }));
  vi.stubGlobal('fetch', fetch);
  render(<GeneralInquiryRehearsal />);
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Fictional Customer' } });
  fireEvent.change(screen.getByLabelText('Fictional email'), { target: { value: 'asked@example.invalid' } });
  fireEvent.change(screen.getByLabelText('Your question'), { target: { value: 'Can I ask about a visit?' } });
  const form = screen.getByRole('form', { name: 'Ask a question (fictional preview)' });
  expect(form).toHaveAttribute('method', 'post');
  fireEvent.submit(form);
  expect(await screen.findByRole('status')).toHaveTextContent('Nothing was saved, sent, or booked.');
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith('/api/contact/inquiry', expect.objectContaining({
    method: 'POST',
    body: JSON.stringify({ name: 'Fictional Customer', email: 'asked@example.invalid', question: 'Can I ask about a visit?' }),
  }));
});

it('preserves the draft and reports an error for an ambiguous reply', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ outcome: 'inquiry_simulated' })));
  render(<GeneralInquiryRehearsal />);
  fireEvent.change(screen.getByLabelText('Your question'), { target: { value: 'A fictional question.' } });
  fireEvent.submit(screen.getByRole('form'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify the fictional inquiry.');
  expect(screen.getByLabelText('Your question')).toHaveValue('A fictional question.');
});

it('only acknowledges its own durable reference and retries an unchanged draft', async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new Error('lost reply')).mockImplementationOnce(async (_url, init) => {
    const { reference } = JSON.parse(init.body);
    return Response.json({ outcome: 'inquiry_received', reference, saved: true, sent: false, booked: false });
  });
  vi.stubGlobal('fetch', fetch);
  render(<GeneralInquiryRehearsal operational />);
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Reader' } });
  fireEvent.change(screen.getByLabelText('Email you check'), { target: { value: 'reader@example.org' } });
  fireEvent.change(screen.getByLabelText('Your question'), { target: { value: 'A question for review.' } });
  fireEvent.submit(screen.getByRole('form'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Retry the original inquiry');
  expect(screen.getByLabelText('Your question')).toBeDisabled();
  fireEvent.submit(screen.getByRole('form'));
  expect(await screen.findByRole('status')).toHaveTextContent('No visit was requested.');
  expect(fetch.mock.calls[0][1].body).toEqual(fetch.mock.calls[1][1].body);
  expect(screen.queryByRole('button')).toBeNull();
});
