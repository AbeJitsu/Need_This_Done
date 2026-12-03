import 'server-only';
import { visitRequestTestEnabled } from '@/lib/visit-request-test-mode';

export type VisitTestNotice = 'request_received' | 'accepted' | 'card_ready' | 'arrived' | 'completed' | 'declined';

// Reuse the durable transactional provider ledger. The only executable
// transport in this slice is the existing deterministic fake adapter.
export async function sendVisitTestNotifications(input: { reference: string; email: string; event: VisitTestNotice; trackingPath?: string }): Promise<'simulated' | 'disabled' | 'failed'> {
  if (!visitRequestTestEnabled() || process.env.TRANSACTIONAL_RESEND_PROVIDER !== 'fake' || process.env.OFFLINE_ASSEMBLY_PROOF !== 'true' || !input.email.endsWith('.invalid')) return 'disabled';
  const owner = 'owner@example.invalid';
  const messages: { audience: string; to: string; subject: string; text: string }[] = [];
  const configured = process.env.NEXT_PUBLIC_SITE_URL;
  let trackingUrl: string | null = null;
  if (input.trackingPath && /^\/visit#[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/.test(input.trackingPath)) {
    try {
      const url = new URL(configured || 'http://localhost:3000');
      if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && !url.username && !url.password && ['http:', 'https:'].includes(url.protocol)) {
        trackingUrl = new URL(input.trackingPath, url.origin).href;
      }
    } catch { /* invalid local origin; do not construct a link */ }
  }
  switch (input.event) {
    case 'request_received':
      messages.push({ audience: 'owner', to: owner, subject: 'Test visit request received', text: 'A fictional visit request is ready for review.' });
      messages.push({ audience: 'customer', to: input.email, subject: 'Test visit request received', text: 'Your fictional request has been received, not confirmed.' + (trackingUrl ? ' Private local test status: ' + trackingUrl : '') });
      break;
    case 'accepted':
      messages.push({ audience: 'customer', to: input.email, subject: 'Test visit accepted', text: 'Your fictional appointment was accepted in the simulation. No real schedule or card setup link has been created.' });
      break;
    case 'card_ready':
      messages.push({ audience: 'owner', to: owner, subject: 'Test card readiness', text: 'Simulated card readiness recorded. No card was saved or charged.' });
      break;
    case 'arrived':
      if (!trackingUrl) return 'failed';
      messages.push({ audience: 'customer', to: input.email, subject: 'Your test visit has started', text: 'The fictional visit timer is running. No money was charged. See elapsed time: ' + trackingUrl });
      break;
    case 'completed':
      messages.push({ audience: 'customer', to: input.email, subject: 'Test visit completed', text: 'The fictional visit is complete. No actual payment was collected.' });
      break;
    case 'declined':
      messages.push({ audience: 'customer', to: input.email, subject: 'Test visit declined', text: 'The fictional request was declined.' });
      break;
  }
  try {
    const { sendDurableTransactionalEmail } = await import('@/lib/transactional-email-service');
    const outcomes = await Promise.allSettled(messages.map(message => {
      const key = 'visit-test:' + input.reference + ':' + input.event + ':' + message.audience;
      return sendDurableTransactionalEmail({ to: message.to, subject: message.subject, text: message.text, projectId: input.reference, operationKey: key, domainReference: key });
    }));
    return outcomes.every(outcome => outcome.status === 'fulfilled' && Boolean(outcome.value)) ? 'simulated' : 'failed';
  } catch { return 'failed'; }
}
