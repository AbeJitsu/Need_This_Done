// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import VisitClaim from '@/components/public/VisitClaim';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('requires a deliberate click, keeps the invite out of the URL, and retries after sign-in', async () => {
  const reference = '00000000-0000-4000-8000-000000000001';
  const token = 'b'.repeat(43);
  window.history.replaceState(null, '', '/visit/claim#' + reference + '.' + token);
  const request = vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ linked: true }));
  vi.stubGlobal('fetch', request);
  render(createElement(VisitClaim));
  const link = await screen.findByRole('button', { name: 'Link my visit' });
  expect(window.location.hash).toBe('');
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(link);
  await screen.findByText('Sign in in a new tab, then come back here and select Link my visit.');
  const signIn = screen.getByRole('link', { name: 'Sign in in a new tab' });
  expect(signIn.getAttribute('href')).toBe('/login?next=/my-visits');
  expect(signIn.getAttribute('rel')).toBe('noopener noreferrer');
  fireEvent.click(link);
  await screen.findByText('Your visit is linked.');
  expect(screen.getByRole('link', { name: 'See my appointments' }).getAttribute('href')).toBe('/my-visits');
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenLastCalledWith('/api/visit-claims', expect.objectContaining({
    body: JSON.stringify({ reference, token }),
  }));
});
