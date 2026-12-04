// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import VisitTracking from '@/components/public/VisitTracking';

const reference = '00000000-0000-4000-8000-000000000001';
const statusToken = 'a'.repeat(43);
const timerToken = 'b'.repeat(43);

function followEmailLink(token: string) {
  act(() => {
    window.history.pushState(null, '', '/visit#' + reference + '.' + token);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
}

beforeEach(() => { window.history.replaceState(null, '', '/visit'); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('accepts a new private email link in the same tab without storing the token in the URL', async () => {
  const statusRequest = vi.fn(async (_url: string, request: RequestInit) => {
    const { token } = JSON.parse(String(request.body));
    return Response.json(token === timerToken
      ? { status: 'in_progress', testMode: true, elapsedMinutes: 2 }
      : { status: 'received', testMode: true });
  });
  vi.stubGlobal('fetch', statusRequest);
  render(createElement(VisitTracking));
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('private link from your email'));
  expect(statusRequest).not.toHaveBeenCalled();

  followEmailLink(statusToken);
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Request received'));
  expect(window.location.hash).toBe('');
  expect(screen.queryByText('Time so far:')).toBeNull();

  followEmailLink(timerToken);
  await screen.findByText(/2 minutes/);
  expect(screen.getByRole('status').textContent).toBe('In progress (test)');
  expect(window.location.hash).toBe('');
  expect(statusRequest).toHaveBeenLastCalledWith('/api/visit-status', expect.objectContaining({
    body: JSON.stringify({ reference, token: timerToken }),
  }));
});
