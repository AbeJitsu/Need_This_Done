import { calmerPageMetadata } from '@/lib/seo-config';
import UnifiedPricingPage from "@/components/pricing/UnifiedPricingPage";
import { CALMER_RATE_MESSAGE } from "@/lib/calmer-public";

export const metadata = calmerPageMetadata("/pricing", "Transparent Visit Pricing", `Estimate a CALMER Home Services visit. ${CALMER_RATE_MESSAGE} Agreed expenses are separate.`);

export default function PricingPage() {
  return <UnifiedPricingPage />;
}
