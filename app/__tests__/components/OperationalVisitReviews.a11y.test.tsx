import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ operator: vi.fn(), from: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/operator-access', () => ({ requireOperator: mocks.operator }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND'); } }));

import VisitReviewsPage from '@/app/admin/operations/reviews/page';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';

const uid = (i: number) => '00000000-0000-4000-8000-00000000000' + i;
const submittedAt = '2026-12-09T17:00:00.000Z';
function row(i: number, review: object) {
  return { id: uid(i), review: { review, submittedAt }, feedback: { rating: 'happy', submittedAt } };
}
function mockDb(values: unknown[]) {
  const q = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: values }) };
  mocks.from.mockReturnValue(q);
  return q;
}

describe('private visit review queue', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    for (const [key, value] of Object.entries({
      ENV_TARGET: 'cloud', VERCEL_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
      NEXT_PUBLIC_SITE_URL: 'https://service.example', CALMER_REQUEST_PILOT_OWNER_ID: uid(1), REDIS_URL: 'redis://example.org',
      CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED: 'true',
      CALMER_OPERATIONAL_VISIT_OWNER_REVIEWS_ENABLED: 'true', SKIP_CACHE: 'false',
    })) vi.stubEnv(key, value);
    mocks.operator.mockResolvedValue({ id: uid(1) });
  });
  afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

  it('does not read data when disabled or when a different operator is signed in', async () => {
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_OWNER_REVIEWS_ENABLED', '');
    await expect(VisitReviewsPage()).rejects.toThrow('NOT_FOUND');
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_OWNER_REVIEWS_ENABLED', 'true');
    mocks.operator.mockResolvedValue({ id: uid(2) });
    await expect(VisitReviewsPage()).rejects.toThrow('NOT_FOUND');
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('only shows current explicit consent and hides private or malformed rows', async () => {
    const q = mockDb([
      row(1, { permission: 'anonymous', comment: 'The visit ran smoothly.' }),
      row(2, { permission: 'named', comment: 'Helped a lot.', displayName: 'Jamie' }),
      row(3, { permission: 'private', comment: 'Unshared comment.' }),
      row(4, { permission: 'anonymous', comment: 'Bad record.', displayName: 'Unexpected name' }),
    ]);
    render(await VisitReviewsPage());
    expect(screen.getByText('Anonymous')).toBeVisible();
    expect(screen.getByText('Jamie')).toBeVisible();
    expect(screen.queryByText('Unshared comment.')).toBeNull();
    expect(screen.queryByText('Bad record.')).toBeNull();
    expect(q.in).toHaveBeenCalledWith('intake_context->operationalVisitReview->review->>permission', ['named', 'anonymous']);
    expect(q.select.mock.calls[0][0]).not.toMatch(/email|phone|address/);
    expect(q.limit).toHaveBeenCalledWith(25);
  });
});
