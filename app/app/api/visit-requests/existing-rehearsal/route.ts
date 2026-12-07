import { NextResponse } from 'next/server';
import { verifyAuth } from '@/lib/api-auth';
import { readProtectedVisitReceipt } from '@/lib/existing-visit-rehearsal-receipt';

export const dynamic = 'force-dynamic';

const privateResponse = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
export async function GET(request: Request) {
  const result = await readProtectedVisitReceipt(request, { authenticate: () => verifyAuth() });
  return privateResponse(result.body, result.status);
}
