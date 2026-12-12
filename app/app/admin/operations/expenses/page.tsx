import { createHash } from 'node:crypto';
import { z } from 'zod';
import { getSupabaseAdmin } from '@/lib/supabase';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import OwnerExpensePreview from '@/components/dashboard/OwnerExpensePreview';
import { requireOperator } from '@/lib/operator-access';
import { ownerExpensePreviewOwner } from '@/lib/owner-expense-preview';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Private expense preview', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function OwnerExpensePreviewPage({ searchParams }: { searchParams: Promise<{ job?: string | string[] }> }) {
  const ownerId = ownerExpensePreviewOwner();
  if (!ownerId || (await requireOperator()).id !== ownerId) notFound();
  const query = await searchParams;
  let linkedJob: string | undefined;
  if (query.job !== undefined) {
    const ref = z.uuid().safeParse(query.job);
    if (!ref.success || Object.keys(query).length !== 1) notFound();
    // Owner only, and read just the visit ID. Never fetch customer or billing data.
    const scoped = await withTimeout(Promise.resolve(getSupabaseAdmin().from('projects')
      .select('id').eq('id', ref.data).eq('service', 'visit-request').eq('status', 'submitted')
      .eq('intake_context->>requestMode', operationalVisitMode).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Verify owner expense preview job reference').catch(() => null);
    if (!scoped || scoped.error || scoped.data?.id !== ref.data) notFound();
    linkedJob = ref.data;
  }
  const previewScope = createHash('sha256').update(JSON.stringify([ownerId, linkedJob ?? null])).digest('hex');
  return <section className="pf-wrap pf-feature-section space-y-5">
    <Link className="pf-text-link" href="/admin/operations">Back to Operations</Link>
    <OwnerExpensePreview key={linkedJob ?? 'unlinked'} linkedJob={linkedJob} previewScope={previewScope} />
  </section>;
}
