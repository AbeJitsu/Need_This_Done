import type { Metadata } from "next";
import ServicesPageClient from "@/components/services/ServicesPageClient";

export const metadata: Metadata = {
  title: "Everyday Life & Home Assistance",
  description: "Explore ways CALMER Home Services can help with everyday tasks, functional homes, technology and personal projects in Citrus County.",
  alternates: { canonical: "/services" },
  openGraph: {
    title: "Everyday Life & Home Assistance | CALMER Home Services",
    description: "One appointment, multiple eligible tasks. Discover practical home and technology help.",
    type: "website",
  },
};

export default function ServicesPage() {
  return <ServicesPageClient />;
}
