import { NextResponse, after } from 'next/server';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import { operationalVisitContactRequestSchema, operationalVisitRequestSchema } from '@/lib/visit-request';
import { isOperationalVisitHelperPreferenceEnabled } from '@/lib/operational-visit-helper-preference';
import { isOperationalVisitContactEnabled } from '@/lib/operational-visit-contact-settings';
import { operationalCustomerIntakeNoticeSettings } from '@/lib/operational-customer-intake-notice-settings';
import { operationalOwnerIntakeAlertSettings } from '@/lib/operational-owner-intake-alert-settings';
import { saveOperationalVisitRequest } from '@/lib/visit-request-persistence';
import { matchesVisitRequestPilotOrigin, pilotServiceAreaDecision, operationalVisitIntakeSettings } from '@/lib/visit-request-pilot';

export const dynamic = 'force-dynamic';
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });

export async function POST(request: Request) {
  const settings = operationalVisitIntakeSettings();
  if (!settings) return respond({ error: 'Online requests are not open yet.' }, 503);
  if (!matchesVisitRequestPilotOrigin(request, settings.origin)) return respond({ error: 'Invalid request origin.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') {
    return respond({ error: 'Invalid request format.' }, 415);
  }
  try {
    // A shared ceiling avoids trusting caller-controlled identifiers. No
    // in-memory fallbacks on the deployed intake; close if its quota fails.
    const quota = await checkRateLimit('calmer-operational-intake', RATE_LIMITS.API_GENERAL, 'CALMER operational intake', { denyWhenUnavailable: true });
    if (quota.unavailable) return respond({ error: 'Requests are temporarily unavailable. Retry the same draft shortly.' }, 503);
    if (!quota.allowed) return respond({ error: 'Too many requests. Try again shortly.' }, 429);
    const body = await readBoundedVisitJson(request, 8192);
    if (!body.ok) return respond({ error: body.error }, body.status);
    const schema = isOperationalVisitContactEnabled() ? operationalVisitContactRequestSchema : operationalVisitRequestSchema;
    const parsed = schema.safeParse(body.data);
    if (!parsed.success || (parsed.data.providerPreference && !isOperationalVisitHelperPreferenceEnabled())) return respond({ error: 'Check your request details and try again.' }, 400);
    const area = pilotServiceAreaDecision(parsed.data.zip);
    if (area === 'unavailable') return respond({ error: 'Requests are temporarily unavailable. Retry the same draft shortly.' }, 503);
    // Outside the usual area is a request for owner review, not a booking.
    // The separate request-only pilot retains its stricter coverage rule.
    const saved = await saveOperationalVisitRequest(parsed.data);
    if ('error' in saved) return respond({ error: saved.error }, saved.status);
    // An alert is a separate, best-effort handoff. Never make a successfully
    // saved request look failed, and don't let an intake retry resend mail.
    if (saved.status === 201 && saved.id === parsed.data.requestId && operationalOwnerIntakeAlertSettings()) {
      try {
        after(async () => {
          try {
            const { dispatchOperationalOwnerIntakeAlert } = await import('@/lib/operational-owner-intake-alert');
            if (await dispatchOperationalOwnerIntakeAlert(saved.id) === 'needs_review') {
              console.warn('Owner request alert needs review.');
            }
          } catch {
            console.warn('Owner request alert unavailable.');
          }
        });
      } catch {
        console.warn('Owner request alert could not be scheduled.');
      }
    }
    let confirmationEmailScheduled = false;
    if (saved.status === 201 && saved.id === parsed.data.requestId
      && !parsed.data.email.trim().toLowerCase().endsWith('.invalid') && operationalCustomerIntakeNoticeSettings()) {
      try {
        after(async () => {
          try {
            const { dispatchOperationalCustomerIntakeNotice } = await import('@/lib/operational-customer-intake-notice');
            if (await dispatchOperationalCustomerIntakeNotice(saved.id) === 'needs_review') {
              console.warn('Customer request confirmation needs review.');
            }
          } catch {
            console.warn('Customer request confirmation unavailable.');
          }
        });
        confirmationEmailScheduled = true;
      } catch {
        console.warn('Customer request confirmation could not be scheduled.');
      }
    }
    // Scheduling only records that this response registered a background
    // attempt. Do not imply provider acceptance or reveal tracking tokens.
    return respond({ reference: saved.id, status: 'received', appointmentConfirmed: false,
      ...(confirmationEmailScheduled ? { confirmationEmailScheduled: true } : {}) }, saved.status);
  } catch {
    return respond({ error: 'Could not verify request. Retry the same draft.' }, 503);
  }
}
