import type { Metadata } from "next";
import Link from "next/link";
import CalmerQuoteRequest from "@/components/public/CalmerQuoteRequest";
import { visitRequestTestEnabled } from "@/lib/visit-request-test-mode";
import { CALMER_RATE_MESSAGE, CALMER_REQUEST_MESSAGE } from "@/lib/calmer-public";

export const metadata: Metadata = { title: "Request a Visit", description: "Plan a CALMER visit and review an estimated quote.", alternates: { canonical: "/booking" } };

export default function BookingPage() {
  return <main id="main-content" className="pf-page"><section className="pf-page-intro pf-wrap"><p className="pf-eyebrow">Plan your visit</p><h1>Plan your visit.<br /><em>Get an estimate first.</em></h1><p className="pf-lead">{CALMER_RATE_MESSAGE} Tell us what you need and pick a starting amount of time. {CALMER_REQUEST_MESSAGE}</p><div className="pf-actions"><Link href="/services" className="pf-text-link">Explore services</Link><Link href="/pricing" className="pf-text-link">Pricing details</Link></div></section><section className="pf-feature-section pf-wrap"><CalmerQuoteRequest testSubmissionEnabled={visitRequestTestEnabled()} /></section></main>;
}
