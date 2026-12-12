import Link from "next/link";
import { estimateMeteredVisit, formatVisitPrice, visitMeteredRates, visitTravelRateLabel, visitWorkRateLabel } from "@/lib/visit-pricing";
import CalmerServiceArt from "@/components/public/CalmerServiceArt";
import { ArrowRight, CalendarDays, CheckCircle2, CreditCard, MessageCircle, Timer } from "lucide-react";
import CalmerQuoteRequest from "@/components/public/CalmerQuoteRequest";
import { CALMER_BOOKING_COMING_SOON, CALMER_BRAND, CALMER_CHECK_VISIT, CALMER_FAQ, CALMER_OUTCOMES, CALMER_PREVIEW_MESSAGE, CALMER_PRINCIPLES, CALMER_HELP_ACTION, CALMER_SCOPE_MESSAGE, CALMER_STEPS, CALMER_VISIT_ACTION, CALMER_VISIT_SPACING_MESSAGE } from "@/lib/calmer-public";

const STEP_ICONS = [MessageCircle, CalendarDays, Timer, CreditCard] as const;

const visits = [
  { name: "A productive morning", detail: "Organize storage, assemble furniture and troubleshoot a printer." },
  { name: "A little breathing room", detail: "Sort household items and make a busy space easier to use." },
  { name: "A technology project", detail: "Set up your devices, organize files and discuss a website update." },
  { name: "Time for what matters", detail: "Work together on a hobby or personal project." },
];

