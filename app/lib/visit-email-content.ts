import { render } from '@react-email/components';
import { createElement } from 'react';
import { isVisitClaimPath, matchesVisitStatusPath, visitPanelId, visitReference } from '@/lib/visit-link';
import { visitReceiptPath } from '@/lib/visit-receipt-link';
import VisitUpdateEmail, { type VisitUpdateEmailProps } from '@/emails/VisitUpdateEmail';

// Use one clear action per update. A receipt has its own durable event and
// links to the private portal; a generic completion is not payment evidence.
const messages = {
  customer_received: {
    title: 'We received your request',
    body: 'We’ll review what you need and get back to you. Your visit is not booked yet.',
    action: { label: 'Check request status', target: 'tracking' },
    note: 'The link is private and expires. You don’t need to sign in to check the status.',
  },
  customer_received_account: {
    title: 'We received your request',
    body: 'We’ll review what you need and get back to you. Your visit is not booked yet.',
    action: { label: 'Check my request', target: 'portal' },
  },
  customer_replacement_ready: {
    title: 'A new time is available for your visit',
    body: 'Sign in to review the new time and estimate. Your original time stays booked unless you accept the replacement.',
    action: { label: 'Review the new time', target: 'portal' },
  },
  customer_arrival_account: {
    title: 'We’ve arrived',
    body: 'Sign in to see the visit status and time recorded since departure.',
    action: { label: 'See my appointment', target: 'portal' },
  },
  customer_no_answer: {
    title: 'We couldn’t reach you',
    body: 'The visit has ended. Sign in to see your appointment status.',
    action: { label: 'See my appointment', target: 'portal' },
  },
  customer_account_invite: {
    title: 'Link your visit to your account',
    body: 'If you’d like to see the details of this visit, sign in with the email you used to request it. You can still check the status without an account using your separate status email.',
    action: { label: 'Link my visit', target: 'claim' },
    note: 'This private link can be used once and expires in 30 minutes.',
  },
  customer_confirmed: {
    title: 'Your visit is confirmed',
    body: 'We’ve agreed on a time to help. Sign in to check your appointment details.',
    action: { label: 'See my appointment', target: 'portal' },
  },
  customer_quote_ready: {
    title: 'Your visit quote is ready',
    body: 'Review the proposed time and price. The visit isn’t confirmed until you agree.',
    action: { label: 'Review my quote', target: 'suggestion' },
  },
  customer_time_suggested: {
    title: 'We suggested a different visit time',
    body: 'Sign in to see the suggested time and tell us if it works. Your visit is not booked yet.',
    action: { label: 'Review suggested time', target: 'suggestion' },
    note: 'Use the account linked to this visit. If you need to sign in first, reopen this link afterward.',
  },
  customer_rescheduled: {
    title: 'Your visit time changed',
    body: 'We saved the new time. Sign in to check when to expect us.',
    action: { label: 'See the new time', target: 'portal' },
  },
  customer_canceled: {
    title: 'Your visit was canceled',
    body: 'The appointment is no longer booked. If you still need help, you can make a new request when booking is open.',
    action: { label: 'See my appointments', target: 'portal' },
  },
  customer_on_the_way: {
    title: 'We’re on the way',
    body: 'Travel time starts when we leave. Sign in to see your appointment status.',
    action: { label: 'See my appointment', target: 'portal' },
  },
  customer_metered_arrived: {
    title: 'We’ve arrived',
    body: 'Open your private link to see the time recorded since departure.',
    action: { label: 'See time so far', target: 'tracking' },
    note: 'No sign-in needed. Keep this link private.',
  },
  customer_arrived: {
    title: 'Your visit has started',
    body: 'Open your private link to see the visit time recorded so far.',
    action: { label: 'See time so far', target: 'tracking' },
    note: 'No sign-in needed. Keep this link private.',
  },
  customer_completed: {
    title: 'Your visit is complete',
    body: 'Your visit has ended. Sign in to review the appointment.',
    action: { label: 'See my appointment', target: 'portal' },
  },
  customer_feedback_ready: {
    title: 'How did the visit go?',
    body: 'Your visit has ended. Sign in to see the summary and leave an optional rating or tip.',
    action: { label: 'See summary and feedback', target: 'receipt' },
    note: 'Tips are never required and are always appreciated.',
  },
  customer_declined: {
    title: 'We couldn’t confirm your request',
    body: 'There is no appointment booked for this request. If your plans change, you can make a new request when booking is open.',
    action: { label: 'Visit status help', target: 'help' },
  },
  customer_receipt: {
    title: 'Your receipt is ready',
    body: 'Sign in to see your receipt and share optional feedback about your visit.',
    action: { label: 'View my receipt', target: 'portal' },
  },
  owner_request: {
    title: 'A visit request needs review',
    body: 'Open Operations to review the request. This is not a confirmed appointment.',
    action: { label: 'Review request', target: 'review' },
    note: 'Sign in as the owner. If prompted to sign in, reopen this link afterward.',
  },
  owner_card_ready: {
    title: 'A visit is marked ready for payment',
    body: 'Open Operations to review the appointment. Card setup does not charge the customer.',
    action: { label: 'Open Operations', target: 'owner' },
  },
} as const;

