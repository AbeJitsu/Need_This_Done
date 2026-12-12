import { generalInquirySettings } from '@/lib/general-inquiries';
import GeneralInquiryRehearsal from '@/components/public/GeneralInquiryRehearsal';
import { generalInquiryRehearsalOrigin } from '@/lib/general-inquiry-rehearsal';
import { calmerPageMetadata } from '@/lib/seo-config';
import Link from "next/link";
import { CALMER_BOOKING_COMING_SOON, CALMER_BRAND, CALMER_HELP_ACTION, CALMER_STATUS_HELP, CALMER_VISIT_ACTION } from "@/lib/calmer-public";

const title = CALMER_HELP_ACTION.label;
const description = "Find the right next step: plan a visit, find an answer, or learn how visit tracking will work.";

export const metadata = calmerPageMetadata("/contact", title, description);

export default function ContactPage() {
  const showFictionalInquiry = Boolean(generalInquiryRehearsalOrigin());
  const inquiryOpen = !showFictionalInquiry && Boolean(generalInquirySettings());
  return (
    <main id="main-content" className="pf-page">
      <section className="pf-page-intro pf-wrap">
        <p className="pf-eyebrow">Start here / {CALMER_BRAND.area}</p>
        <h1>Find the right<br /><em>next step.</em></h1>
        <p className="pf-lead">Get an estimate, see what kind of help fits, or find out how to check a visit.</p>
        <p>{CALMER_BOOKING_COMING_SOON} {!inquiryOpen && 'This page doesn’t send a message.'}</p>
      </section>
      {(showFictionalInquiry || inquiryOpen) && <GeneralInquiryRehearsal operational={inquiryOpen} />}
      <section className="pf-feature-section pf-wrap" aria-labelledby="contact-options">
        <h2 id="contact-options">Choose your next step</h2>
        <div className="pf-example-cards">
          <article className="pf-example-card"><div className="pf-card-copy">
            <h3>Get an estimate</h3>
            <p>See what a visit could cost before booking opens.</p>
            <Link href={CALMER_VISIT_ACTION.href} className="pf-button pf-button--green">{CALMER_VISIT_ACTION.label}</Link>
          </div></article>
          <article className="pf-example-card"><div className="pf-card-copy">
            <h3>See what fits</h3>
            <p>Find examples of work we can discuss, how travel and work are estimated, and how scope is agreed.</p>
            <Link href="/services" className="pf-text-link">Explore services</Link>{" · "}
            <Link href="/faq" className="pf-text-link">Common questions</Link>
          </div></article>
          <article className="pf-example-card"><div className="pf-card-copy">
            <h3>Check a visit</h3>
            <p>Once bookings open, use the private link from your email for a status update. A quote preview has no status to check.</p>
            <Link href={CALMER_STATUS_HELP.href} className="pf-text-link">{CALMER_STATUS_HELP.label}</Link>
          </div></article>
        </div>
      </section>
    </main>
  );
}
