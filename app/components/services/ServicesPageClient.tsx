import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { CALMER_BRAND, CALMER_SERVICE_GROUPS, CALMER_VISIT_ACTION } from "@/lib/calmer-public";

export default function ServicesPageClient() {
  return (
    <main id="main-content" className="pf-page">
      <section className="pf-page-intro pf-wrap">
        <p className="pf-eyebrow"><span /> {CALMER_BRAND.serviceName} / {CALMER_BRAND.area}</p>
        <h1>Help with your home.<br /><em>And your technology.</em></h1>
        <p className="pf-lead">One appointment, multiple eligible tasks. Make a list of what needs doing, and we will work with you to prioritize it.</p>
        <div className="pf-actions">
          <Link href="/pricing" className="pf-button pf-button--green">See visit pricing <ArrowRight size={17} aria-hidden="true" /></Link>
          <Link href={CALMER_VISIT_ACTION.href} className="pf-text-link">{CALMER_VISIT_ACTION.label} <ArrowRight size={17} aria-hidden="true" /></Link>
        </div>
      </section>
      <section className="pf-feature-section pf-wrap" aria-labelledby="service-catalog-heading">
        <div className="pf-section-heading">
          <div><p className="pf-eyebrow">Service catalog</p><h2 id="service-catalog-heading">What could we<br /><em>help you with?</em></h2></div>
          <p>These are examples of planned capabilities, not an exhaustive menu. Each request is reviewed before acceptance.</p>
        </div>
        <div className="pf-example-cards">
          {CALMER_SERVICE_GROUPS.map(service => (
            <article className="pf-example-card" key={service.name}>
              <div className="pf-card-copy">
                <h3>{service.name}</h3>
                <p>{service.detail}</p>
                <ul className="calmer-service-list">
                  {service.examples.map(example => <li key={example}><CheckCircle2 size={17} aria-hidden="true" /><span>{example}</span></li>)}
                </ul>
              </div>
            </article>
          ))}
        </div>
      </section>
      <section className="pf-project-band" aria-labelledby="scope-heading">
        <div className="pf-wrap pf-project-band-inner">
          <div><p className="pf-eyebrow">Respecting boundaries</p><h2 id="scope-heading">The right help.<br /><em>Within safe limits.</em></h2></div>
          <div>
            <p>We review each task for skill, safety, equipment, insurance, time and legal scope. Work requiring a licensed electrician, plumber or other regulated contractor is excluded unless appropriately authorized.</p>
            <p>For technology work, we agree on access and backups first. Never send passwords through a request form. Larger software projects and remote work require a separate scope and estimate.</p>
            <Link href="/philosophy" className="pf-text-link">Our CALMER philosophy <ArrowRight size={17} aria-hidden="true" /></Link>
          </div>
        </div>
      </section>
      <section className="pf-bottom-cta pf-wrap" aria-labelledby="unlisted-heading">
        <h2 id="unlisted-heading">{CALMER_BRAND.invitation}</h2>
        <p>If a task is outside our capabilities, we will say so. You can combine eligible household and digital tasks during one agreed visit.</p>
        <div className="pf-actions">
          <Link href={CALMER_VISIT_ACTION.href} className="pf-button pf-button--green">{CALMER_VISIT_ACTION.label}</Link>
          <Link href="/pricing" className="pf-text-link">Estimate your visit <ArrowRight size={17} aria-hidden="true" /></Link>
        </div>
      </section>
    </main>
  );
}
