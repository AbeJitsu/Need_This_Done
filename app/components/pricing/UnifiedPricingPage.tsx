"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CALMER_BRAND, CALMER_RATES, CALMER_RATE_MESSAGE, CALMER_VISIT_ACTION, calculateCalmerLaborCents } from "@/lib/calmer-public";

export default function UnifiedPricingPage() {
  const [minutes, setMinutes] = useState(240);
  const estimate = (calculateCalmerLaborCents(minutes * 60) ?? 0) / 100;
  const durationLabel = `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return (
    <main id="main-content" className="pf-page">
      <section className="pf-home-hero pf-wrap" aria-labelledby="pricing-heading">
        <div>
          <p className="pf-eyebrow"><span /> {CALMER_BRAND.serviceName} / Pricing</p>
          <h1 id="pricing-heading">Simple rates.<br /><em>No guesswork.</em></h1>
          <p className="pf-lead">Pay for your time with us, not a separate fee for each eligible task. We agree on the scope and estimate before work starts.</p>
          <div className="pf-hero-context"><span>First hour: ${CALMER_RATES.firstHour}</span><span>Then ${CALMER_RATES.additionalMinute} per completed minute</span></div>
          <p>Materials are separate. Larger website, software and remote projects are scoped individually.</p>
        </div>
        <div className="pf-hero-workbench">
          <h2 id="estimate-heading">Estimate your visit</h2>
          <fieldset className="calmer-duration-field">
            <legend>Choose estimated visit duration</legend>
            <div className="flex flex-wrap gap-2">
              {[60, 120, 240, 480].map(duration => (
                <button type="button" key={duration} aria-pressed={minutes === duration} onClick={() => setMinutes(duration)} className="calmer-duration-option">
                  {duration / 60} {duration === 60 ? "hour" : "hours"}
                </button>
              ))}
            </div>
            <label htmlFor="calmer-estimate-minutes">Fine-tune time: {durationLabel}</label>
            <input id="calmer-estimate-minutes" className="mt-3 w-full accent-[#126b4e]" type="range" min={60} max={CALMER_RATES.maxHours * 60} step={1} value={minutes} onChange={event => setMinutes(Number(event.target.value))} aria-valuetext={durationLabel} />
            <div className="mt-3 flex justify-between"><span>First-hour minimum</span><strong>${CALMER_RATES.firstHour}</strong></div>
            <div className="mt-2 flex justify-between"><span>Additional {Math.max(0, minutes - 60)} minutes</span><strong>${Math.max(0, minutes - 60) * CALMER_RATES.additionalMinute}</strong></div>
          </fieldset>
          <div className="calmer-estimate-total" aria-live="polite" aria-atomic="true">
            <span>Estimated labor for {durationLabel}</span>
            <strong>${estimate}</strong>
          </div>
          <p>Estimate only. The first-hour minimum applies even if the visit ends early. Materials and other agreed expenses are separate. Booking is not open yet.</p>
          <div className="pf-actions"><Link href={CALMER_VISIT_ACTION.href} className="pf-button pf-button--green">{CALMER_VISIT_ACTION.label} <ArrowRight size={17} aria-hidden="true" /></Link></div>
        </div>
      </section>
      <section className="pf-feature-section pf-wrap" aria-labelledby="included-heading">
        <div className="pf-section-heading"><div><p className="pf-eyebrow">One appointment</p><h2 id="included-heading">Make the most<br /><em>of your time.</em></h2></div><p>Combine eligible tasks and decide together what to prioritize. A time estimate is not a promise that every task will be finished.</p></div>
        <div className="pf-example-cards">
          <article className="pf-example-card"><div className="pf-card-copy"><h3>First hour</h3><p>${CALMER_RATES.firstHour} includes the first hour of an agreed local visit. There is no separate visit fee on top of that minimum.</p></div></article>
          <article className="pf-example-card"><div className="pf-card-copy"><h3>Additional time</h3><p>{CALMER_RATE_MESSAGE} Remaining seconds do not count as another minute. Agree on extra time before continuing.</p></div></article>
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
