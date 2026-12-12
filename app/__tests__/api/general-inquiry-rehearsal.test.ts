import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { POST } from '@/app/api/contact/inquiry/route';

const origin = 'http://127.0.0.1:3000';
const fixture = { name: 'Fictional Customer', email: 'asked@example.invalid', question: 'Can I ask about a visit?' };
const request = (body: unknown = fixture, url = origin, source = origin, contentType = 'application/json') => new Request(url + '/api/contact/inquiry', {
  method: 'POST',
  headers: { origin: source, 'Content-Type': contentType },
  body: JSON.stringify(body),
});

beforeEach(() => {
  for (const [name, value] of Object.entries({
    CALMER_GENERAL_INQUIRY_REHEARSAL_ENABLED: 'true', ENV_TARGET: 'local', VERCEL: undefined, VERCEL_ENV: undefined,
    OFFLINE_ASSEMBLY_PROOF: 'true', SKIP_EMAILS: 'true', TRANSACTIONAL_RESEND_PROVIDER: 'disabled',
    STRIPE_INVOICE_PROVIDER: 'disabled', NEXT_PUBLIC_SITE_URL: origin,
  })) vi.stubEnv(name, value);
});
afterEach(() => vi.unstubAllEnvs());

it('validates a fictional inquiry without storing, sending or returning its contents', async () => {
  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ outcome: 'inquiry_simulated', saved: false, sent: false, booked: false });
});

it('rejects real email, booking or legacy fields, non-JSON submit, and oversized bodies', async () => {
  expect((await POST(request({ ...fixture, email: 'asked@example.com' }))).status).toBe(400);
  expect((await POST(request({ ...fixture, preferredTime: '10:00', offer: 'website-fix' }))).status).toBe(400);
  expect((await POST(request({ ...fixture, question: ' ' }))).status).toBe(400);
  expect((await POST(request(fixture, origin, origin, 'application/x-www-form-urlencoded'))).status).toBe(415);
  expect((await POST(request({ ...fixture, question: 'x'.repeat(10_000) }))).status).toBe(413);
});

it('fails closed for cross-origin requests, disabled rehearsals, or hosted settings', async () => {
  expect((await POST(request(fixture, origin, 'https://other.example'))).status).toBe(404);
  vi.stubEnv('CALMER_GENERAL_INQUIRY_REHEARSAL_ENABLED', undefined);
  expect((await POST(request())).status).toBe(404);
  vi.stubEnv('CALMER_GENERAL_INQUIRY_REHEARSAL_ENABLED', 'true');
  vi.stubEnv('VERCEL_ENV', 'preview');
  expect((await POST(request())).status).toBe(404);
  vi.stubEnv('VERCEL_ENV', undefined);
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://hosted.example');
  expect((await POST(request(fixture, 'https://hosted.example', 'https://hosted.example'))).status).toBe(404);
});
