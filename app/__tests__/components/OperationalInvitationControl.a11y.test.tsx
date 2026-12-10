import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import OperationalInvitationControl from '@/components/dashboard/OperationalInvitationControl';

const reference = '00000000-0000-4000-8000-000000000001';
const props = { reference, replyEmail: 'customer@example.org', accountLink: 'ready' as const };
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('shows the saved recipient and sends only after confirmation', async () => {
  const send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
    invitation: 'accepted', delivery: 'provider_accepted',
  }));
  render(<OperationalInvitationControl {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Send account invitation' }));
  expect(screen.getByText(/send the account-link invitation to customer@example.org/i)).toBeVisible();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Send account invitation' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm send' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Inbox delivery isn’t confirmed.');
  expect(send).toHaveBeenCalledExactlyOnceWith('/api/visit-requests/owner/access-invitation/' + reference, expect.objectContaining({ method: 'POST', credentials: 'same-origin' }));
});

it('does not duplicate an invitation with uncertain or previously prepared status', async () => {
  const send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ delivery: 'disabled' }, { status: 503 }));
  const view = render(<OperationalInvitationControl {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Send account invitation' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm send' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Refresh requests');
  expect(screen.queryByRole('button')).toBeNull();
  view.rerender(<OperationalInvitationControl {...props} accountLink="review" />);
  expect(screen.getByText(/invitation already prepared/i)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Check invitation status' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Confirm replacement' })).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
});
