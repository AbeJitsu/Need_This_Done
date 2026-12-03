import type { Metadata } from 'next';
import WorkPageClient from '@/components/work/WorkPageClient';

const title = 'Visit Ideas and Technical Work | CALMER Home Services';
const description = 'See how one visit can combine household tasks and tech help. Explore sample visit ideas and Abe Reyes’s working technical examples.';

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: '/work' },
  openGraph: { title, description, type: 'website' },
  twitter: { card: 'summary_large_image', title, description },
};

export default function WorkPage() {
  return <WorkPageClient />;
}
