import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CALMER_BRAND, CALMER_VISIT_ACTION, CALMER_VISIT_IDEAS } from "@/lib/calmer-public";

export const metadata: Metadata = {
  title: "About CALMER Home Services",
  description: "Meet Abe Reyes, the person behind CALMER Home Services.",
  alternates: { canonical: "/about" },
};

export default function AboutPage() {
  return (
    <main id="main-content" className="pf-page">
      <section className="pf-page-intro pf-wrap pf-about-intro">
        <div>
          <p className="pf-eyebrow"><span /> The person behind {CALMER_BRAND.name}</p>
          <h1>Meet Abe Reyes.<br /><em>Practical help, real care.</em></h1>
          <p className="pf-lead">CALMER Home Services brings together practical homeownership experience, customer service, computer troubleshooting and software development.</p>
          <div className="pf-actions"><Link href="/philosophy" className="pf-button pf-button--green">Our philosophy <ArrowRight size={17} aria-hidden="true" /></Link><Link href={CALMER_VISIT_IDEAS.href} className="pf-text-link">See visit ideas <ArrowRight size={17} aria-hidden="true" /></Link></div>
        </div>
        <div className="pf-person-card"><span className="pf-mono">HOME SERVICES SPECIALIST</span><span className="pf-monogram" aria-hidden="true">ar.</span><p>Listen first.<br />Agree on the work.<br />Review the result.</p><span className="pf-mono">{CALMER_BRAND.area}</span></div>
      </section>
      <section className="pf-wrap pf-about-story">
        <div><p className="pf-eyebrow">Why CALMER</p><h2>Useful skills.<br /><em>One dependable approach.</em></h2></div>
        <div><p>I have worked in customer-facing roles, technology support and web application development. As a homeowner, I also know how everyday household tasks can add up.</p><p>My goal is to make it easier to get practical help in one visit, while being honest about what I can and cannot take on.</p><p>I am building an independent, owner-operated service for Citrus County. The CALMER framework guides how I intend to treat customers and handle concerns.</p></div>
      </section>
      <section className="pf-bottom-cta pf-wrap"><h2>Have something in mind?</h2><p>{CALMER_BRAND.invitation}</p><div className="pf-actions"><Link href={CALMER_VISIT_ACTION.href} className="pf-button pf-button--green">{CALMER_VISIT_ACTION.label}</Link><Link href="/services" className="pf-text-link">See services <ArrowRight size={17} aria-hidden="true" /></Link></div></section>
    </main>
  );
}
