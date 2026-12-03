import type { Metadata } from "next";
import Link from "next/link";
import { CALMER_FAQ, CALMER_HELP_ACTION, CALMER_VISIT_ACTION } from "@/lib/calmer-public";

export const metadata: Metadata = { title: "Frequently Asked Questions", description: "Answers about flexible visits, prices and service boundaries.", alternates: { canonical: "/faq" } };
export default function FAQPage() {
  return <main id="main-content" className="pf-page"><section className="pf-page-intro pf-wrap"><p className="pf-eyebrow">Common questions</p><h1>Good to know.<br /><em>Easy to ask.</em></h1><p className="pf-lead">Understand how flexible visits work before requesting one.</p></section><section className="pf-feature-section pf-wrap"><div className="calmer-faq">{CALMER_FAQ.map(item => <details key={item.question}><summary>{item.question}</summary><p>{item.answer}</p></details>)}</div></section><section className="pf-bottom-cta pf-wrap"><h2>Have another question?</h2><div className="pf-actions"><Link href={CALMER_HELP_ACTION.href} className="pf-button pf-button--green">{CALMER_HELP_ACTION.label}</Link><Link href={CALMER_VISIT_ACTION.href} className="pf-text-link">{CALMER_VISIT_ACTION.label}</Link><Link href="/services" className="pf-text-link">Explore services</Link></div></section></main>;
}