export type VisitEmailKind = keyof typeof messages;
export type VisitEmailLinks = Partial<Record<'tracking' | 'portal' | 'help' | 'owner' | 'claim' | 'review' | 'suggestion' | 'receipt', string>>;

export function testVisitEmailLinks(siteUrl?: string, trackingPath?: string, claimPath?: string, reference?: string): VisitEmailLinks {
  try {
    const url = new URL(siteUrl || 'http://localhost:3000');
    // Test emails must never direct a customer to the hosted site.
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return {};
    return buildVisitEmailLinks(url.origin, trackingPath, claimPath, reference);
  } catch {
    return {};
  }
}

// Shared destination builder; callers must establish the origin and verify
// capability ownership before supplying a token-bearing path.
function buildVisitEmailLinks(origin: string, trackingPath?: string, claimPath?: string, reference?: string): VisitEmailLinks {
  const anchor = reference && visitReference.test(reference) ? '#' + visitPanelId(reference) : null;
  const receipt = visitReceiptPath(reference);
  return {
      ...(receipt ? { receipt: new URL(receipt, origin).href } : {}),
      ...(anchor ? {
        review: new URL('/admin/operations' + anchor, origin).href,
        suggestion: new URL('/my-visits' + anchor, origin).href,
      } : {}),
      portal: new URL('/my-visits', origin).href,
      help: new URL('/visit', origin).href,
      owner: new URL('/admin/operations', origin).href,
      ...(isVisitClaimPath(claimPath) ? { claim: new URL(claimPath, origin).href } : {}),
      ...(trackingPath && /^\/visit#[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/.test(trackingPath) ? { tracking: new URL(trackingPath, origin).href } : {}),
    };
}

// Pure preparation for a configured HTTPS deployment. This does not issue
// links or send email. The caller must provide a verified capability path.
export function configuredVisitEmailLinks(siteUrl: string | undefined, reference: string, verifiedTrackingPath?: string): VisitEmailLinks {
  if (!siteUrl || !visitReference.test(reference)) return {};
  try {
    const url = new URL(siteUrl);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return {};
    if (verifiedTrackingPath && !matchesVisitStatusPath(verifiedTrackingPath, reference)) return {};
    return buildVisitEmailLinks(url.origin, verifiedTrackingPath, undefined, reference);
  } catch { return {}; }
}

export function describeVisitEmail(kind: VisitEmailKind, links: VisitEmailLinks, test: boolean) {
  const message = messages[kind];
  const url = message.action.target === 'receipt' ? links.receipt ?? links.portal : links[message.action.target];
  const props: VisitUpdateEmailProps = {
    title: message.title, preview: message.body, body: message.body,
    action: url ? { label: message.action.label, url } : undefined,
    note: url && 'note' in message ? message.note : undefined,
    test,
  };
  return props;
}

export async function renderVisitEmail(kind: VisitEmailKind, links: VisitEmailLinks, test: boolean) {
  const props = describeVisitEmail(kind, links, test);
  const node = createElement(VisitUpdateEmail, props);
  const [html, text] = await Promise.all([render(node), render(node, { plainText: true })]);
  return { subject: (test ? '[Test] ' : '') + props.title, html, text };
}
