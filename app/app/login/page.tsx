// ============================================================================
// Login Page - Server Component Wrapper
// ============================================================================
// This is a Server Component that marks the route as dynamic and imports
// the client-side login form. This pattern allows force-dynamic to work
// correctly while still using client-side features like useContext.

import LoginClient from './LoginClient';
import { visitLoginDestination } from '@/lib/visit-receipt-link';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Private Workspace Sign-In | NeedThisDone',
  description: 'Sign in to review your NeedThisDone requests, status, and results.',
  robots: { index: false, follow: false },
};

// Force dynamic rendering - prevents static prerendering
// This must be in a Server Component (no 'use client') to work
export const dynamic = 'force-dynamic';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const next = visitLoginDestination((await searchParams).next);
  const googleEnabled = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  return <main id="main-content"><LoginClient googleEnabled={googleEnabled} nextPath={next} /></main>;
}
