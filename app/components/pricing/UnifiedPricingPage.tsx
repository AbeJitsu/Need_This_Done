"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CALMER_BRAND, CALMER_RATES, CALMER_VISIT_ACTION, estimateCalmerVisit } from "@/lib/calmer-public";

const durations = [1, 2, 3, CALMER_RATES.maxHours] as const;

export default function UnifiedPricingPage() {
  const [hours, setHours] = useState<number>(4);
  const estimate = estimateCalmerVisit(hours);
  return (
    <main id="main-content" className="pf-page">
      <section className="pf-home-hero pf-wrap" aria-labelledby="pricing-heading">
        <div>
          <p className="pf-eyebrow"><span /> {CALMER_BRAND.serviceName} / Pricing</p>
          <h1 id="pricing-heading">Simple rates.<br /><em>No guesswork.</em></h1>
          <p className="pf-lead">Pay for your time with us, not a separate fee for each eligible task. We agree on the scope and estimate before work starts.</p>
          <div className="pf-hero-context"><span>First hour: ${CALMER_RATES.firstHour}</span><span>Additional hour: ${CALMER_RATES.additionalHour}</span></div>
          <p>Materials are separate. Larger website, software and remote projects are scoped individually.</p>
        </div>
        <div className="pf-hero-workbench">
          <h2 id="estimate-heading">Estimate your visit</h2>
          <fieldset className="calmer-duration-field">
            <legend>Choose a duration</legend>
            {durations.map(duration => (
              <label className="calmer-duration-option" key={duration}>
                <input type="radio" name="calmer-visit-hours" value={duration} checked={hours === duration} onChange={() => setHours(duration)} />
                <span>{duration} {duration === 1 ? "hour" : "hours"}</span>
                <strong>${estimateCalmerVisit(duration)}</strong>
              </label>
            ))}
          </fieldset>
          <div className="calmer-estimate-total" aria-live="polite" aria-atomic="true">
            <span>Estimated labor for {hours} {hours === 1 ? "hour" : "hours"}</span>
            <strong>${estimate}</strong>
          </div>
          <p>Estimate only. Materials and any separately agreed costs are not included. Booking is not open yet.</p>
          <div className="pf-actions"><Link href={CALMER_VISIT_ACTION.href} className="pf-button pf-button--green">{CALMER_VISIT_ACTION.label} <ArrowRight size={17} aria-hidden="true" /></Link></div>
        </div>
      </section>
      <section className="pf-feature-section pf-wrap" aria-labelledby="included-heading">
        <div className="pf-section-heading"><div><p className="pf-eyebrow">One appointment</p><h2 id="included-heading">Make the most<br /><em>of your time.</em></h2></div><p>Combine eligible tasks and decide together what to prioritize. A time estimate is not a promise that every task will be finished.</p></div>
        <div className="pf-example-cards">
          <article className="pf-example-card"><div className="pf-card-copy"><h3>First hour</h3><p>${CALMER_RATES.firstHour} includes the first hour of an agreed local visit. There is no separate visit fee on top of that minimum.</p></div></article>
          <article className="pf-example-card"><div className="pf-card-copy"><h3>Additional time</h3><p>${CALMER_RATES.additionalHour} per additional hour. Agree on extra time and any changes to scope before work continues.</p></div></article>
          <article className="pf-example-card"><div className="pf-card-copy"><h3>Materials & other costs</h3><p>Materials are separate and discussed before purchase. Larger technical projects need an individual estimate.</p></div></article>
        </div>
      </section>
      <section className="pf-bottom-cta pf-wrap" aria-labelledby="pricing-questions">
        <h2 id="pricing-questions">{CALMER_BRAND.invitation}</h2><p>Tell us about your task list. We will review what is feasible and agree on a clear price.</p>
        <div className="pf-actions"><Link href="/services" className="pf-button pf-button--green">Explore services <ArrowRight size={17} aria-hidden="true" /></Link><Link href="/philosophy" className="pf-text-link">Our philosophy <ArrowRight size={17} aria-hidden="true" /></Link></div>
      </section>
    </main>
  );
}
