import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase';
import { visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { trackingInputSchema, validTracking } from '@/lib/visit-tracking';
import { workflowSchema } from '@/lib/visit-workflow';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';
const response = (body: object, status: number) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' } });
const unavailable = () => response({ error: 'This tracking link is unavailable.' }, 404);

export async function POST(request: NextRequest) {
  if (!visitRequestTestEnabled()) return unavailable();
  try {
    const limit = await checkRateLimit('local-visit-status-test', RATE_LIMITS.API_GENERAL, 'local visit status');
    if (!limit.allowed) return response({ error: 'Try again shortly.' }, 429);
    if (!request.headers.get('content-type')?.startsWith('application/json')) return unavailable();
    const raw = await request.text();
    if (raw.length > 1024) return unavailable();
    const input = trackingInputSchema.safeParse(JSON.parse(raw));
    if (!input.success) return unavailable();
    const row = await getSupabaseAdmin().from('projects').select('intake_context').eq('id', input.data.reference).eq('service', 'visit-request').maybeSingle();
    if (row.error || !row.data || row.data.intake_context?.kind !== 'visit_request' || !validTracking(row.data.intake_context?.tracking, input.data.token)) return unavailable();
    const workflow = workflowSchema.safeParse(row.data.intake_context.workflow);
    if (!workflow.success) return unavailable();
    // Fixed projection; never serialize the database record or token.
    return response({ status: workflow.data.state, testMode: true }, 200);
  } catch { return unavailable(); }
}
