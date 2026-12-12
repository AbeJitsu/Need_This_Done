"use client";

import { takeRepeatVisitPreference } from '@/lib/repeat-visit-preference';
import { isVisitClaimPath, visitRequestScheduleId } from '@/lib/visit-link';
import { defaultVisitHelperPreference, isVisitHelperPreference, visitHelperPreferences, type VisitHelperPreference } from '@/lib/visit-helper-preference';
import FictionalVisitHelperProfiles from '@/components/public/FictionalVisitHelperProfiles';
import MeteredVisitEstimate from "@/components/public/MeteredVisitEstimate";
import { estimateMeteredVisit, visitEstimateSettings, visitMeteredRates } from "@/lib/visit-pricing";
import { useEffect, useRef, useState } from "react";
import { CALMER_BOOKING_COMING_SOON, CALMER_OUTCOMES, CALMER_RATE_MESSAGE, CALMER_RATES, CALMER_SCOPE_MESSAGE, LEGACY_CALMER_RATE_MESSAGE, calculateCalmerLaborCents } from "@/lib/calmer-public";

const initial = { categories: [] as string[], goals: "", minutes: Number(CALMER_RATES.includedMinutes), date: "", preferredTime: "", block: "Flexible", participation: "Flexible", zip: "", serviceAddress: "", name: "", email: "", phone: "", smsConsent: false };
type Draft = typeof initial;
const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

