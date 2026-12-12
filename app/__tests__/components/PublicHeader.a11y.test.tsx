import { renderToString } from 'react-dom/server';
import { fireEvent, render } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import PublicHeader from '@/components/public/PublicHeader';
const route = vi.hoisted(() => ({ pathname: '/services' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));
expect.extend(toHaveNoViolations);

it('marks the current route, returns focus on Escape, and closes on route changes', async () => {
  route.pathname = '/services';
  const view = render(<PublicHeader />);
  const trigger = view.getByRole('button', { name: 'Open navigation menu' });
  fireEvent.click(trigger);
  expect(view.getAllByRole('link', { name: 'Services' }).every(link => link.getAttribute('aria-current') === 'page')).toBe(true);
  const nav = view.getByRole('navigation', { name: 'Mobile navigation' });
  expect(nav.querySelector('a[aria-current="page"]')).toHaveTextContent('Services');
  expect(nav.querySelector('a[href="/#request-visit"]')).toHaveTextContent('Plan a visit');
  nav.querySelector<HTMLAnchorElement>('a[aria-current="page"]')?.focus();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(trigger).toHaveFocus();
  expect(view.queryByRole('navigation', { name: 'Mobile navigation' })).toBeNull();
  fireEvent.click(trigger);
  route.pathname = '/pricing';
  view.rerender(<PublicHeader />);
  expect(view.queryByRole('navigation', { name: 'Mobile navigation' })).toBeNull();
  expect(view.getByRole('link', { name: 'Pricing' })).toHaveAttribute('aria-current', 'page');
  expect(await axe(view.container)).toHaveNoViolations();
});


it('keeps the server-rendered menu button disabled until its click handler is interactive', () => {
  const document = new DOMParser().parseFromString(renderToString(<PublicHeader />), 'text/html');
  expect(document.querySelector('button[aria-label="Open navigation menu"]')?.hasAttribute('disabled')).toBe(true);
  const view = render(<PublicHeader />);
  expect(view.getByRole('button', { name: 'Open navigation menu' })).toBeEnabled();
});
