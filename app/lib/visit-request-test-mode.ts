import 'server-only';

// This is deliberately not a hosted enable flag. A later approved release
// must replace the local-only gate after the full operational contract passes.
export function visitRequestTestEnabled(): boolean {
  return process.env.ENV_TARGET === 'local'
    && process.env.VISIT_REQUEST_TEST_MODE === 'true'
    && process.env.NEXT_PUBLIC_SUPABASE_URL === 'http://127.0.0.1:54321';
}