export default function CalmerQuoteRequest({ testSubmissionEnabled = false, meteredTestSubmission = false, requestOnlyRehearsal = false, requestPilotOpen = false, operationalIntakeOpen = false, operationalContactEnabled = false, operationalHelperPreferenceEnabled = false, repeatVisit = false }: { testSubmissionEnabled?: boolean; meteredTestSubmission?: boolean; requestOnlyRehearsal?: boolean; requestPilotOpen?: boolean; operationalIntakeOpen?: boolean; operationalContactEnabled?: boolean; operationalHelperPreferenceEnabled?: boolean; repeatVisit?: boolean }) {
  const realIntakeOpen = operationalIntakeOpen || requestPilotOpen;
  const collectOperationalContact = operationalIntakeOpen && operationalContactEnabled;
  const collectOperationalHelperPreference = operationalIntakeOpen && operationalHelperPreferenceEnabled;
  const showFictionalHelper = testSubmissionEnabled && requestOnlyRehearsal && !realIntakeOpen;
  const showHelperPreference = collectOperationalHelperPreference || showFictionalHelper;
  const [helperPreference, setHelperPreference] = useState<VisitHelperPreference>(defaultVisitHelperPreference);
  const legacyTest = !realIntakeOpen && testSubmissionEnabled && !meteredTestSubmission;
  const previewDraft = { ...initial, minutes: legacyTest ? initial.minutes : visitEstimateSettings.defaultWorkMinutes };
  const [draft, setDraft] = useState<Draft>(previewDraft);
  const [travel, setTravel] = useState<number>(visitEstimateSettings.defaultTravelMinutes);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [submissionUncertain, setSubmissionUncertain] = useState(false);
  const [receipt, setReceipt] = useState<{ reference: string; confirmationEmailScheduled?: true; estimatedLaborCents?: number; trackingPath?: string; simulatedClaimPath?: string } | null>(null);
  const requestKey = useRef<string | null>(null);
  const submitting = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (review) reviewHeading.current?.focus(); }, [review]);
  useEffect(() => {
    if (!repeatVisit) return;
    const choice = takeRepeatVisitPreference();
    if (choice) setDraft(previous => previous.date ? previous : {
      ...previous, date: choice.date, preferredTime: operationalIntakeOpen ? choice.preferredTime : '',
    });
  }, [repeatVisit, operationalIntakeOpen]);
  const metered = legacyTest ? null : estimateMeteredVisit(visitMeteredRates, { travel, work: draft.minutes });
  const estimate = legacyTest ? calculateCalmerLaborCents(draft.minutes * 60) : metered?.totalCents ?? null;
  const duration = Math.floor(draft.minutes / 60) + "h " + draft.minutes % 60 + "m";
  function change<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft(previous => ({ ...previous, [key]: value }));
    setReview(false);
    setError("");
  }
  function toggle(id: string) {
    change("categories", draft.categories.includes(id) ? draft.categories.filter(item => item !== id) : [...draft.categories, id]);
  }
  function showReview() {
    if (busy || receipt || submissionUncertain || !draft.goals.trim() || estimate === null) return;
    if (collectOperationalContact) {
      const phone = draft.phone.trim();
      if (draft.serviceAddress.trim().length < 3) { setError("Enter the street address for the visit."); return; }
      const phoneDigits = phone.replace(/\D/g, "").length;
      if ((phone && (!/^[0-9+() .-]+$/.test(phone) || phoneDigits < 10 || phoneDigits > 15)) || (draft.smsConsent && !phone)) {
        setError("Enter a valid phone number, or leave the number and texting permission blank.");
        return;
      }
    }
    setError("");
    setReview(true);
  }

  async function submitRequest() {
    if ((!testSubmissionEnabled && !realIntakeOpen) || !review || submitting.current || receipt) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      requestKey.current ??= crypto.randomUUID();
      const { categories, goals, minutes, date, block, participation, zip, name, email } = draft;
      const { preferredTime, ...legacyDraft } = draft;
      const payload = requestOnlyRehearsal || realIntakeOpen
        ? { requestId: requestKey.current, categories, goals, minutes, date, block, participation, zip, name, email,
            ...(operationalIntakeOpen && date && preferredTime ? { preferredTime } : {}),
            ...(collectOperationalHelperPreference && helperPreference !== 'No preference' ? { providerPreference: helperPreference } : {}),
            ...(collectOperationalContact ? {
              serviceAddress: draft.serviceAddress.trim(), phone: draft.phone.trim(), smsConsent: draft.smsConsent,
            } : {}) }
        : { ...legacyDraft, requestId: requestKey.current };
      const endpoint = operationalIntakeOpen ? '/api/visit-requests/operational'
        : requestPilotOpen ? '/api/visit-requests/pilot' : '/api/visit-requests';
      const result = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      // After an ambiguous reply the original draft must stay available for
      // an exact replay. Editing or clearing it could strand a saved request
      // or submit a second appointment request with a new key.
      if (realIntakeOpen && !receipt) {
        const rejectedBeforeSave = [400, 403, 413, 415, 422, 429].includes(result.status);
        if (!rejectedBeforeSave) setSubmissionUncertain(true);
      }
      const body = await result.json();
      if (realIntakeOpen) {
        const validReceipt = operationalIntakeOpen ? body?.appointmentConfirmed === false : body?.requestOnly === true;
        if (!result.ok || !validReceipt || body?.status !== 'received' || typeof body.reference !== 'string'
          || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(body.reference)) {
          setError(typeof body?.error === 'string' ? body.error : 'Could not verify receipt. Retry the same draft.');
          return;
        }
        setSubmissionUncertain(false);
        setReceipt({ reference: body.reference,
          ...(operationalIntakeOpen && result.status === 201 && body.confirmationEmailScheduled === true
            ? { confirmationEmailScheduled: true } : {}) });
        return;
      }
      if (!result.ok || body?.testMode !== true || body.status !== 'received' || typeof body.reference !== 'string' || !Number.isInteger(body.estimatedLaborCents)
        || (meteredTestSubmission && body.rateVersion !== visitMeteredRates.version) || (requestOnlyRehearsal && body.requestOnly !== true)) {
        setError(typeof body?.error === 'string' ? body.error : 'Could not verify receipt. Retry the same draft.');
        return;
      }
      setReceipt({ reference: body.reference, estimatedLaborCents: body.estimatedLaborCents, trackingPath: typeof body.trackingPath === 'string' && /^\/visit#[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/.test(body.trackingPath) ? body.trackingPath : undefined, simulatedClaimPath: isVisitClaimPath(body.simulatedClaimPath) ? body.simulatedClaimPath : undefined });
    } catch {
      if (realIntakeOpen) setSubmissionUncertain(true);
      setError('Could not verify receipt. Retry the same draft.');
    }
    finally { submitting.current = false; setBusy(false); }
  }

  return (
    <div className="calmer-request-panel">
      <p className="calmer-preview-notice">{realIntakeOpen ? <><strong>Request a visit.</strong> {operationalIntakeOpen ? "Abe reviews requests before booking." : "Abe will reply by email to confirm the details."} No appointment or payment is created here.</>
        : testSubmissionEnabled ? <><strong>Local database test only.</strong> Use fictional details and an email ending in .invalid. No messages or charges.</> : <><strong>{CALMER_BOOKING_COMING_SOON}</strong> In the meantime, try the estimate. Nothing is sent, saved or charged.</>}</p>
      <form ref={form} onSubmit={event => { event.preventDefault(); showReview(); }} className="calmer-request-form" aria-label={realIntakeOpen ? "Request a visit" : "Preview visit request"}>
        <fieldset disabled={busy || receipt !== null || submissionUncertain}>
          <legend>1. What would you like to accomplish?</legend>
          <p>Choose any categories, or leave them unselected. If there’s a deadline or a task you want done first, tell us below.</p>
          <div className="calmer-choice-grid">
            {CALMER_OUTCOMES.map(outcome => (
              <label key={outcome.id} className="calmer-duration-option">
                <input type="checkbox" checked={draft.categories.includes(outcome.id)} onChange={() => toggle(outcome.id)} />
                <span>{outcome.name}</span>
              </label>
            ))}
          </div>
          <label htmlFor="quote-goals">Your goals or tasks</label>
          <textarea id="quote-goals" rows={4} required minLength={3} maxLength={1000} value={draft.goals} onChange={event => change("goals", event.target.value)} placeholder="Example: organize a closet and set up my printer." />
          <label htmlFor="quote-participation">How would you like to work?</label>
          <select id="quote-participation" value={draft.participation} onChange={event => change("participation", event.target.value)}><option>Flexible</option><option>Work together</option><option>Delegate agreed tasks</option></select>
        </fieldset>
        <fieldset disabled={busy || receipt !== null || submissionUncertain}>
          <legend>2. How much time would you like to start with?</legend>
          <p>{legacyTest ? LEGACY_CALMER_RATE_MESSAGE : CALMER_RATE_MESSAGE}</p>
          {legacyTest ? <>
          <div className="calmer-quick-times">
            {[60, 120, 240, 480].map(minutes => <button className="calmer-duration-option" key={minutes} type="button" aria-pressed={draft.minutes === minutes} onClick={() => change("minutes", minutes)}>{minutes / 60} {minutes === 60 ? "hour" : "hours"}</button>)}
          </div>
          <label htmlFor="quote-duration">Adjust your starting time: {duration}</label>
          <input id="quote-duration" type="range" min={60} max={CALMER_RATES.maxHours * 60} step={1} value={draft.minutes} aria-valuetext={duration} onChange={event => change("minutes", Number(event.target.value))} />
          <div className="calmer-estimate-total" aria-live="polite"><span>Estimated labor</span><strong>{estimate === null ? "Unavailable" : money(estimate)}</strong></div>
          </> : <MeteredVisitEstimate id="quote-estimate" work={draft.minutes} travel={travel}
            onWork={minutes => change("minutes", minutes)} onTravel={minutes => { setTravel(minutes); setReview(false); }} />}
          <p>A rough estimate is fine. If you want more time and we both agree, we can keep going if the schedule allows. Materials and agreed expenses are separate.</p>
        </fieldset>
        <fieldset disabled={busy || receipt !== null || submissionUncertain}>
          <legend>3. Preferred visit</legend>
          {repeatVisit && <p id="repeat-visit-note"><strong>Plan another visit.</strong> Pick a preferred date and time, then tell us what you need. This is a fresh request, not a confirmed booking.</p>}
          <div className="calmer-choice-grid">
            <div><label htmlFor={visitRequestScheduleId}>Preferred date (optional)</label><input id={visitRequestScheduleId} aria-describedby={repeatVisit ? "repeat-visit-note" : undefined} className="scroll-mt-28" type="date" value={draft.date} onChange={event => { change("date", event.target.value); change("preferredTime", ""); }} /></div>
            <div><label htmlFor="quote-block">Preferred time</label><select id="quote-block" value={draft.block} onChange={event => change("block", event.target.value)}><option>Flexible</option><option>Morning</option><option>Afternoon</option><option>Full day</option></select></div>
            {operationalIntakeOpen && draft.date && <div><label htmlFor="quote-exact-time">Specific time, if you have one (Eastern)</label>
              <input id="quote-exact-time" type="time" value={draft.preferredTime} onChange={event => change("preferredTime", event.target.value)} />
            </div>}
            <div><label htmlFor="quote-zip">Service ZIP code</label><input id="quote-zip" inputMode="numeric" pattern="[0-9]{5}" maxLength={5} required value={draft.zip} onChange={event => change("zip", event.target.value)} placeholder="34442" /></div>
          </div>
          {collectOperationalContact && <div>
            <label htmlFor="quote-service-address">Street address for the visit</label>
            <input id="quote-service-address" autoComplete="address-line1" required minLength={3} maxLength={200} value={draft.serviceAddress}
              onChange={event => change("serviceAddress", event.target.value)} />
          </div>}
          {testSubmissionEnabled && !requestOnlyRehearsal && !realIntakeOpen && <div><label htmlFor="quote-service-address">Fictional service address (optional)</label><input id="quote-service-address" maxLength={200} value={draft.serviceAddress} onChange={event => change("serviceAddress", event.target.value)} placeholder="123 Sample Lane" /></div>}
          {showHelperPreference && <div>
            <label htmlFor="quote-helper">Preferred helper (optional)</label>
            <select id="quote-helper" aria-describedby="quote-helper-note" value={helperPreference} onChange={event => {
              const option = event.target.value;
              if (isVisitHelperPreference(option)) { setHelperPreference(option); setReview(false); }
            }}>
              {visitHelperPreferences.map(helper => <option key={helper}>{helper}</option>)}
            </select>
            <p id="quote-helper-note">{showFictionalHelper ? 'Preview only. This choice isn’t sent or saved. ' : ''}
              A preference doesn’t guarantee a helper or change your estimate.</p>
            {showFictionalHelper && <FictionalVisitHelperProfiles />}
          </div>}
          <p>We plan to serve Citrus County. Dates and time blocks are preferences. We confirm an agreed time after checking daylight and travel between visits.</p>
        </fieldset>
        <fieldset disabled={busy || receipt !== null || submissionUncertain}>
          <legend>4. {realIntakeOpen ? "Contact details" : "Example contact details"}</legend>
          <p>{collectOperationalContact ? "Use an email you check regularly for updates about this visit. Don’t enter payment details."
            : realIntakeOpen ? "Enter the email where Abe should reply. Don’t include a street address, phone number, or payment details."
            : requestOnlyRehearsal ? "A name, email and ZIP are enough to ask about a visit. Use fictional details here. Don’t include your street address or phone number." : "Use sample contact details for this estimate. Please don’t enter personal or payment information."}</p>
          <div className="calmer-choice-grid">
            <div><label htmlFor="quote-name">Name</label><input id="quote-name" required maxLength={100} value={draft.name} onChange={event => change("name", event.target.value)} placeholder="Example Customer" /></div>
            <div><label htmlFor="quote-email">Email</label><input id="quote-email" type="email" required maxLength={254} value={draft.email} onChange={event => change("email", event.target.value)} placeholder={testSubmissionEnabled && !realIntakeOpen ? "example@example.invalid" : "example@example.com"} /></div>
          </div>
          {collectOperationalContact && <>
            <div><label htmlFor="quote-phone">Phone number (optional)</label><input id="quote-phone" type="tel" autoComplete="tel"
              required={draft.smsConsent} maxLength={30} value={draft.phone} onChange={event => change("phone", event.target.value)} /></div>
            <label><input type="checkbox" checked={draft.smsConsent} onChange={event => change("smsConsent", event.target.checked)} />
              <span> It’s OK to text this number about this visit (optional).</span>
            </label>
            <p>Visit updates are sent by email.</p>
          </>}
        </fieldset>
        {!review && error && <p role="alert">{error}</p>}
        <p>{CALMER_SCOPE_MESSAGE} Every visit requires scope and price agreement.</p>
        <div className="pf-actions"><button type="submit" className="pf-button pf-button--green" disabled={busy || receipt !== null || submissionUncertain}>Review quote request</button><button type="button" className="pf-text-link" disabled={busy || submissionUncertain} onClick={() => { setHelperPreference(defaultVisitHelperPreference); setDraft(previewDraft); setTravel(visitEstimateSettings.defaultTravelMinutes); setReview(false); setReceipt(null); setError(""); requestKey.current = null; }}>Clear draft</button></div>
      </form>
      <section className="calmer-request-review" aria-labelledby="quote-review-heading" hidden={!review}>
        <h3 id="quote-review-heading" ref={reviewHeading} tabIndex={-1}>5. Review your draft</h3>
        <dl>
          <dt>Categories</dt><dd>{CALMER_OUTCOMES.filter(outcome => draft.categories.includes(outcome.id)).map(outcome => outcome.name).join(", ") || "No category selected"}</dd>
          <dt>Goals</dt><dd className="whitespace-pre-wrap break-words">{draft.goals}</dd>
          <dt>Participation</dt><dd>{draft.participation}</dd>
          {showHelperPreference && <><dt>{showFictionalHelper ? "Helper preference (preview only)" : "Helper preference"}</dt><dd>{helperPreference}</dd></>}
          {metered ? <>
            <dt>Example travel</dt><dd>{travel} min · {money(metered.travelCents)}</dd>
            <dt>Estimated work</dt><dd>{draft.minutes} min · {money(metered.workCents)}</dd>
            <dt>{meteredTestSubmission || realIntakeOpen ? "Example total" : "Estimated total"}</dt><dd>{money(metered.totalCents)}</dd>
          </> : <><dt>Time and labor estimate</dt><dd>{duration} · {estimate === null ? "Unavailable" : money(estimate)}</dd></>}
          <dt>Preferred visit</dt><dd>{draft.date || "Flexible date"} · {operationalIntakeOpen && draft.date && draft.preferredTime ? draft.preferredTime + " Eastern" : draft.block} · ZIP {draft.zip}</dd>
          {collectOperationalContact && <><dt>Visit address</dt><dd className="break-words">{draft.serviceAddress.trim()}</dd>
            <dt>Texting permission</dt><dd>{draft.smsConsent ? "Yes, for this visit only" : "No"}</dd></>}
          <dt>{realIntakeOpen ? "Contact" : "Example contact"}</dt><dd className="break-words">{draft.name} · {draft.email}{draft.phone ? " · " + draft.phone : ""}</dd>
        </dl>
        {realIntakeOpen ? <>
          {receipt ? <div role="status"><strong>Request received. You’re not booked yet.</strong>
            <p>{operationalIntakeOpen ? "Nothing was booked or charged. Keep this reference for your records." : "Abe will follow up by email. No payment was taken."}</p>
            {operationalIntakeOpen && (receipt.confirmationEmailScheduled
              ? <p>Check your email for a private status link. It may take a few minutes.</p>
              : <p>We haven’t confirmed a status email. There’s no need to send another request.</p>)}
            <p>Reference: {receipt.reference}</p>
          </div> : <button type="button" className="pf-button pf-button--green" disabled={busy} onClick={submitRequest}>
            {busy ? "Sending…" : submissionUncertain ? "Retry original request" : "Send visit request"}
          </button>}
          {error && <p role="alert">{error}{submissionUncertain ? " Retry this exact request before making changes." : ""}</p>}
        </> : testSubmissionEnabled ? <><p>Test request only. No real confirmation, email, text or charge will be created.</p>{receipt ? <div role="status"><strong>{requestOnlyRehearsal ? "Test request received. You’re not booked yet." : "Test request saved."}</strong>{requestOnlyRehearsal && <p>For the pilot, Abe reviews each request and follows up personally. This rehearsal sends no email.</p>}<p>Reference: {receipt.reference}</p><p>{meteredTestSubmission ? <>On-site estimate saved: {money(receipt.estimatedLaborCents ?? 0)}. Travel and the final quote are not confirmed.</> : <>Server estimate: {money(receipt.estimatedLaborCents ?? 0)}. Not confirmed.</>}</p>{receipt.trackingPath && <a href={receipt.trackingPath}>Open private test status link</a>}{receipt.simulatedClaimPath && <p><a href={receipt.simulatedClaimPath}>Open link from simulated invitation</a></p>}</div> : <button type="button" className="pf-button pf-button--green" disabled={busy} onClick={submitRequest}>{busy ? "Saving..." : "Save fictional test request"}</button>}{error && <p role="alert">{error}</p>}</> : <p><strong>Preview only.</strong> This request has not been submitted. No confirmation, email, appointment or charge has been created.</p>}
        <button type="button" className="pf-button pf-button--green" disabled={busy || receipt !== null || submissionUncertain} onClick={() => { setReview(false); form.current?.querySelector("textarea")?.focus(); }}>Edit request</button>
      </section>
    </div>
  );
}
