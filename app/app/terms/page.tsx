import type { Metadata } from 'next';
import type { TermsPageContent } from '@/lib/page-content-types';
import TermsPageClient from '@/components/terms/TermsPageClient';

const title = 'Terms of Service | CALMER Home Services';
const description = 'The difference between a CALMER visit request and a confirmed appointment, with a preview of visit terms.';

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: '/terms' },
  robots: { index: false, follow: true },
  openGraph: { title, description, type: 'website' },
};

const termsPreview: TermsPageContent = {
  header: {
    title: 'Terms of Service',
    description: 'These are draft visit terms for the CALMER Home Services preview. They explain how we plan to agree on work before a visit.',
  },
  lastUpdated: 'December 3, 2026',
  quickSummary: {
    title: 'An estimate is not a booking',
    items: [
      'A request is not a confirmed appointment.',
      'We plan to agree with you on the work, timing and estimate before confirming.',
      'This preview does not submit a request, send an email or charge anything.',
    ],
  },
  sections: [
    {
      title: 'Using the preview',
      content: 'Use fictional details to try the appointment estimate. The booking preview does not submit a request, reserve time or collect payment details. These are not the final terms for live bookings.',
    },
    {
      title: 'Requesting a visit',
      content: 'Tell us what you want to get done, where and when. A request is not a confirmed appointment. We plan to review the task list, service area, availability and estimate with you before either side commits.',
    },
    {
      title: 'What work we can accept',
      content: 'We plan to help with practical, nonregulated household tasks and technology. Work that needs a specialized license, permit or provider registration is outside our scope. We may decline work that is not safe or suitable.',
    },
    {
      title: 'Estimates and expenses',
      content: 'A quote preview estimates labor only. Materials and other expenses may be separate. We plan to discuss the scope, estimated time and any extra costs with you before you agree to a visit.',
    },
    {
      title: 'Status and changes',
      content: 'The planned private link would let you check status without signing in. It would not let you change an appointment or approve a charge. Questions or requested changes would still need separate confirmation.',
    },
    {
      title: 'How payment would work',
      content: 'No charge would be taken at request or card setup. After approval and separate payment authorization, we plan to charge the first-hour minimum on arrival. The first payment counts toward the total labor charge. At checkout, only an authorized remaining balance would be charged. Payments are off in the preview.',
    },
    {
      title: 'What is still open',
      content: 'Final service hours, cancellation and refund rules, expenses and applicable taxes still need to be confirmed. We will need those decisions before real appointments or charges are enabled.',
    },
  ],
};

export default function TermsPage() {
  return <TermsPageClient initialContent={termsPreview} preview />;
}
