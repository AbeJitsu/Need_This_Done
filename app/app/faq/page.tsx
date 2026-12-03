import type { Metadata } from "next";
import Link from "next/link";
import { CALMER_FAQ, CALMER_HELP_ACTION, CALMER_VISIT_ACTION } from "@/lib/calmer-public";

export const metadata: Metadata = {
  title: "Frequently Asked Questions",
  description: "Find answers about what fits in a CALMER visit, what it costs and how to follow it.",
  alternates: { canonical: "/faq" },
};

export default function FAQPage() {
  return (
    <main id="main-content" className="pf-page">
      <section className="pf-page-intro pf-wrap">
        <p className="pf-eyebrow">Common questions</p>
        <h1>Questions about your visit</h1>
        <p className="pf-lead">See what you can ask for, what it costs and what happens next.</p>
      </section>
      <section className="pf-feature-section pf-wrap" aria-label="Questions and answers">
        <div className="calmer-faq">
          {CALMER_FAQ.map(item => (
            <details key={item.question}>
              <summary>{item.question}</summary>
              <p>{item.answer}</p>
              {"link" in item && <p><Link href={item.link.href} className="pf-text-link">{item.link.label}</Link></p>}
            </details>
          ))}
        </div>
      </section>
      <section className="pf-bottom-cta pf-wrap">
        <h2>Not sure where to start?</h2>
        <div className="pf-actions">
          <Link href={CALMER_HELP_ACTION.href} className="pf-button pf-button--green">{CALMER_HELP_ACTION.label}</Link>
          <Link href={CALMER_VISIT_ACTION.href} className="pf-text-link">{CALMER_VISIT_ACTION.label}</Link>
          <Link href="/services" className="pf-text-link">Explore services</Link>
        </div>
      </section>
    </main>
  );
}
