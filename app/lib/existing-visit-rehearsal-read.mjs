import { existingVisitRehearsalConfigIssues } from './existing-visit-rehearsal-profile.mjs';
import { matchesExistingVisitRehearsalOrigin, permitsExistingVisitRehearsalAction } from './existing-visit-rehearsal-guard.mjs';

/**
 * Read one private receipt, without accepting IDs or modes from the browser.
 * Callbacks are server-only. loadFixture may read only the configured row.
 * @param {Record<string, string | undefined>} env
 * @param {Request} request
 * @param {{
 *  getSession: (ownerId: string, customerId: string) => Promise<{userId: string,isAdmin: boolean}|null>,
 *  loadFixture: (visitId: string, customerId: string) => Promise<Parameters<typeof permitsExistingVisitRehearsalAction>[1]['row']>
 * }} deps
 */
export async function readExistingVisitRehearsalReceipt(env, request, deps) {
  const unavailable = { status: 404, body: { error: 'Rehearsal unavailable.' } };
  if (env.CALMER_EXISTING_REHEARSAL_READ_ENABLED !== 'true'
    || existingVisitRehearsalConfigIssues(env).length !== 0
    || !matchesExistingVisitRehearsalOrigin(env, request, 'GET')
    || new URL(request.url).search) return unavailable;

  const owner = env.CALMER_EXISTING_REHEARSAL_OWNER_ID ?? '';
  const customer = env.CALMER_EXISTING_REHEARSAL_CUSTOMER_ID ?? '';
  const visitId = env.CALMER_EXISTING_REHEARSAL_VISIT_ID ?? '';
  try {
    const session = await deps.getSession(owner, customer);
    if (!session) return unavailable;
    const operation = session.userId === owner && session.isAdmin === true ? 'owner_read'
      : session.userId === customer && session.isAdmin === false ? 'customer_read' : null;
    if (!operation) return unavailable;
    const row = await deps.loadFixture(visitId, customer);
    if (!permitsExistingVisitRehearsalAction(env, { request, operation, visitId, session, row })) {
      return unavailable;
    }
    return { status: 200, body: { reference: visitId, testMode: true } };
  } catch {
    return { status: 503, body: { error: 'Rehearsal could not be verified.' } };
  }
}
