import { existingVisitRehearsalConfigIssues } from './existing-visit-rehearsal-profile.mjs';

// Pure data boundary for a future protected handler. No runtime route calls
// this module. Origin and preview pins do not replace deployment protection.
export const existingVisitRehearsalMode = 'existing_visit_rehearsal';
export const existingVisitRehearsalEmail = 'private-visit-rehearsal@example.invalid';

const operationRole = new Map([
  ['owner_read', 'owner'], ['propose', 'owner'], ['meter', 'owner'],
  ['customer_read', 'customer'], ['decide', 'customer'], ['consent', 'customer'],
  ['feedback', 'customer'], ['simulated_tip', 'customer'],
]);

/**
 * Identifiers and role come from server-verified auth. The row must come from
 * storage, never the request body. Adapters must select and update the fixed
 * row only, keep optimistic revision checks, and enforce workflow transitions.
 * @param {Record<string, string | undefined>} env
 * @param {{request: Request, operation: string, visitId: string,
 * session: { userId: string, isAdmin: boolean } | null,
 * row: { id: string, service: string, email: string, user_id: string,
 * intake_context: {requestMode?: string} | null } | null}} input
 */
export function permitsExistingVisitRehearsalAction(env, input) {
  if (existingVisitRehearsalConfigIssues(env).length) return false;
  const role = operationRole.get(input.operation);
  if (!role || !input.session || !input.row) return false;

  const origin = 'https://' + env.CALMER_EXISTING_REHEARSAL_PREVIEW_HOST;
  const method = input.operation.endsWith('_read') ? 'GET' : 'POST';
  const originHeader = input.request.headers.get('origin');
  const fetchSite = input.request.headers.get('sec-fetch-site');
  if (new URL(input.request.url).origin !== origin || input.request.method !== method
    || (originHeader === null ? method !== 'GET' : originHeader !== origin)
    || (fetchSite !== null && fetchSite !== 'same-origin' && fetchSite !== 'none')) return false;

  const id = env.CALMER_EXISTING_REHEARSAL_VISIT_ID;
  const customer = env.CALMER_EXISTING_REHEARSAL_CUSTOMER_ID;
  const row = input.row;
  if (input.visitId !== id || row.id !== id || row.service !== 'visit-request'
    || row.email !== existingVisitRehearsalEmail || row.user_id !== customer
    || row.intake_context?.requestMode !== existingVisitRehearsalMode) return false;

  return role === 'owner'
    ? input.session.isAdmin === true && input.session.userId === env.CALMER_EXISTING_REHEARSAL_OWNER_ID
    : input.session.isAdmin === false && input.session.userId === customer;
}
