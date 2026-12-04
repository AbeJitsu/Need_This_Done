import { calmerPageMetadata } from '@/lib/seo-config';
import WorkPageClient from '@/components/work/WorkPageClient';

const title = 'Visit Ideas | CALMER Home Services';
const description = 'See sample ways to combine household tasks, tech help and personal projects in one CALMER visit.';

export const metadata = calmerPageMetadata("/work", title, description);

export default function WorkPage() {
  return <WorkPageClient />;
}
