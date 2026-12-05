import { describe, expect, it } from 'vitest';
import { renderVisitEmail, testVisitEmailLinks, type VisitEmailKind } from '@/lib/visit-email-content';

const path = '/visit#00000000-0000-4000-8000-000000000001.' + 'a'.repeat(43);
const origin = 'http://127.0.0.1:3100';
const claimPath = '/visit/claim#00000000-0000-4000-8000-000000000001.' + 'b'.repeat(43);
const reference = '00000000-0000-4000-8000-000000000001';
const links = testVisitEmailLinks(origin, path, claimPath, reference);

describe('visit email templates', () => {
  const cases: [VisitEmailKind, string][] = [
    ['customer_received', 'Check request status'],
    ['customer_account_invite', 'Link my visit'],
    ['customer_confirmed', 'See my appointment'],
    ['customer_quote_ready', 'Review my quote'],
    ['customer_time_suggested', 'Review suggested time'],
    ['customer_rescheduled', 'See the new time'],
    ['customer_canceled', 'See my appointments'],
    ['customer_arrived', 'See time so far'],
    ['customer_on_the_way', 'See my appointment'],
    ['customer_metered_arrived', 'See time so far'],
    ['customer_completed', 'See my appointment'],
    ['customer_declined', 'Visit status help'],
    ['customer_receipt', 'View my receipt'],
    ['owner_request', 'Review request'],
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

  it('emails a proposed quote without a private token or claiming confirmation', async () => {
    const offer = await renderVisitEmail('customer_quote_ready', links, true);
    expect(offer.subject).toBe('[Test] Your visit quote is ready');
    expect(offer.text).toContain('until you agree');
    for (const field of ['html', 'text'] as const) {
      expect(offer[field]).toContain(origin + '/my-visits#visit-' + reference);
      expect(offer[field]).not.toContain(path);
      expect(offer[field]).not.toContain(claimPath);
    }
  });

  it('keeps departure status behind sign-in and arrival time in its separate private link', async () => {
    const departed = await renderVisitEmail('customer_on_the_way', links, true);
    const arrived = await renderVisitEmail('customer_metered_arrived', links, true);
    for (const field of ['html', 'text'] as const) {
      expect(departed[field]).toContain(origin + '/my-visits');
      expect(departed[field]).not.toContain(path);
      expect(departed[field]).not.toContain(claimPath);
      expect(arrived[field]).toContain(origin + path);
    }
    expect(departed.text).toContain('Travel time starts when we leave');
    expect(arrived.text).toContain('since departure');
  });

  it('keeps the one-use invitation separate from status and timer messages', async () => {
    const invite = await renderVisitEmail('customer_account_invite', links, true);
    expect(invite.html).toContain(origin + claimPath);
    expect(invite.text).toContain(origin + claimPath);
    expect(invite.text).not.toContain(origin + path);
    expect(invite.text).toContain('expires in 30 minutes');
    for (const kind of ['customer_received', 'customer_arrived', 'owner_request'] as const) {
      expect((await renderVisitEmail(kind, links, true)).html).not.toContain(claimPath);
    }
    expect(testVisitEmailLinks(origin, undefined, '//outside.invalid/visit/claim#broken').claim).toBeUndefined();
  });

  it('uses separate signed-in destinations without the claim or status capabilities', async () => {
    const owner = await renderVisitEmail('owner_request', links, true);
    const customer = await renderVisitEmail('customer_time_suggested', links, true);
    for (const field of ['html', 'text'] as const) {
      expect(owner[field]).toContain(origin + '/admin/operations#visit-' + reference);
      expect(customer[field]).toContain(origin + '/my-visits#visit-' + reference);
      expect(customer[field]).not.toContain('/admin/');
      expect(owner[field]).not.toContain(path);
      expect(customer[field]).not.toContain(claimPath);
    }
    expect(customer.text).toContain('not booked yet');
    const invalid = testVisitEmailLinks(origin, path, claimPath, reference + '?next=/admin');
    expect(invalid.review).toBeUndefined();
    expect(invalid.suggestion).toBeUndefined();
  });

  it('does not build tracking links to a foreign host or untrusted path', () => {
    expect(testVisitEmailLinks('https://outside.invalid', path)).toEqual({});
    expect(testVisitEmailLinks(origin, '//outside.invalid/visit').tracking).toBeUndefined();
    expect(testVisitEmailLinks(origin, '/visit#bad').tracking).toBeUndefined();
  });
});
