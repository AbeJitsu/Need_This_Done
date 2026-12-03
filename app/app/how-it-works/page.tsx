import type { Metadata } from "next";
import Link from "next/link";
import { CALMER_STEPS, CALMER_PREVIEW_MESSAGE, CALMER_RATE_MESSAGE, CALMER_REQUEST_MESSAGE, CALMER_SCOPE_MESSAGE, CALMER_STATUS_HELP, CALMER_VISIT_ACTION } from "@/lib/calmer-public";

export const metadata: Metadata = {
  title: "How It Works",
  description: "See how a CALMER visit goes from a request to agreed work and checkout.",
  alternates: { canonical: "/how-it-works" },
};

export default function HowItWorksPage() {
  return (
    <main id="main-content" className="pf-page">
      <section className="pf-page-intro pf-wrap">
        <p className="pf-eyebrow">Clear expectations</p>
        <h1>From a request<br /><em>to a better day.</em></h1>
        <p className="pf-lead">Tell us what matters. We agree on the work, time and price before an appointment.</p>
        <p>{CALMER_PREVIEW_MESSAGE} The email updates below describe how visits will work after launch.</p>
      </section>
      <section className="pf-feature-section pf-wrap" aria-label="Steps for planning a visit">
        <ol className="calmer-outcome-grid calmer-steps">
          {CALMER_STEPS.map((step, i) => <li className="pf-example-card" key={step.title}>
            <div className="pf-card-copy"><p className="pf-eyebrow">Step {i + 1}</p>
              <h2 className="calmer-principle-name">{step.title}</h2><p>{step.detail}</p>
            </div>
          </li>)}
        </ol>
      </section>
      <section className="pf-feature-section pf-wrap" aria-labelledby="visit-after-request">
        <h2 id="visit-after-request">What happens after you request a visit?</h2>
        <div className="pf-example-cards">
          <article className="pf-example-card"><div className="pf-card-copy">
            <h3>Get an update by email</h3>
            <p>When booking opens, we’ll email you a private status link. You don’t need to sign in to check the status.</p>
            <p>{CALMER_REQUEST_MESSAGE}</p>
            <Link href={CALMER_STATUS_HELP.href} className="pf-text-link">{CALMER_STATUS_HELP.label}</Link>
          </div></article>
          <article className="pf-example-card"><div className="pf-card-copy">
            <h3>Review the price before the visit</h3>
            <p>{CALMER_RATE_MESSAGE} Under the planned payment flow, requesting a visit or saving a card does not charge you.</p>
            <p>The first-hour payment is planned for arrival. At checkout, any approved remaining balance is separate and the first payment counts toward your total.</p>
            <Link href="/pricing" className="pf-text-link">Pricing details</Link>
          </div></article>
        </div>
      </section>
      <section className="pf-bottom-cta pf-wrap">
        <h2>Ready to try it?</h2>
        <p>{CALMER_SCOPE_MESSAGE}</p>
        <div className="pf-actions">
          <Link href={CALMER_VISIT_ACTION.href} className="pf-button pf-button--green">{CALMER_VISIT_ACTION.label}</Link>
          <Link href="/faq" className="pf-text-link">Common questions</Link>
        </div>
      </section>
    </main>
  );
}
