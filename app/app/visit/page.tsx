import type { Metadata } from 'next';
import VisitTracking from '@/components/public/VisitTracking';
import { visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Appointment status', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default function VisitStatusPage() {
  return <main id="main-content">{visitRequestTestEnabled() ? <VisitTracking /> : <section className="pf-wrap pf-feature-section"><h1>Appointment tracking</h1><p>Appointment tracking is not open yet.</p></section>}</main>;
}
