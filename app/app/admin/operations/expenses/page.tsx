import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import OwnerExpensePreview from '@/components/dashboard/OwnerExpensePreview';
import { requireOperator } from '@/lib/operator-access';
import { ownerExpensePreviewOwner } from '@/lib/owner-expense-preview';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Private expense preview', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function OwnerExpensePreviewPage() {
  const ownerId = ownerExpensePreviewOwner();
  if (!ownerId || (await requireOperator()).id !== ownerId) notFound();
  return <section className="pf-wrap pf-feature-section space-y-5">
    <Link className="pf-text-link" href="/admin/operations">Back to Operations</Link>
    <OwnerExpensePreview />
  </section>;
}
