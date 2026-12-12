import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { generalInquirySettings } from '@/lib/general-inquiries';
import { requireOperator } from '@/lib/operator-access';
import { getSupabaseAdmin } from '@/lib/supabase';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Private general inquiries', robots: { index: false, follow: false }, referrer: 'no-referrer' };

async function latestInquiries() {
  try {
    const rows = await withTimeout(Promise.resolve(getSupabaseAdmin().from('general_inquiries')
      .select('id,name,email,question,created_at').order('created_at', { ascending: false })
      .order('id', { ascending: false }).limit(30)), TIMEOUT_LIMITS.DATABASE, 'Read latest inquiries');
    return rows.error ? null : rows.data;
  } catch { return null; }
}

export default async function GeneralInquiriesPage() {
  const settings = generalInquirySettings();
  if (!settings) notFound();
  const operator = await requireOperator();
  if (operator.id !== settings.ownerId) notFound();
  const inquiries = await latestInquiries();
  return <main id="main-content" className="pf-wrap pf-feature-section">
    <h1>General inquiries</h1>
    <p>Latest 30 questions received through Contact. These are not visit requests or reservations.</p>
    <Link href="/admin/operations">Back to Operations</Link>
    {!inquiries ? <p>Couldn’t load inquiries. Try refreshing this page.</p>
      : inquiries.length === 0 ? <p>No inquiries yet.</p>
      : <ul>{inquiries.map(inquiry => <li key={inquiry.id} className="my-4 rounded border p-4">
        <h2>{inquiry.name}</h2>
        <p>{inquiry.email}</p>
        <p className="whitespace-pre-wrap break-words">{inquiry.question}</p>
        <p>Reference: {inquiry.id}</p>
      </li>)}</ul>}
  </main>;
}
