import type { Metadata } from 'next';
import type { PrivacyPageContent } from '@/lib/page-content-types';
import PrivacyPageClient from '@/components/privacy/PrivacyPageClient';

const title = 'Privacy Policy | CALMER Home Services';
const description = 'What the CALMER Home Services preview does with your information and what is planned for booking.';

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: '/privacy' },
  robots: { index: false, follow: true },
  openGraph: { title, description, type: 'website' },
};

const privacyPreview: PrivacyPageContent = {
  header: {
    title: 'Privacy Policy',
    description: 'This notice explains the CALMER Home Services preview. It is not a final policy for live bookings.',
  },
  lastUpdated: 'December 3, 2026',
  quickSummary: {
    title: 'Try an estimate without sharing personal information',
    items: [
      'The booking preview does not submit your appointment details.',
      'It does not send appointment emails or collect payment details.',
      'Please leave real contact and sensitive information out of the preview.',
    ],
  },
  sections: [
    {
      title: 'What this preview covers',
      content: 'You can explore services and try a sample quote. The booking preview does not submit your appointment details, create an appointment, send an email or collect card details. Please leave out personal and payment information.',
    },
    {
      title: 'What a live request would ask for',
      content: 'The planned booking flow would ask for contact details, a service location, your preferred time and the help you want. A customer account would not be needed just to ask for a visit.',
    },
    {
      title: 'Who could see appointment details',
      content: 'The planned private link would show the status of one request, not contact information, pricing or work details. A separate arrival link would show elapsed work time. Keep both links private. Full appointment details would require sign-in to a verified account linked to the visit.',
    },
    {
      title: 'Email and payments',
      content: 'The planned appointment email would share a private status link with the person who requested the visit. Payment setup would use a separate provider after confirmation. Neither feature is active in this preview.',
    },
    {
      title: 'Before live bookings open',
      content: 'We still need to confirm how long booking records are kept, which providers handle information and how to request access, correction or deletion. This notice does not set a retention period or describe the policies of other NeedThisDone services.',
    },
  ],
};

export default function PrivacyPage() {
  return <PrivacyPageClient initialContent={privacyPreview} preview />;
}
