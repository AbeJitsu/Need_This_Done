import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import OperationalVisitEmailControl from '@/components/dashboard/OperationalVisitEmailControl';

const reference = '00000000-0000-4000-8000-000000000001';
const recipient = 'customer@example.org';
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('asks for confirmation before submitting the displayed quote revision', async () => {
  const send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
    outcome: 'accepted', delivery: 'provider_accepted',
  }));
  render(<OperationalVisitEmailControl reference={reference} recipient={recipient} readiness="ready"
    kind={{ type: 'quote_ready', revision: 3 }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Send quote email' }));
  expect(screen.getByText('Send the visit quote to customer@example.org?')).toBeVisible();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm send' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Inbox delivery isn’t confirmed.');
  expect(send).toHaveBeenCalledExactlyOnceWith('/api/visit-requests/owner/lifecycle-delivery/' + reference + '/send',
    expect.objectContaining({ method: 'POST', headers: { 'If-Match': '"quote_ready:3"' } }));
});

it('shows no retry control for an uncertain result or accepted receipt read from storage', async () => {
  const send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ outcome: 'needs_review' }, { status: 409 }));
  const props = { reference, recipient, kind: { type: 'checkout' as const, revision: 9 } };
  const view = render(<OperationalVisitEmailControl {...props} readiness="ready" />);
  fireEvent.click(screen.getByRole('button', { name: 'Send visit summary email' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm send' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm this email.');
  expect(screen.queryByRole('button')).toBeNull();
  view.rerender(<OperationalVisitEmailControl {...props} readiness="accepted" />);
  expect(screen.getByRole('status')).toHaveTextContent('accepted the post-visit summary');
  expect(screen.queryByRole('button')).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
});

it('confirms the exact declined revision only after the owner clicks Confirm send', async () => {
  const send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
    outcome: 'accepted', delivery: 'provider_accepted',
  }));
  render(<OperationalVisitEmailControl reference={reference} recipient={recipient} readiness="ready"
    kind={{ type: 'declined', revision: 1 }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Send request-declined email' }));
  expect(screen.getByText('Send the request-declined update to customer@example.org?')).toBeVisible();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm send' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Inbox delivery isn’t confirmed.');
  expect(send).toHaveBeenCalledExactlyOnceWith('/api/visit-requests/owner/lifecycle-delivery/' + reference + '/send',
    expect.objectContaining({ method: 'POST', headers: { 'If-Match': '"declined:1"' } }));
});

it('requires explicit confirmation before handing off the guest arrival capability', async () => {
  const send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
    outcome: 'accepted', delivery: 'provider_accepted',
  }));
  render(<OperationalVisitEmailControl reference={reference} recipient={recipient} readiness="ready"
    kind={{ type: 'arrival_link', revision: 5 }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Send guest arrival email' }));
  expect(screen.getByText('Send the private guest timer link to customer@example.org?')).toBeVisible();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm send' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Inbox delivery isn’t confirmed.');
  expect(send).toHaveBeenCalledExactlyOnceWith('/api/visit-requests/owner/lifecycle-delivery/' + reference + '/send',
    expect.objectContaining({ method: 'POST', headers: { 'If-Match': '"arrival_link:5"' } }));
});

it('confirms a paid receipt by its exact revision, without submitting on selection', async () => {
  const send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
    outcome: 'accepted', delivery: 'provider_accepted',
  }));
  render(<OperationalVisitEmailControl reference={reference} recipient={recipient} readiness="ready"
    kind={{ type: 'paid_receipt', revision: 7 }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Send paid receipt email' }));
  expect(screen.getByText('Send the paid receipt to customer@example.org?')).toBeVisible();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm send' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Inbox delivery isn’t confirmed.');
  expect(send).toHaveBeenCalledExactlyOnceWith('/api/visit-requests/owner/lifecycle-delivery/' + reference + '/send',
    expect.objectContaining({ method: 'POST', headers: { 'If-Match': '"paid_receipt:7"' } }));
});
