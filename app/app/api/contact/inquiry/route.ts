import { z } from 'zod';
import { generalInquiryRehearsalOrigin } from '@/lib/general-inquiry-rehearsal';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';

const inquiry = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().max(254).toLowerCase().pipe(z.email()).refine(value => value.endsWith('.invalid')),
  question: z.string().trim().min(1).max(1000),
}).strict();

const respond = (body: object, status: number) => Response.json(body, { status, headers: {
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });

export async function POST(request: Request) {
  const origin = generalInquiryRehearsalOrigin();
  if (!origin || !matchesVisitRequestPilotOrigin(request, origin)) return respond({ error: 'Not available.' }, 404);
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') {
    return respond({ error: 'Use the inquiry form to try again.' }, 415);
  }
  const body = await readBoundedVisitJson(request, 8192);
  if (!body.ok) return respond({ error: body.error }, body.status);
  if (!inquiry.safeParse(body.data).success) {
    return respond({ error: 'Enter a fictional name, a fictional email ending in .invalid, and a question.' }, 400);
  }
  // No persistence, email, provider adapter or legacy project intake in this rehearsal.
  return respond({ outcome: 'inquiry_simulated', saved: false, sent: false, booked: false }, 200);
}
