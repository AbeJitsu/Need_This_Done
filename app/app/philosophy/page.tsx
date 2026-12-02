import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CALMER_PRINCIPLES, CALMER_RATE_MESSAGE, CALMER_VISIT_ACTION } from "@/lib/calmer-public";

export const metadata: Metadata = {
  title: "Our CALMER Philosophy",
  description: "Six principles for respectful, transparent and accountable home services.",
  alternates: { canonical: "/philosophy" },
};

export default function PhilosophyPage() {
  return (
    <main id="main-content" className="pf-page">
      <section className="pf-page-intro pf-wrap"><p className="pf-eyebrow"><span /> Our philosophy</p><h1>Living and working<br /><em>CALMER.</em></h1><p className="pf-lead">CALMER guides how we operate, not just what we call ourselves. These principles are commitments for our conduct, not rules imposed on customers.</p></section>
      <section className="pf-feature-section pf-wrap" aria-label="The six CALMER principles">
        <div className="pf-example-cards">{CALMER_PRINCIPLES.map(principle => <article key={principle.letter} className="pf-example-card"><div className="pf-card-copy"><p className="calmer-principle-letter" aria-hidden="true">{principle.letter}</p><h2 className="calmer-principle-name">{principle.name}</h2><p><strong>{principle.spirit}</strong></p><p>{principle.example}</p></div></article>)}</div>
      </section>
      <section className="pf-bottom-cta pf-wrap"><h2>Less stress. More done.</h2><p>Good service starts with understanding what matters to you and agreeing on a clear, realistic plan. {CALMER_RATE_MESSAGE} Simple pricing is part of making it clear.</p><div className="pf-actions"><Link href="/pricing" className="pf-text-link">See our pricing <ArrowRight size={17} aria-hidden="true" /></Link><Link href="/about" className="pf-text-link">Meet Abe <ArrowRight size={17} aria-hidden="true" /></Link><Link href={CALMER_VISIT_ACTION.href} className="pf-button pf-button--green">{CALMER_VISIT_ACTION.label}</Link></div></section>
    </main>
  );
}
