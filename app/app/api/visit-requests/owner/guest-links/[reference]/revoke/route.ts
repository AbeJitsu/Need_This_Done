import { isDeepStrictEqual } from 'node:util';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { operationalGuestLinkRevocationSettings, readOwnerGuestLinkRevocation } from '@/lib/owner-operational-guest-link-revocation';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import { getSupabaseAdmin } from '@/lib/supabase';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';
import { revokeSavedVisitTracking } from '@/lib/visit-tracking';

export const dynamic = 'force-dynamic';

const input = z.object({ snapshot: z.string().regex(/^[a-f0-9]{64}$/), confirmRevocation: z.literal(true) }).strict();
const fields = 'id,user_id,email,updated_at,intake_context';
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Guest link controls unavailable.' }, 404);
const conflict = () => respond({ error: 'The visit or its guest links changed. Refresh before trying again.' }, 409);
const failed = () => respond({ error: 'Could not verify that the links were revoked.' }, 503);

export async function POST(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  const settings = operationalGuestLinkRevocationSettings();
  if (!settings || /[?#]/.test(request.url) || !matchesVisitRequestPilotOrigin(request, settings.origin)) return unavailable();
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return respond({ error: 'JSON is required.' }, 415);
  try {
    const reference = z.uuid().safeParse((await params).reference);
    if (!reference.success) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== settings.ownerId) return unavailable();
    const raw = await readBoundedVisitJson(request, 1024);
    if (!raw.ok) return respond({ error: raw.error }, raw.status);
    const requested = input.safeParse(raw.data);
    if (!requested.success) return respond({ error: 'Confirm turning off the current guest links.' }, 400);

    const db = getSupabaseAdmin();
    const projects = () => db.from('projects');
    const read = await withTimeout(Promise.resolve(projects().select(fields)
      .eq('id', reference.data).eq('service', 'visit-request').eq('status', 'submitted')
      .eq('intake_context->>requestMode', operationalVisitMode).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read the current guest links');
    if (read.error) return failed();
    const current = readOwnerGuestLinkRevocation(read.data, reference.data, settings.ownerId);
    if (!current || current.snapshot !== requested.data.snapshot) return conflict();

    const { row } = current;
    const at = new Date().toISOString();
    const intake = revokeSavedVisitTracking(row.intake_context, at);
    if (!intake || !isDeepStrictEqual(operationalGuestLinkRevocationSettings(), settings)) return conflict();
    // The full prior row binds scheduling, clock and billing state without
    // bumping the quote-bound revision (which would invalidate an active quote).
    let write = projects().update({ intake_context: intake, updated_at: at })
      .eq('id', row.id).eq('service', 'visit-request').eq('status', 'submitted')
      .eq('intake_context->>requestMode', operationalVisitMode).eq('email', row.email)
      .eq('updated_at', row.updated_at).eq('intake_context', JSON.stringify(row.intake_context));
    write = row.user_id === null ? write.is('user_id', null) : write.eq('user_id', row.user_id);
    const saved = await withTimeout(Promise.resolve(write.select(fields).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Revoke current guest links');
    if (saved.error) return failed();
    if (!saved.data || saved.data.id !== row.id || saved.data.user_id !== row.user_id || saved.data.email !== row.email
      || !isDeepStrictEqual(saved.data.intake_context, intake)) return conflict();
    return respond({ outcome: 'revoked' });
  } catch { return failed(); }
}
