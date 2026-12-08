import 'server-only';

import { visitReference } from '@/lib/visit-link';
import { renderVisitEmail, testVisitEmailLinks } from '@/lib/visit-email-content';
import { visitTestCanSimulateEmail } from '@/lib/visit-notifications';
import { protectedVisitNoticeAtRevision } from '@/lib/protected-visit-notice-intents';
import { sendDurableTransactionalEmail } from '@/lib/transactional-email-service';

// Internal rehearsal handoff; not a route or a guest link issuer. The caller
// must pass the already-saved context, never an uncommitted transition.
export async function simulateProtectedVisitNotice(input: {
  reference: string;
  revision: number;
  savedContext: unknown;
}): Promise<'simulated' | 'disabled' | 'failed'> {
  const to = 'protected-visit@example.invalid';
  if (!visitTestCanSimulateEmail(to)) return 'disabled';
  if (!visitReference.test(input.reference)) return 'failed';
  const notice = protectedVisitNoticeAtRevision(input.savedContext, input.revision);
  if (!notice) return 'failed';

  try {
    const origin = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? '');
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)
      || !['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password) return 'disabled';
    const links = testVisitEmailLinks(origin.origin, undefined, undefined, input.reference);
    if (!links.suggestion) return 'failed';
    // Reuse the sign-in-scoped appointment anchor, not a guest access token.
    const body = await renderVisitEmail(notice.template, { portal: links.suggestion, suggestion: links.suggestion }, true);
    const key = 'visit-v2-offline:' + input.reference + ':' + notice.revision + ':' + notice.event;
    return await sendDurableTransactionalEmail({
      ...body, to, projectId: input.reference, operationKey: key, domainReference: key,
    }) ? 'simulated' : 'failed';
  } catch {
    return 'failed';
  }
}
