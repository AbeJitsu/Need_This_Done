'use client';

import { useId, useRef, useState } from 'react';
import { z } from 'zod';
import { estimateMeteredVisit, formatVisitPrice, visitEstimateSettings, visitMeteredRates } from '@/lib/visit-pricing';
import { minutesBetweenVisits, MAX_DRIVE_MINUTES, VISIT_BREAK_MINUTES } from '@/lib/visit-scheduling';

export default function ManualVisitProposal({ customerName, requestedMinutes, replyEmail }: { customerName: string; requestedMinutes?: number; replyEmail?: string }) {
  const heading = useId();
  const draftBox = useRef<HTMLTextAreaElement>(null);
  const [copyResult, setCopyResult] = useState<{ draft: string; status: 'copied' | 'select' }>();
  const [task, setTask] = useState('');
  const [time, setTime] = useState('');
  const [drive, setDrive] = useState('');
  const [work, setWork] = useState(String(requestedMinutes ?? visitEstimateSettings.defaultWorkMinutes));
  const driveMinutes = drive === '' ? NaN : Number(drive);
  const workMinutes = work === '' ? NaN : Number(work);
  const gap = minutesBetweenVisits(driveMinutes);
  const validWork = Number.isInteger(workMinutes) && workMinutes >= 1 && workMinutes <= visitEstimateSettings.maxWorkMinutes;
  const driveError = drive !== '' && gap === null;
  const workError = work !== '' && !validWork;
  const estimate = gap !== null && validWork
    ? estimateMeteredVisit(visitMeteredRates, { travel: driveMinutes, work: workMinutes }) : null;
  const firstName = customerName.trim().split(/\s+/)[0];
  const draft = estimate && task.trim() && time.trim()
    ? [
      `Hi ${firstName || 'there'}, I can help with ${task.trim()}. Would ${time.trim()} work?`,
      `Estimated total: ${formatVisitPrice(estimate.totalCents)} (${formatVisitPrice(estimate.travelCents)} for ${driveMinutes} min driving + ${formatVisitPrice(estimate.workCents)} for ${workMinutes} min on site).`,
      `Proposed travel cap: ${formatVisitPrice(estimate.travelCents)}. If the drive is shorter, you pay less for travel. My break isn’t billed.`,
      'Nothing is booked or charged yet. If this works for you, reply and I’ll confirm the visit. Thanks, Abe',
    ].join('\n\n')
    : '';

  const recipient = z.email().safeParse(replyEmail);
  const [localPart, domain] = recipient.success ? recipient.data.split('@') : [];
  // Open a prefilled draft only on the owner's click. Never send from the app.
  const emailDraft = draft && localPart && domain
    ? 'mailto:' + encodeURIComponent(localPart) + '@' + domain
      + '?subject=' + encodeURIComponent('Proposed CALMER visit') + '&body=' + encodeURIComponent(draft)
    : null;

  async function copyDraft() {
    if (!draft) return;
    try {
      await navigator.clipboard.writeText(draft);
      setCopyResult({ draft, status: 'copied' });
    } catch {
      // Some mobile browsers block clipboard access. Let the owner copy manually.
      draftBox.current?.focus();
      draftBox.current?.select();
      setCopyResult({ draft, status: 'select' });
    }
  }

  return (
    <details className="my-4 rounded-lg border border-gray-300 p-4">
      <summary id={heading} className="cursor-pointer font-semibold">Draft a manual reply</summary>
      <section aria-labelledby={heading} className="mt-3 space-y-3">
        <p>Check your calendar before proposing a time. This draft doesn’t check availability, send an email, or book a visit.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">Work to propose<input type="text" maxLength={180} value={task} onChange={e => setTask(e.target.value)} placeholder="Organizing a closet" /></label>
          <label className="grid gap-1">Proposed day and time (Eastern)<input type="text" maxLength={100} value={time} onChange={e => setTime(e.target.value)} placeholder="Tuesday at 10 a.m." /></label>
          <div className="grid gap-1">
            <label htmlFor={heading + '-drive'}>Estimated drive (minutes)</label>
            <input id={heading + '-drive'} type="number" min={0} max={MAX_DRIVE_MINUTES} step={1} value={drive} onChange={e => setDrive(e.target.value)} aria-invalid={driveError} aria-describedby={driveError ? heading + '-drive-error' : undefined} />
            {driveError && <span id={heading + '-drive-error'}>Enter a whole number from 0 to {MAX_DRIVE_MINUTES}.</span>}
          </div>
          <div className="grid gap-1">
            <label htmlFor={heading + '-work'}>Estimated work (minutes)</label>
            <input id={heading + '-work'} type="number" min={1} max={visitEstimateSettings.maxWorkMinutes} step={1} value={work} onChange={e => setWork(e.target.value)} aria-invalid={workError} aria-describedby={workError ? heading + '-work-error' : undefined} />
            {workError && <span id={heading + '-work-error'}>Enter a whole number from 1 to {visitEstimateSettings.maxWorkMinutes}.</span>}
          </div>
        </div>
        <div aria-live="polite">
          {gap !== null && <p>Leave {gap} minutes after the previous visit: {driveMinutes} minutes driving + a free {VISIT_BREAK_MINUTES}-minute break.</p>}
          {estimate && <p>Estimated total: {formatVisitPrice(estimate.totalCents)} ({formatVisitPrice(estimate.travelCents)} travel + {formatVisitPrice(estimate.workCents)} work). Proposed travel cap: {formatVisitPrice(estimate.travelCents)}.</p>}
        </div>
        {draft && <div className="space-y-2">
          <label className="grid gap-1">Reply draft<textarea ref={draftBox} readOnly rows={6} value={draft} /></label>
          <div className="flex flex-wrap gap-2">
            {emailDraft && <a className="pf-button" href={emailDraft}>Open email draft</a>}
            <button type="button" className="pf-button" onClick={() => { void copyDraft(); }}>Copy reply draft</button>
          </div>
          <p role="status">{copyResult?.draft === draft && (copyResult.status === 'copied'
            ? 'Copied. Review it in your email app before sending.'
            : 'Copy isn’t available in this browser. Select and copy the draft manually.')}</p>
        </div>}
      </section>
    </details>
  );
}
