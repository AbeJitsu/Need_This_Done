import { describe, expect, it } from 'vitest';
import { renderVisitEmail, testVisitEmailLinks, type VisitEmailKind } from '@/lib/visit-email-content';

const path = '/visit#00000000-0000-4000-8000-000000000001.' + 'a'.repeat(43);
const origin = 'http://127.0.0.1:3100';
const links = testVisitEmailLinks(origin, path);

describe('visit email templates', () => {
  const cases: [VisitEmailKind, string][] = [
    ['customer_received', 'Check request status'],
    ['customer_confirmed', 'See my appointment'],
    ['customer_rescheduled', 'See the new time'],
    ['customer_canceled', 'See my appointments'],
    ['customer_arrived', 'See time so far'],
    ['customer_completed', 'See my appointment'],
    ['customer_declined', 'Visit status help'],
    ['customer_receipt', 'View my receipt'],
    ['owner_request', 'Review the request'],
    ['owner_card_ready', 'Open Operations'],
  ];
  it.each(cases)('renders %s in readable HTML and plain text', async (kind, action) => {
    const result = await renderVisitEmail(kind, links, true);
    expect(result.subject).toMatch(/^\[Test\] /);
    expect(result.html).toContain('lang="en"');
    expect(result.html).toContain('<h1');
    expect(result.html).toContain(action);
    expect(result.text.toLowerCase()).toContain(action.toLowerCase());
    expect(result.text).toContain('No real appointment or payment.');
  });

  it('uses the private link for the customer arrival email only, not the owner or receipt', async () => {
    const arrived = await renderVisitEmail('customer_arrived', links, true);
    const received = await renderVisitEmail('customer_received', links, true);
    expect(arrived.html).toContain(origin + path);
    expect(arrived.text).toContain(origin + path);
    expect(received.text).toContain('not booked yet');
    for (const kind of ['owner_request', 'customer_receipt', 'customer_completed'] as const) {
      expect((await renderVisitEmail(kind, links, true)).html).not.toContain(path);
    }
    expect((await renderVisitEmail('customer_completed', links, true)).subject).not.toContain('receipt');
  });

  it('does not build tracking links to a foreign host or untrusted path', () => {
    expect(testVisitEmailLinks('https://outside.invalid', path)).toEqual({});
    expect(testVisitEmailLinks(origin, '//outside.invalid/visit').tracking).toBeUndefined();
    expect(testVisitEmailLinks(origin, '/visit#bad').tracking).toBeUndefined();
  });
});
