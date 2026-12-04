import type { Metadata } from "next";
import { calmerShareImage } from '@/lib/seo-config';
import UnifiedPricingPage from "@/components/pricing/UnifiedPricingPage";
import { CALMER_RATE_MESSAGE } from "@/lib/calmer-public";

export const metadata: Metadata = {
  title: "Transparent Visit Pricing",
  description: `Estimate a CALMER Home Services visit. ${CALMER_RATE_MESSAGE} Agreed expenses are separate.`,
  alternates: { canonical: "/pricing" },
  openGraph: {
    title: "Transparent Visit Pricing | CALMER Home Services",
    description: "One appointment, multiple eligible tasks. Estimate your visit before requesting help.",
    type: "website",
    images: [calmerShareImage],
  },
};

export default function PricingPage() {
  return <UnifiedPricingPage />;
}