export default function HomePageClient({ testSubmissionEnabled = false, meteredTestSubmission = false, requestOnlyRehearsal = false, requestPilotOpen = false, operationalIntakeOpen = false, operationalContactEnabled = false, operationalHelperPreferenceEnabled = false }: { testSubmissionEnabled?: boolean; meteredTestSubmission?: boolean; requestOnlyRehearsal?: boolean; requestPilotOpen?: boolean; operationalIntakeOpen?: boolean; operationalContactEnabled?: boolean; operationalHelperPreferenceEnabled?: boolean }) {
  return (
    <main id="main-content" className="pf-page pf-home calmer-home">
      <section className="pf-home-hero pf-wrap" aria-labelledby="home-heading">
        <div className="pf-hero-copy">
          <p className="pf-eyebrow"><span /> {CALMER_BRAND.serviceName} / {CALMER_BRAND.area}</p>
          <h1 id="home-heading">{CALMER_BRAND.tagline}</h1>{!requestPilotOpen && !operationalIntakeOpen && <p className="calmer-preview-notice"><strong>{CALMER_BOOKING_COMING_SOON}</strong></p>}
          <p className="pf-lead">One dependable person for home projects, everyday tasks, tech and things you enjoy. Tell us what matters most, and we’ll start there.</p>
          <div className="pf-actions"><Link href={CALMER_VISIT_ACTION.href} className="pf-button pf-button--green">{CALMER_VISIT_ACTION.label} <ArrowRight size={18} aria-hidden="true" /></Link><Link href={CALMER_CHECK_VISIT.href} className="pf-text-link">{CALMER_CHECK_VISIT.label} <ArrowRight size={17} aria-hidden="true" /></Link></div>
          <div className="pf-hero-context"><span>{visitTravelRateLabel}</span><span>{visitWorkRateLabel}</span><span>No minimum</span></div>
        </div>
        <div className="pf-hero-workbench calmer-list-card">
          <p className="pf-eyebrow">Your priorities. Our time.</p><h2>One visit.<br /><em>More possibilities.</em></h2>
          <ul>{["Make a space easier to use", "Get technology working for you", "Make progress on a project", "Free up time for what matters"].map(task => <li key={task}><CheckCircle2 size={20} aria-hidden="true" /><span>{task}</span></li>)}</ul>
          <p>Tell us what would make your day better. We will agree on what is feasible before a visit.</p>
        </div>
      </section>
      <section id="services" className="pf-feature-section pf-wrap" aria-labelledby="services-heading">
        <div className="pf-section-heading"><div><p className="pf-eyebrow">Four ways to help</p><h2 id="services-heading">A better<br /><em>everyday life.</em></h2></div><p>Mix different kinds of help in one visit. Tell us what’s most important or time-sensitive so we can agree on what to tackle first.</p></div>
        <div className="calmer-outcome-grid">{CALMER_OUTCOMES.map(outcome => <article className="pf-example-card" key={outcome.id}><div className="pf-card-copy"><div className="calmer-service-tile-heading"><CalmerServiceArt category={outcome.id} /><h3>{outcome.name}</h3></div><p>{outcome.detail}</p><ul className="calmer-service-list">{outcome.examples.map(example => <li key={example}><CheckCircle2 size={17} aria-hidden="true" /><span>{example}</span></li>)}</ul><Link className="pf-text-link" href={"/services#" + outcome.id} aria-label={"Explore " + outcome.name}>Explore this area <ArrowRight size={17} aria-hidden="true" /></Link></div></article>)}</div>
        <p className="calmer-invitation">{CALMER_BRAND.invitation}</p><div className="pf-actions"><Link href="/services" className="pf-text-link">View all services <ArrowRight size={17} aria-hidden="true" /></Link></div>
      </section>
      <section id="visit-steps" className="pf-feature-section pf-wrap" aria-labelledby="steps-heading">
        <div className="pf-section-heading">
          <div><p className="pf-eyebrow">How it works</p><h2 id="steps-heading">A visit in four steps</h2></div>
          <p>Here’s how a visit will work. {CALMER_PREVIEW_MESSAGE}</p>
        </div>
        <ol className="calmer-outcome-grid calmer-steps" aria-label="Visit steps">
          {CALMER_STEPS.map((step, index) => {
            const Icon = STEP_ICONS[index];
            return (
              <li className="pf-example-card" key={step.title}>
                <div className="pf-card-copy">
                  <Icon size={28} aria-hidden="true" />
                  <span className="pf-eyebrow">Step {index + 1}</span>
                  <h3>{step.title}</h3><p>{step.detail}</p>
                </div>
              </li>
            );
          })}
        </ol>
        <div className="pf-actions"><Link href="/how-it-works" className="pf-text-link">See the visit details <ArrowRight size={17} aria-hidden="true" /></Link></div>
      </section>
      <section id="request-visit" className="pf-feature-section pf-wrap" aria-labelledby="request-heading"><div className="pf-section-heading"><div><p className="pf-eyebrow">Let's get it done</p><h2 id="request-heading">What would make<br /><em>your life easier?</em></h2></div><p>{CALMER_BRAND.invitation} Try a sample quote below. You don’t have to know exactly how long the job will take.</p></div><CalmerQuoteRequest testSubmissionEnabled={testSubmissionEnabled} meteredTestSubmission={meteredTestSubmission} requestOnlyRehearsal={requestOnlyRehearsal} requestPilotOpen={requestPilotOpen} operationalIntakeOpen={operationalIntakeOpen} operationalContactEnabled={operationalContactEnabled} operationalHelperPreferenceEnabled={operationalHelperPreferenceEnabled} /><div className="pf-actions"><Link href="/booking" className="pf-text-link">Open the visit planner</Link><Link href={CALMER_HELP_ACTION.href} className="pf-text-link">{CALMER_HELP_ACTION.label} <ArrowRight size={17} aria-hidden="true" /></Link></div></section>
      <section className="pf-feature-section pf-wrap" aria-labelledby="examples-heading">
        <div className="pf-section-heading"><div><p className="pf-eyebrow">Imagine the possibilities</p><h2 id="examples-heading">Different priorities.<br /><em>One appointment.</em></h2></div><p>Illustrative visit ideas, not actual customer projects. We review each task before acceptance.</p></div>
        <div className="calmer-outcome-grid">{visits.map(visit => <article className="pf-example-card" key={visit.name}><div className="pf-card-copy"><h3>{visit.name}</h3><p>{visit.detail}</p></div></article>)}</div>
        <div className="pf-actions"><Link href={CALMER_VISIT_ACTION.href} className="pf-button pf-button--green">Plan your own visit <ArrowRight size={17} aria-hidden="true" /></Link></div>
      </section>
      <section id="pricing" className="pf-project-band" aria-labelledby="pricing-heading">
        <div className="pf-wrap pf-project-band-inner"><div><p className="pf-eyebrow">Make it clear</p><h2 id="pricing-heading">Simple pricing.<br /><em>Your time matters.</em></h2><p>{visitTravelRateLabel} and {visitWorkRateLabel}. No minimum.</p><p>{CALMER_VISIT_SPACING_MESSAGE}</p><div className="pf-actions"><Link href={CALMER_VISIT_ACTION.href} className="pf-button pf-button--gold">Estimate a visit</Link><Link href="/pricing" className="pf-text-link">Pricing details <ArrowRight size={17} aria-hidden="true" /></Link></div></div><div className="pf-layer-map" aria-label="Example travel costs">{[1, 5, 15].map(travel => {
          const estimate = estimateMeteredVisit(visitMeteredRates, { travel, work: 0 });
          return estimate && <div key={travel}><span>{travel} {travel === 1 ? "minute" : "minutes"} of driving</span><strong>{formatVisitPrice(estimate.travelCents)}</strong></div>;
        })}</div></div>
      </section>
      <section className="pf-about-preview pf-wrap" aria-labelledby="about-heading"><div><p className="pf-eyebrow">Meet your specialist</p><h2 id="about-heading">Practical skills.<br /><em>A personal approach.</em></h2></div><div><p>Meet Abe, the person behind CALMER Home Services. His background brings together customer service, practical projects and technology support.</p><div className="pf-actions"><Link href="/about" className="pf-text-link">Get to know Abe <ArrowRight size={17} aria-hidden="true" /></Link></div></div></section>
      <section className="pf-feature-section pf-wrap" aria-labelledby="philosophy-heading"><div className="pf-section-heading"><div><p className="pf-eyebrow">Our philosophy</p><h2 id="philosophy-heading">Live and work<br /><em>CALMER.</em></h2></div><p>How we treat people matters as much as what we accomplish.</p></div><div className="calmer-principles-grid">{CALMER_PRINCIPLES.map(principle => <article className="pf-example-card" key={principle.letter}><div className="pf-card-copy"><p className="calmer-principle-letter" aria-hidden="true">{principle.letter}</p><h3>{principle.name}</h3><p>{principle.spirit}</p></div></article>)}</div><div className="pf-actions"><Link href="/philosophy" className="pf-text-link">Explore our philosophy <ArrowRight size={17} aria-hidden="true" /></Link></div></section>
      <section className="pf-about-preview pf-wrap" aria-labelledby="area-heading"><div><p className="pf-eyebrow">Service area & scope</p><h2 id="area-heading">Local help.<br /><em>Clear boundaries.</em></h2></div><div><p>Planned service area: {CALMER_BRAND.area}.</p><p>{CALMER_SCOPE_MESSAGE}</p><p>Service examples remain subject to eligibility and insurance review.</p><Link href="/services" className="pf-text-link">Service scope <ArrowRight size={17} aria-hidden="true" /></Link></div></section>
      <section className="pf-feature-section pf-wrap" aria-labelledby="faq-heading"><div className="pf-section-heading"><div><p className="pf-eyebrow">Common questions</p><h2 id="faq-heading">Good to know.</h2></div></div><div className="calmer-faq">{CALMER_FAQ.map(item => <details key={item.question}><summary>{item.question}</summary><p>{item.answer}</p></details>)}</div><div className="pf-actions"><Link href="/faq" className="pf-text-link">View all FAQs <ArrowRight size={17} aria-hidden="true" /></Link></div></section>
    </main>
  );
}
