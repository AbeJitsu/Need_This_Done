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
// A saved token must belong to exactly one purpose. If an inconsistent row
// reuses a digest across purposes, deny both, even if one record expired.
export function verifiedVisitTrackingScope(saved: { tracking: unknown; arrivalTracking?: unknown },
  token: string, now = Date.now()): 'status' | 'arrival' | null {
  if (!Number.isFinite(now)) return null;
  const status = validTracking(saved.tracking, token, now);
  const arrival = validTracking(saved.arrivalTracking, token, now);
  if (!status && !arrival) return null;
  const other = trackingRecordSchema.safeParse(status ? saved.arrivalTracking : saved.tracking);
  if (other.success && timingSafeEqual(Buffer.from(other.data.digest, 'hex'), Buffer.from(hash(token), 'hex'))) return null;
  return status ? 'status' : 'arrival';
}

// For a future notice, build a status-only URL only from an existing verified
// capability on the same saved visit. Do not accept claim or arrival tokens.
// The raw token is used to form the fragment; it is not returned separately.
export function verifiedVisitStatusPath(saved: { reference: unknown; tracking: unknown; arrivalTracking?: unknown },
  token: unknown, now = Date.now()) {
  return verifiedVisitTrackingPath(saved, token, 'status', now);
}

export function verifiedVisitTrackingPath(saved: { reference: unknown; tracking: unknown; arrivalTracking?: unknown },
  token: unknown, purpose: 'status' | 'arrival', now = Date.now()) {
  const input = trackingInputSchema.safeParse({ reference: saved.reference, token });
  if (!input.success || verifiedVisitTrackingScope(saved, input.data.token, now) !== purpose) return null;
  return '/visit#' + input.data.reference + '.' + input.data.token;
}

// Revoke both purposes together. Account claims, visit scope, and payment
// evidence are unrelated and remain intact.
export function revokeSavedVisitTracking(context: Record<string, unknown>, at: string) {
  const { tracking, arrivalTracking, ...remaining } = context;
  if ((tracking == null && arrivalTracking == null) || !z.iso.datetime().safeParse(at).success) return null;
  return { ...remaining, trackingRevokedAt: at };
}
