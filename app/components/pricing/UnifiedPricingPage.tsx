"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CALMER_BRAND, CALMER_EXTRA_TIME_MESSAGE, CALMER_RATE_MESSAGE, CALMER_VISIT_ACTION } from "@/lib/calmer-public";

import MeteredVisitEstimate from "@/components/public/MeteredVisitEstimate";
import { visitEstimateSettings } from "@/lib/visit-pricing";

export default function UnifiedPricingPage() {
  const [work, setWork] = useState<number>(visitEstimateSettings.defaultWorkMinutes);
  const [travel, setTravel] = useState<number>(visitEstimateSettings.defaultTravelMinutes);
  return (
    <main id="main-content" className="pf-page">
      <section className="pf-home-hero pf-wrap" aria-labelledby="pricing-heading">
        <div>
          <p className="pf-eyebrow"><span /> {CALMER_BRAND.serviceName} / Pricing</p>
          <h1 id="pricing-heading">Simple rates.<br /><em>No guesswork.</em></h1>
          <p className="pf-lead">Pay for your time with us, not a separate fee for each eligible task. We agree on the scope and estimate before work starts.</p>
          <div className="pf-hero-context"><span>{CALMER_RATE_MESSAGE}</span></div>
          <p>Materials are separate. Larger website, software and remote projects are scoped individually.</p>
        </div>
        <div className="pf-hero-workbench">
          <h2 id="estimate-heading">Estimate your visit</h2>
          <fieldset className="calmer-duration-field">
            <legend>Choose estimated travel and work time</legend>
            <MeteredVisitEstimate id="pricing-estimate" work={work} travel={travel} onWork={setWork} onTravel={setTravel} />
          </fieldset>
          <p>Estimate only. Breaks aren’t billed. Agree on expenses before we spend anything. Booking is not open yet.</p>
          <div className="pf-actions"><Link href={CALMER_VISIT_ACTION.href} className="pf-button pf-button--green">{CALMER_VISIT_ACTION.label} <ArrowRight size={17} aria-hidden="true" /></Link></div>
        </div>
      </section>
      <section className="pf-feature-section pf-wrap" aria-labelledby="included-heading">
        <div className="pf-section-heading"><div><p className="pf-eyebrow">One appointment</p><h2 id="included-heading">Make the most<br /><em>of your time.</em></h2></div><p>Combine eligible tasks and decide together what to prioritize. A time estimate is not a promise that every task will be finished.</p></div>
        <div className="pf-example-cards">
          <article className="pf-example-card"><div className="pf-card-copy"><h3>Travel is capped</h3><p>We agree on the travel cap before booking. A shorter drive costs less, and a longer drive won’t raise the agreed cap.</p></div></article>
          <article className="pf-example-card"><div className="pf-card-copy"><h3>Additional time</h3><p>{CALMER_RATE_MESSAGE} We don’t round up. {CALMER_EXTRA_TIME_MESSAGE}</p></div></article>
          <article className="pf-example-card"><div className="pf-card-copy"><h3>Materials & other costs</h3><p>Materials are separate and discussed before purchase. Larger technical projects need an individual estimate.</p></div></article>
        </div>
      </section>
      <section className="pf-bottom-cta pf-wrap" aria-labelledby="pricing-questions">
        <h2 id="pricing-questions">{CALMER_BRAND.invitation}</h2><p>Tell us about your task list. We will review what is feasible and agree on a clear price.</p>
        <div className="pf-actions"><Link href={CALMER_VISIT_ACTION.href} className="pf-button pf-button--green">{CALMER_VISIT_ACTION.label} <ArrowRight size={17} aria-hidden="true" /></Link><Link href="/services" className="pf-text-link">Explore services <ArrowRight size={17} aria-hidden="true" /></Link><Link href="/philosophy" className="pf-text-link">Our philosophy <ArrowRight size={17} aria-hidden="true" /></Link></div>
      </section>
    </main>
  );
}
