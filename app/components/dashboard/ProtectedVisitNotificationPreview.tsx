'use client';

import { useState } from 'react';
import { z } from 'zod';
import { protectedVisitNoticeSummaries } from '@/lib/protected-visit-notice-intents';

type NoticeSummary = NonNullable<z.infer<typeof protectedVisitNoticeSummaries>>;
const noticeLabels: Record<NoticeSummary[number]['event'], string> = {
  received: 'Request received', quote_ready: 'Quote ready', replacement_offered: 'New time offered',
  canceled: 'Canceled', declined: 'Declined', booked: 'Booked', rescheduled: 'Rescheduled',
  depart: 'On my way', arrive: 'Arrived', checkout: 'Visit completed', no_answer: 'No answer',
};

const notification = z.object({
  subject: z.string(), body: z.string(), note: z.string().nullable(), layout: z.string().max(60_000).nullable(),
  action: z.object({ label: z.string(), path: z.enum(['/my-visits', '/visit']) }).strict().nullable(),
}).strict();
const payload = z.object({ preview: notification.nullable(), revision: z.number().int().nonnegative(), noticeCount: z.number().int().nonnegative().nullable(), noticeEvents: protectedVisitNoticeSummaries, testMode: z.literal(true) }).strict();

export default function ProtectedVisitNotificationPreview({ revision }: { revision: number }) {
  const [result, setResult] = useState<z.infer<typeof notification> | null>();
  const [noticeEvents, setNoticeEvents] = useState<NoticeSummary | null>();
  const noticeCount = noticeEvents?.length ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function readPreview() {
    if (busy) return;
    setBusy(true);
    setError('');
    setResult(undefined);
    setNoticeEvents(undefined);
    try {
      const response = await fetch('/api/visit-requests/existing-rehearsal/notification-preview', { cache: 'no-store' });
      const parsed = response.ok && payload.safeParse(await response.json());
      if (!parsed || !parsed.success) throw new Error('Preview unavailable');
      if (parsed.data.revision !== revision) {
        setError('The visit changed. Check the current visit before previewing another update.');
        return;
      }
      setResult(parsed.data.preview);
      setNoticeEvents(parsed.data.noticeEvents);
    } catch {
      setError('Could not load a verified notification preview.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="my-4" aria-label="Customer email preview">
    <button type="button" className="pf-button" disabled={busy} onClick={() => { void readPreview(); }}>
      {busy ? 'Loading email preview…' : 'Preview customer email (no send)'}
    </button>
    {error && <p role="alert">{error}</p>}
    {noticeEvents !== undefined && <p>{noticeCount === null ? 'Could not verify saved email events.'
      : `${noticeCount} saved test email ${noticeCount === 1 ? 'event' : 'events'}.`} Sending is off.</p>}
    {noticeEvents && noticeEvents.length > 0 && <details>
      <summary>See saved email events</summary>
      <ol className="list-decimal pl-6">
        {noticeEvents.map(({ revision, event }) => <li key={revision}>{noticeLabels[event]} · Not sent</li>)}
      </ol>
    </details>}
    {result === null && <p role="status">There’s no customer email for this saved step.</p>}
    {result && <div className="calmer-request-panel">
      <h2 className="break-words">{result.subject}</h2>
      <p>{result.body}</p>
      {result.action && <><a className="pf-text-link" href={result.action.path}>{result.action.label}</a>
        <p>{result.action.path === '/visit' ? 'The link opens visit status help. It does not grant access to a visit.'
          : 'The link opens My Appointments in the fictional customer’s signed-in session.'}</p></>}
      {result.note && <p>{result.note}</p>}
      {result.layout && <details>
        <summary>See email layout</summary>
        <iframe title="Customer email layout (test only)" sandbox="" referrerPolicy="no-referrer"
          loading="lazy" srcDoc={result.layout} className="h-96 w-full rounded border" />
        {result.action && <p>The layout’s button is a preview; use the link above.</p>}
      </details>}
      <p>No email was sent.</p>
    </div>}
  </section>;
}
