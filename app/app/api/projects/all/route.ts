import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase';
import { verifyAdmin } from '@/lib/api-auth';
import { handleApiError } from '@/lib/api-errors';
import { cache, CACHE_KEYS, CACHE_TTL } from '@/lib/cache';
import { operationalVisitMode } from '@/lib/operational-visit-access';

export const dynamic = 'force-dynamic';

// ============================================================================
// All Projects API Route - /api/projects/all (Admin Only)
// ============================================================================
// GET: Returns all projects with optional filtering.
// Requires authentication and admin privileges.

export async function GET(request: NextRequest) {
  try {
    // ========================================================================
    // Verify Admin Access
    // ========================================================================

    const authResult = await verifyAdmin();
    if (authResult.error) return authResult.error;

    // ========================================================================
    // Parse Query Parameters
    // ========================================================================

    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status');
    const email = searchParams.get('email');

    // ========================================================================
    // Fetch Projects (with Caching)
    // ========================================================================
    // Cache status filters, but bypass cache for email searches (less common)
    // TTL: 60 seconds
    // Uses admin client to bypass RLS (user already verified as admin above)

    const supabaseAdmin = getSupabaseAdmin();

    // Build query
    let query = supabaseAdmin
      .from('projects')
      .select('*')
      // Ordinary visits have a separately pinned owner inbox; never include
      // their detailed records in the generic admin list or its cache.
      .or(`intake_context->>requestMode.is.null,intake_context->>requestMode.neq.${operationalVisitMode}`)
      .order('created_at', { ascending: false });

    if (status) {
      query = query.eq('status', status);
    }

    if (email) {
      // Email searches bypass cache - run query directly
      query = query.or(`email.ilike.%${email}%,name.ilike.%${email}%`);
      const { data: projects, error } = await query;

      if (error) {
        console.error('[Projects all] Supabase query error:', JSON.stringify(error));
        throw new Error(`Failed to load projects: ${error.message}`);
      }

      return NextResponse.json({
        projects: projects || [],
        count: (projects || []).length,
        cached: false,
        source: 'database',
      });
    }

    // Status-only queries use cache
    const cacheKey = CACHE_KEYS.adminProjects(status || undefined) + ':without-operational-visits';
    const result = await cache.wrap(
      cacheKey,
      async () => {
        const { data: projects, error } = await query;

        if (error) {
          console.error('[Projects all] Supabase query error:', JSON.stringify(error));
          throw new Error(`Failed to load projects: ${error.message}`);
        }

        return projects || [];
      },
      CACHE_TTL.MEDIUM
    );

    // ========================================================================
    // Success Response
    // ========================================================================

    return NextResponse.json({
      projects: result.data,
      count: result.data.length,
      cached: result.cached,
      source: result.source,
    });
  } catch (error) {
    return handleApiError(error, 'Projects all GET');
  }
}
