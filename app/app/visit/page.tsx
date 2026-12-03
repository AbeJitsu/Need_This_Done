import type { Metadata } from 'next';
import Link from 'next/link';
import VisitTracking from '@/components/public/VisitTracking';
import { visitRequestTestEnabled } from '@/lib/visit-request-test-mode';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Appointment status',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function VisitStatusPage() {
  if (visitRequestTestEnabled()) return <main id="main-content"><VisitTracking /></main>;

  return (
    <main id="main-content" className="pf-page">
      <section className="pf-wrap pf-feature-section">
        <p className="pf-eyebrow">Visit status help</p>
        <h1>How to check a visit</h1>
        <p>When booking opens, your visit updates will come by email. You won’t need to sign in just to check your status.</p>
        <ol className="list-decimal space-y-2 pl-6">
          <li>Look for an email from CALMER Home Services. If it isn’t in your inbox, check your spam folder.</li>
          <li>Open the private link in your email. Your arrival email has a separate link to see the time so far.</li>
          <li>If you can’t find the email or the link has expired, use the contact options below.</li>
        </ol>
        <p>Tracking is not open in this preview. A sample quote does not create an appointment or a tracking link.</p>
        <div className="pf-actions">
          <Link href="/how-it-works" className="pf-button pf-button--green">See how visits work</Link>
          <Link href="/contact" className="pf-text-link">Find contact options</Link>
          <Link href="/" className="pf-text-link">Return home</Link>
        </div>
      </section>
    </main>
  );
}
