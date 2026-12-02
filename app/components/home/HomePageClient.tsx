import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import {
  CALMER_BRAND,
  CALMER_RATES,
  CALMER_RATE_MESSAGE,
  CALMER_SERVICE_GROUPS,
  CALMER_VISIT_ACTION,
  estimateCalmerVisit,
} from "@/lib/calmer-public";

const exampleTasks = [
  "Assemble furniture",
  "Troubleshoot a computer",
  "Organize a closet",
  "Update a website",
];

export default function HomePageClient() {
  return (
    <main id="main-content" className="pf-page pf-home calmer-home">
      <section className="pf-home-hero pf-wrap" aria-labelledby="home-heading">
        <div className="pf-hero-copy">
          <p className="pf-eyebrow"><span /> {CALMER_BRAND.serviceName} / {CALMER_BRAND.area}</p>
          <h1 id="home-heading">Need something done?<br /><em>Make life a little calmer.</em></h1>
          <p className="pf-lead">Make everyday life easier with dependable help around your home, with your technology and on your personal projects. One appointment, multiple eligible tasks, one transparent rate.</p>
          <div className="pf-actions">
            <Link href={CALMER_VISIT_ACTION.href} className="pf-button pf-button--green">{CALMER_VISIT_ACTION.label} <ArrowRight size={18} aria-hidden="true" /></Link>
            <Link href="/services" className="pf-text-link">Explore services <ArrowRight size={17} aria-hidden="true" /></Link>
          </div>
          <div className="pf-hero-context"><span>Home Services Specialist</span><span>First hour: ${CALMER_RATES.firstHour}</span><span>Then ${CALMER_RATES.additionalMinute}/minute</span></div>
        </div>
        <div className="pf-hero-workbench calmer-list-card">
          <p className="pf-eyebrow">Example household to-do list</p>
          <h2>Different tasks.<br /><em>One visit.</em></h2>
          <ul>
            {exampleTasks.map(task => <li key={task}><CheckCircle2 size={20} aria-hidden="true" /><span>{task}</span></li>)}
          </ul>
          <p>Tell us what you need. We will agree on what fits your appointment before work begins.</p>
        </div>
      </section>
      <section id="services" className="pf-feature-section pf-wrap" aria-labelledby="services-heading">
        <div className="pf-section-heading">
          <div><p className="pf-eyebrow">What we can help with</p><h2 id="services-heading">From your home<br /><em>to your technology.</em></h2></div>
          <p>Examples of planned services. Every request is reviewed for skill, safety, time and legal scope.</p>
        </div>
        <div className="pf-example-cards">
          {CALMER_SERVICE_GROUPS.map(service => (
            <article className="pf-example-card" key={service.name}>
              <div className="pf-card-copy"><h3>{service.name}</h3><p>{service.detail}</p></div>
            </article>
          ))}
        </div>
        <p className="calmer-invitation"><strong>{CALMER_BRAND.invitation}</strong> If we cannot safely or legally help, we will tell you.</p><div className="pf-actions"><Link href="/services" className="pf-text-link">View all services <ArrowRight size={17} aria-hidden="true" /></Link></div>
      </section>
      <section id="pricing" className="pf-project-band" aria-labelledby="pricing-heading">
        <div className="pf-wrap pf-project-band-inner">
          <div>
            <p className="pf-eyebrow">Clear pricing</p>
            <h2 id="pricing-heading">Pay for time.<br /><em>Not separate tasks.</em></h2>
            <p>{CALMER_RATE_MESSAGE} No rounding up to another hour. Combine eligible tasks within an agreed visit. Materials and other agreed expenses are separate.</p>
            <p>Larger website and software projects are scoped individually. All work is subject to availability and agreement.</p><div className="pf-actions"><Link href="/pricing" className="pf-button pf-button--gold">Estimate your visit <ArrowRight size={17} aria-hidden="true" /></Link></div>
          </div>
          <div className="pf-layer-map" aria-label="Example appointment estimates">
            {[1, 2, 4, CALMER_RATES.maxHours].map(hours => <div key={hours}><span>{hours} {hours === 1 ? "hour" : "hours"}</span><strong>${estimateCalmerVisit(hours)}</strong></div>)}
          </div>
        </div>
      </section>
      <section className="pf-about-preview pf-wrap" aria-labelledby="philosophy-heading">
        <div><p className="pf-eyebrow">How we operate</p><h2 id="philosophy-heading">CALMER is more<br /><em>than a name.</em></h2></div>
        <div>
          <p>We believe in working together, respecting boundaries, communicating clearly and taking responsibility for our work. That means agreeing on your priorities and making the price easy to understand.</p>
          <div className="pf-actions"><Link href="/philosophy" className="pf-text-link">Our philosophy <ArrowRight size={17} aria-hidden="true" /></Link><Link href="/about" className="pf-text-link">Meet Abe <ArrowRight size={17} aria-hidden="true" /></Link></div>
        </div>
      </section>
      <section id="request-visit" className="pf-bottom-cta pf-wrap" aria-labelledby="request-heading">
        <p className="pf-eyebrow">The next step</p>
        <h2 id="request-heading">What needs doing?</h2>
        <p>{CALMER_BRAND.invitation}</p>
        <p>Booking is not open yet. This is a website preview. When booking opens, we will review your task list and confirm availability, scope and estimated price before a visit.</p>
      </section>
    </main>
  );
}
