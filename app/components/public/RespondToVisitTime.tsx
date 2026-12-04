'use client';

import { useState } from 'react';
import { formatVisitStart } from '@/lib/visit-scheduling';

type Reply = 'works' | 'different';

export default function RespondToVisitTime({ reference, id, start, initialReply }: {
  reference: string; id: string; start: string; initialReply?: Reply;
}) {
  const [reply, setReply] = useState(initialReply);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function respond(next: Reply) {
    if (busy || reply) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/visit-requests/change', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reference, suggestionId: id, reply: next }),
      });
      if (response.ok) setReply(next);
      else setMessage('Could not save your reply. Refresh to check for a new suggested time.');
    } catch { setMessage('Could not save your reply. Try again shortly.'); }
    finally { setBusy(false); }
  }
  return <section className="my-4">
    <h3>Suggested time (test)</h3>
    <p>{formatVisitStart(start)}. This time isn’t booked yet.</p>
    {reply ? <p role="status">{reply === 'works' ? 'You said this time works. Wait for confirmation.' : 'You asked for a different time.'}</p>
      : <div className="pf-actions">
        <button type="button" className="pf-button pf-button--green" disabled={busy} onClick={() => { void respond('works'); }}>This time works</button>
        <button type="button" className="pf-button" disabled={busy} onClick={() => { void respond('different'); }}>I need a different time</button>
      </div>}
    {message && <p role="alert">{message}</p>}
  </section>;
}
