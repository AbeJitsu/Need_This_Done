import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { matchesExistingVisitRehearsalOrigin } from '@/lib/existing-visit-rehearsal-guard.mjs';
import { existingVisitRehearsalConfigIssues } from '@/lib/existing-visit-rehearsal-profile.mjs';
import { readProtectedVisitReceipt } from '@/lib/existing-visit-rehearsal-receipt';
import { protectedVisitNoticeSummaries, protectedVisitNoticeTemplates as templates } from '@/lib/protected-visit-notice-intents';
import { protectedVisitHistory } from '@/lib/protected-visit-history';
import { describeVisitEmail, renderVisitEmail, type VisitEmailKind } from '@/lib/visit-email-content';

export const dynamic = 'force-dynamic';
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Notification preview unavailable.' }, 404);
// This preview never needs scripts, external assets, forms, or real links.
const sandboxPolicy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`;
const stateInput = z.object({
  state: z.enum(['received', 'under_review', 'declined', 'accepted', 'canceled']),
  revision: z.number().int().nonnegative(),
  noticeEvents: protectedVisitNoticeSummaries,
  quote: z.object({ id: z.uuid() }).optional(),
  replacementQuote: z.object({ id: z.uuid() }).optional(),
  history: protectedVisitHistory.optional(),
  meter: z.object({
    status: z.enum(['on_my_way', 'arrived', 'with_customer', 'paused', 'visit_ended', 'no_answer']).nullable(),
    checkout: z.object({ outcome: z.literal('no_answer').optional() }).optional(),
  }).optional(),
});

// Choose by current visit state; some revisions intentionally stage no notice.
function notificationFor(snapshot: z.infer<typeof stateInput>): VisitEmailKind | null {
  if (snapshot.state === 'declined') return templates.declined;
  if (snapshot.state === 'canceled') return templates.canceled;
  if (snapshot.state === 'received') return templates.received;
  if (snapshot.state === 'under_review') return snapshot.quote ? templates.quote_ready : null;
  if (snapshot.replacementQuote) return templates.replacement_offered;
  const status = snapshot.meter?.status;
  if (status === 'no_answer' || snapshot.meter?.checkout?.outcome === 'no_answer') return templates.no_answer;
  if (status === 'visit_ended') return snapshot.meter?.checkout ? templates.checkout : 'customer_completed';
  if (status === 'arrived' || status === 'with_customer') return templates.arrive;
  if (status === 'on_my_way') return templates.depart;
  if (status === 'paused') return null;
  const booking = snapshot.history?.slice().reverse().find(event => event.kind === 'reschedule_test' || event.kind === 'accept_test');
  return booking?.kind === 'reschedule_test' ? templates.rescheduled : templates.booked;
}

// Reads the saved fictional state and shares only the matching template text.
// No address lookup, provider call, token minting, or durable email operation.
export async function GET(request: Request) {
  const env = process.env;
  if (env.CALMER_EXISTING_REHEARSAL_READ_ENABLED !== 'true'
    || existingVisitRehearsalConfigIssues(env).length || new URL(request.url).search
    || !matchesExistingVisitRehearsalOrigin(env, request, 'GET')) return unavailable();
  try {
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== env.CALMER_EXISTING_REHEARSAL_OWNER_ID) return unavailable();
    const receipt = await readProtectedVisitReceipt(request, { verifiedOwnerId: auth.user.id });
    if (receipt.status !== 200) return receipt.status === 404 ? unavailable()
      : respond({ error: 'Could not verify the saved visit.' }, 503);
    const snapshot = stateInput.safeParse(receipt.body);
    if (!snapshot.success) return respond({ error: 'Could not verify the saved visit.' }, 503);
    const kind = notificationFor(snapshot.data);
    const { revision, noticeEvents } = snapshot.data;
    const noticeCount = noticeEvents?.length ?? null;
    if (!kind) return respond({ preview: null, revision, noticeCount, noticeEvents, testMode: true });
    const link = new URL('/my-visits', request.url).href;
    const help = new URL('/visit', request.url).href;
    const template = describeVisitEmail(kind, { portal: link, suggestion: link, help }, true);
    // Only the separate text preview has a functioning authenticated link.
    // Use the same React Email layout, but give any button a local fragment.
    const rendered = await renderVisitEmail(kind, { portal: '#', suggestion: '#', help: '#' }, true);
    const layout = /<head>/i.test(rendered.html) ? rendered.html.replace(/<head>/i, '$&' + sandboxPolicy) : null;
    return respond({ preview: { subject: rendered.subject, body: template.body, layout,
      action: template.action ? { label: template.action.label, path: template.action.url === help ? '/visit' : '/my-visits' } : null, note: template.note ?? null },
      revision, noticeCount, noticeEvents, testMode: true });
  } catch {
    return respond({ error: 'Could not verify the saved visit.' }, 503);
  }
}
