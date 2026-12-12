import { z } from 'zod';
import { generalInquiryRehearsalOrigin } from '@/lib/general-inquiry-rehearsal';
import { generalInquiryFields, generalInquiryInput, generalInquirySettings, saveGeneralInquiry } from '@/lib/general-inquiries';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';

const rehearsalInput = z.object({
  ...generalInquiryFields, email: generalInquiryFields.email.refine(value => value.endsWith('.invalid')),
}).strict();

const respond = (body: object, status: number) => Response.json(body, { status, headers: {
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });

export async function POST(request: Request) {
  const rehearsal = generalInquiryRehearsalOrigin();
  const settings = rehearsal ? null : generalInquirySettings();
  const origin = rehearsal || settings?.origin;
  if (!origin || !matchesVisitRequestPilotOrigin(request, origin)) return respond({ error: 'Not available.' }, 404);
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') {
    return respond({ error: 'Use the inquiry form to try again.' }, 415);
  }
  const body = await readBoundedVisitJson(request, 8192);
  if (!body.ok) return respond({ error: body.error }, body.status);
  if (rehearsal) {
    if (!rehearsalInput.safeParse(body.data).success) {
      return respond({ error: 'Enter a fictional name, a fictional email ending in .invalid, and a question.' }, 400);
    }
    return respond({ outcome: 'inquiry_simulated', saved: false, sent: false, booked: false }, 200);
  }
  const parsed = generalInquiryInput.safeParse(body.data);
  if (!parsed.success || parsed.data.email.endsWith('.invalid')) return respond({ error: 'Check your name, email, and question.' }, 400);
  try {
    const { checkRateLimit, RATE_LIMITS } = await import('@/lib/rate-limit');
    const quota = await checkRateLimit('general-inquiry', RATE_LIMITS.API_GENERAL, 'general inquiry', { denyWhenUnavailable: true });
    if (quota.unavailable) return respond({ error: 'Could not verify receipt. Retry the original inquiry.' }, 503);
    if (!quota.allowed) return respond({ error: 'Too many requests. Try again shortly.' }, 429);
    const result = await saveGeneralInquiry(parsed.data);
    if (result === 'unverified') return respond({ error: 'Could not verify receipt. Retry the original inquiry.' }, 503);
    if (result === 'conflict') return respond({ error: 'This inquiry reference is already in use.' }, 409);
    return respond({ outcome: 'inquiry_received', reference: parsed.data.reference, saved: true, sent: false, booked: false },
      result === 'saved' ? 201 : 200);
  } catch { return respond({ error: 'Could not verify receipt. Retry the original inquiry.' }, 503); }
}
