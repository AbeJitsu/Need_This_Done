import 'server-only';

import { visitReference } from '@/lib/visit-link';
import { renderVisitEmail, testVisitEmailLinks } from '@/lib/visit-email-content';
import { visitTestCanSimulateEmail } from '@/lib/visit-notifications';
import { protectedVisitNoticeAtRevision, protectedVisitNoticeRevisions } from '@/lib/protected-visit-notice-intents';
import { sendDurableTransactionalEmail } from '@/lib/transactional-email-service';

const fakeInbox = 'protected-visit@example.invalid';

type SavedNoticeInput = { reference: string; revision: number; savedContext: unknown };

// Prepare only a validated, already-saved event. This does not read a
// recipient, mint a link, create a ledger operation, or call a provider.
export function prepareProtectedVisitNotice(input: SavedNoticeInput, siteUrl: string | undefined) {
  if (!visitReference.test(input.reference)) return { outcome: 'failed' } as const;
  const revisions = protectedVisitNoticeRevisions(input.savedContext);
  if (!revisions?.includes(input.revision)) return { outcome: 'failed' } as const;
  const notice = protectedVisitNoticeAtRevision(input.savedContext, input.revision);
  if (!notice) return { outcome: 'failed' } as const;
  if (!siteUrl) return { outcome: 'disabled' } as const;
  const links = testVisitEmailLinks(siteUrl, undefined, undefined, input.reference);
  if (!links.portal) return { outcome: 'disabled' } as const;
  if (!links.suggestion) return { outcome: 'failed' } as const;
  return {
    outcome: 'prepared',
    template: notice.template,
    links: { portal: links.suggestion, suggestion: links.suggestion, help: links.help },
    operationKey: 'visit-v2-offline:' + input.reference + ':' + notice.revision + ':' + notice.event,
  } as const;
}

// Internal rehearsal delivery only. Use a fake inbox and the existing
// ledger; the sign-in-scoped appointment anchor is not a guest token.
export async function simulateProtectedVisitNotice(input: SavedNoticeInput): Promise<'simulated' | 'disabled' | 'failed'> {
  const to = fakeInbox;
  if (!visitTestCanSimulateEmail(to)) return 'disabled';
  try {
    const prepared = prepareProtectedVisitNotice(input, process.env.NEXT_PUBLIC_SITE_URL);
    if (prepared.outcome !== 'prepared') return prepared.outcome;
    const body = await renderVisitEmail(prepared.template, prepared.links, true);
    return await sendDurableTransactionalEmail({
      ...body, to, projectId: input.reference, operationKey: prepared.operationKey, domainReference: prepared.operationKey,
    }) ? 'simulated' : 'failed';
  } catch {
    return 'failed';
  }
}

// Run only on a saved disposable snapshot. Reuse the one-notice ledger key
// on retry. Stop on the first uncertain result instead of skipping ahead.
export async function simulateSavedProtectedVisitNotices(input: {
  reference: string;
  savedContext: unknown;
}) {
  if (!visitTestCanSimulateEmail(fakeInbox)) return { outcome: 'disabled', processed: 0 } as const;
  const revisions = protectedVisitNoticeRevisions(input.savedContext);
  if (!revisions || !visitReference.test(input.reference)) return { outcome: 'failed', processed: 0 } as const;
  let processed = 0;
  for (const revision of revisions) {
    const outcome = await simulateProtectedVisitNotice({ ...input, revision });
    if (outcome !== 'simulated') return { outcome, processed, stoppedAtRevision: revision } as const;
    processed += 1;
  }
  return { outcome: 'simulated', processed } as const;
}
