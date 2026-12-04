import type { Metadata } from 'next';
import { calmerShareImage } from '@/lib/seo-config';
import WorkPageClient from '@/components/work/WorkPageClient';

const title = 'Visit Ideas | CALMER Home Services';
const description = 'See sample ways to combine household tasks, tech help and personal projects in one CALMER visit.';

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: '/work' },
  openGraph: { title, description, type: 'website', images: [calmerShareImage] },
  twitter: { card: 'summary_large_image', title, description, images: [calmerShareImage] },
};

export default function WorkPage() {
  return <WorkPageClient />;
}
