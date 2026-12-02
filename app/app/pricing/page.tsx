import type { Metadata } from "next";
import UnifiedPricingPage from "@/components/pricing/UnifiedPricingPage";

export const metadata: Metadata = {
  title: "Transparent Visit Pricing",
  description: "Estimate a CALMER Home Services visit: $100 for the first hour and $50 per additional hour, with materials discussed separately.",
  alternates: { canonical: "/pricing" },
  openGraph: {
    title: "Transparent Visit Pricing | CALMER Home Services",
    description: "One appointment, multiple eligible tasks. Estimate your visit before requesting help.",
    type: "website",
  },
};

export default function PricingPage() {
  return <UnifiedPricingPage />;
}
