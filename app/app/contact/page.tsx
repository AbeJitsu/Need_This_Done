import type { Metadata } from "next";
import Link from "next/link";
import { CALMER_BRAND, CALMER_VISIT_ACTION } from "@/lib/calmer-public";

export const metadata: Metadata = { title: "Ask a Question", description: "Learn about CALMER Home Services and ask about your needs.", alternates: { canonical: "/contact" } };
export default function ContactPage() {
  return <main id="main-content" className="pf-page"><section className="pf-page-intro pf-wrap"><p className="pf-eyebrow">{CALMER_BRAND.area}</p><h1>What's on<br /><em>your mind?</em></h1><p className="pf-lead">{CALMER_BRAND.invitation}</p><p>General question messaging is not open in this preview. To explore your options, review our services, FAQ or try a fictional quote request. No inquiry will be transmitted.</p><div className="pf-actions"><Link href={CALMER_VISIT_ACTION.href} className="pf-button pf-button--green">Try a quote request</Link><Link href="/faq" className="pf-text-link">Common questions</Link><Link href="/services" className="pf-text-link">Explore services</Link></div></section></main>;
}
