import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

export const trackingInputSchema = z.object({ reference: z.string().uuid(), token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict();
const trackingRecordSchema = z.object({ digest: z.string().regex(/^[a-f0-9]{64}$/), expiresAt: z.string() });
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const visitClaimDigest = (token: string) => hash('visit-account-claim:v1:' + token);
export function issueTestVisitClaim(now: Date = new Date()) {
  const token = randomBytes(32).toString('base64url');
  return { token, digest: visitClaimDigest(token), expiresAt: new Date(now.getTime() + 30 * 60 * 1000).toISOString() };
}
export function issueTestTracking(now: Date = new Date()) {
  const token = randomBytes(32).toString('base64url');
  return { token, record: { digest: hash(token), expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString() } };
}
export function validTracking(record: unknown, token: string, now = Date.now()): boolean {
  const parsed = trackingRecordSchema.safeParse(record);
  if (!parsed.success || !(Date.parse(parsed.data.expiresAt) > now)) return false;
  return timingSafeEqual(Buffer.from(parsed.data.digest, 'hex'), Buffer.from(hash(token), 'hex'));
}

export function activeVisitTracking(value: unknown, now = Date.now()) {
  const record = trackingRecordSchema.safeParse(value);
  return record.success && Date.parse(record.data.expiresAt) > now;
}

export function verifiedVisitTrackingEmail(user: { email?: string; email_confirmed_at?: string; is_anonymous?: boolean }) {
  const email = user.email?.toLowerCase();
  return email?.endsWith('.invalid') && user.email_confirmed_at && !user.is_anonymous ? email : null;
}
// For a future notice, build a status-only URL only from an existing verified
// capability on the same saved visit. Do not accept claim or arrival tokens.
// The raw token is used to form the fragment; it is not returned separately.
export function verifiedVisitStatusPath(saved: { reference: unknown; tracking: unknown; arrivalTracking?: unknown },
  token: unknown, now = Date.now()) {
  const input = trackingInputSchema.safeParse({ reference: saved.reference, token });
  if (!input.success || !Number.isFinite(now) || !validTracking(saved.tracking, input.data.token, now)
    || validTracking(saved.arrivalTracking, input.data.token, now)) return null;
  return '/visit#' + input.data.reference + '.' + input.data.token;
}
