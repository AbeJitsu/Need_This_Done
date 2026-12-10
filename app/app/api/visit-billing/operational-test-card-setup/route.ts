import { isDeepStrictEqual } from 'node:util';
import { NextResponse } from 'next/server';
import { verifyAuth } from '@/lib/api-auth';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalTestCardBrowserSettings, operationalTestCardFixture } from '@/lib/operational-test-card-browser-settings';
import { operationalVisitMode, verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import {
  operationalVisitTestCardSetupKey,
  operationalVisitTestCardSetupMarker,
  saveOperationalVisitTestCardEvidence,
} from '@/lib/operational-visit-test-card-evidence-store';
import { compareAndSaveLocalOperationalTestCardEvidence } from '@/lib/operational-visit-test-card-local-store';
import { prepareOperationalVisitTestCardSetup, verifyOperationalVisitTestCardSetup } from '@/lib/operational-visit-test-card-setup';
import { receiptRow } from '@/lib/operational-visit-receipt';
import {
  evaluateOperationalVisitTestCheckout,
  operationalVisitTestCheckoutAttemptKey,
  operationalVisitTestCheckoutKey,
  projectOperationalVisitTestSettlement,
} from '@/lib/operational-visit-test-settlement';
import { getSupabaseAdmin } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Local test card setup unavailable.' }, 404);
const conflict = () => respond({ error: 'Test card setup could not be verified for the saved visit.' }, 409);
const project = (setup: 'not_verified' | 'test_setup_verified') => respond({ setup, payment: 'not_collected' });
const savedFields = 'id,user_id,email,updated_at,visit_scheduled_start,visit_scheduled_end,visit_change_request,intake_context';

async function handle(request: Request, write: boolean) {
  const settings = operationalTestCardBrowserSettings();
  if (!settings) return unavailable();
  try {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    const checkoutStep = request.headers.get('x-calmer-local-checkout-step');
    const fetchSite = request.headers.get('sec-fetch-site');
    if (url.origin !== settings.origin || url.search
      || (fetchSite !== null && fetchSite !== 'same-origin' && (write || fetchSite !== 'none'))
      || (write ? origin !== settings.origin : origin !== null && origin !== settings.origin)) return unavailable();
    if (write && request.body !== null) return respond({ error: 'Request body must be empty.' }, 400);
    const auth = await verifyAuth();
    if (auth.error || auth.user.id !== settings.userId) return unavailable();
    const email = verifiedOperationalVisitEmail(auth.user);
    if (!email) return unavailable();

    const readPinnedRow = async () => {
      const rowResult = await withTimeout(Promise.resolve(getSupabaseAdmin().from('projects')
        .select(savedFields).eq('id', settings.visitId).eq('user_id', settings.userId).eq('email', email)
        .eq('service', 'visit-request').eq('status', 'submitted')
        .eq('intake_context->>requestMode', operationalVisitMode).maybeSingle()),
      TIMEOUT_LIMITS.DATABASE, 'Read local test card fixture');
      if (rowResult.error) throw new Error('Local fixture read failed');
      const row = rowResult.data;
      return row && row.id === settings.visitId && row.user_id === settings.userId && row.email === email ? row : null;
    };
    const row = await readPinnedRow();
    if (!row) return unavailable();

    // The original setup plan must reject a started or completed clock.
    // After checkout, use the separate saved receipt and setup bindings instead.
    if (row.intake_context?.workflow?.state === 'completed') {
      const saved = receiptRow.safeParse(row);
      if (!saved.success) return conflict();
      const now = Date.now();
      const settlement = projectOperationalVisitTestSettlement(saved.data, settings.ownerId, now);
      if (settlement.outcome === 'nothing_due' || settlement.outcome === 'no_answer') {
        // A stale checkout click is a no-op, but can't conceal contradictory saved evidence.
        if ([operationalVisitTestCheckoutKey, operationalVisitTestCheckoutAttemptKey]
          .some(key => Object.prototype.hasOwnProperty.call(saved.data.intake_context, key))) return conflict();
        return respond({ checkout: settlement.outcome, payment: settlement.payment });
      }
      if (write && checkoutStep !== 'stage' && checkoutStep !== 'verify') return respond({ error: 'Choose a test checkout step.' }, 400);
      let result = evaluateOperationalVisitTestCheckout(saved.data, settings.ownerId, now,
        !write ? 'read' : checkoutStep === 'stage' ? 'stage' : 'verify');
      if (!result) return conflict();
      if (result.nextContext) {
        const next = result.nextContext;
        const evidenceKey = checkoutStep === 'stage' ? operationalVisitTestCheckoutAttemptKey : operationalVisitTestCheckoutKey;
        const updated = await compareAndSaveLocalOperationalTestCardEvidence(saved.data, next);
        // A lost compare-and-save may mean an identical browser request won.
        // Re-read once with the same identity predicates; never retry the write.
        const persisted = receiptRow.safeParse(updated ?? await readPinnedRow());
        if (!persisted.success || persisted.data.id !== saved.data.id || persisted.data.user_id !== saved.data.user_id
          || persisted.data.email !== saved.data.email || persisted.data.visit_scheduled_start !== saved.data.visit_scheduled_start
          || persisted.data.visit_scheduled_end !== saved.data.visit_scheduled_end
          || (updated == null
            ? !isDeepStrictEqual(persisted.data.intake_context[evidenceKey], next[evidenceKey])
            : !isDeepStrictEqual(persisted.data.intake_context, next))) return conflict();
        result = evaluateOperationalVisitTestCheckout(persisted.data, settings.ownerId, now, 'read');
        if (!result || result.checkout === 'not_rehearsed'
          || (checkoutStep === 'verify' && result.checkout !== 'simulated_checkout_verified')) return conflict();
      }
      return respond({ setup: 'test_setup_verified', payment: 'not_collected',
        checkout: result.checkout, totalCents: result.totalCents });
    }

    if (checkoutStep !== null) return conflict();

    // Only the server synthesizes these values. They model verified setup for
    // this one offline fixture and are never returned, stored, or sent anywhere.
    const input = { row, user: auth.user, ownerId: settings.ownerId,
      customerId: operationalTestCardFixture.customerId, siteUrl: settings.origin, now: Date.now() };
    const plan = prepareOperationalVisitTestCardSetup(input);
    if (!plan) return unavailable();
    const sessionId = operationalTestCardFixture.setupSessionId;
    const intentId = operationalTestCardFixture.setupIntentId;
    const { metadata } = plan.parameters;
    const evidence = {
      session: { id: sessionId, object: 'checkout.session', livemode: false, status: 'complete', mode: 'setup',
        payment_status: 'no_payment_required', payment_intent: null, client_reference_id: settings.visitId,
        customer: input.customerId, setup_intent: intentId, metadata },
      intent: { id: intentId, object: 'setup_intent', livemode: false, status: 'succeeded', customer: input.customerId,
        payment_method: operationalTestCardFixture.paymentMethodId, usage: 'off_session', metadata },
    };
    if (write) {
      const result = await saveOperationalVisitTestCardEvidence(input, sessionId, evidence,
        compareAndSaveLocalOperationalTestCardEvidence);
      return result.outcome === 'verified' ? project('test_setup_verified') : conflict();
    }

    if (!Object.prototype.hasOwnProperty.call(row.intake_context, operationalVisitTestCardSetupKey)) return project('not_verified');
    const saved = operationalVisitTestCardSetupMarker.safeParse(row.intake_context[operationalVisitTestCardSetupKey]);
    const expected = verifyOperationalVisitTestCardSetup(input, sessionId, evidence);
    return saved.success && expected && isDeepStrictEqual(saved.data, expected) ? project('test_setup_verified') : conflict();
  } catch {
    return respond({ error: 'Could not read local test card setup.' }, 503);
  }
}

export async function GET(request: Request) {
  return handle(request, false);
}

export async function POST(request: Request) {
  return handle(request, true);
}
