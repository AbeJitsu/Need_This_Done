import { calmerPageMetadata } from '@/lib/seo-config';
import ServicesPageClient from "@/components/services/ServicesPageClient";

export const metadata = calmerPageMetadata("/services", "Everyday Life & Home Assistance", "Explore ways CALMER Home Services can help with everyday tasks, functional homes, technology and personal projects in Citrus County.");

export default function ServicesPage() {
  return <ServicesPageClient />;
}
