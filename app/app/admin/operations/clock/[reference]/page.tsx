import Link from 'next/link';
import OperationalLifecycleEmailPanel from '@/components/dashboard/OperationalLifecycleEmailPanel';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import OperationalOwnerVisitClock from '@/components/dashboard/OperationalOwnerVisitClock';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { requireOperator } from '@/lib/operator-access';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { operationalClockFields, operationalClockRow, operationalOwnerClockSettings, projectOperationalOwnerClock } from '@/lib/operational-visit-clock';
import { getSupabaseAdmin } from '@/lib/supabase';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Private visit timer', robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

async function readClock(reference: string, ownerId: string) {
  try {
    const visit = await withTimeout(Promise.resolve(getSupabaseAdmin().from('projects').select(operationalClockFields)
      .eq('id', reference).eq('service', 'visit-request').eq('intake_context->>requestMode', operationalVisitMode)
      .maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read private ordinary visit timer');
    if (visit.error) return null;
    const saved = operationalClockRow.safeParse(visit.data);
    if (!saved.success || saved.data.id !== reference) return null;
    return projectOperationalOwnerClock(saved.data, ownerId, Date.now());
  } catch { return null; }
}

export default async function OwnerClockPage({ params }: { params: Promise<{ reference: string }> }) {
  const settings = operationalOwnerClockSettings();
  if (!settings) notFound();
  const operator = await requireOperator();
  if (operator.id !== settings.ownerId) notFound();
  const reference = z.uuid().safeParse((await params).reference);
  if (!reference.success) notFound();
  const clock = await readClock(reference.data, operator.id);
  return <main id="main-content" className="pf-wrap pf-feature-section">
    <Link className="pf-text-link" href="/admin/operations/schedule">Back to visit schedule</Link>
    <h1>Visit timer</h1>
    <p>These controls record time only. They don’t charge a card or send a message.</p>
    {clock ? <OperationalOwnerVisitClock key={clock.revision} reference={reference.data} sample={clock} />
      : <p role="status">No timer actions are available. The visit may be closed or its saved agreement is not ready.</p>}
    <OperationalLifecycleEmailPanel reference={reference.data} owner={operator.id} event="checkout" />
  </main>;
}
