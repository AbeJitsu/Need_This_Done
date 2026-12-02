import type { Metadata } from "next";
import ServicesPageClient from "@/components/services/ServicesPageClient";

export const metadata: Metadata = {
  title: "Home & Technology Services",
  description: "Explore CALMER Home Services in Citrus County: home maintenance, computer support, websites, cleaning, organization and routine outdoor care.",
  alternates: { canonical: "/services" },
  openGraph: {
    title: "Home & Technology Services | CALMER Home Services",
    description: "One appointment, multiple eligible tasks. Discover practical home and technology help.",
    type: "website",
  },
};

export default function ServicesPage() {
  return <ServicesPageClient />;
}
