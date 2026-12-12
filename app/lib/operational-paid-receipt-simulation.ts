import 'server-only';

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { localOperationalClockNoticeSettings } from '@/lib/operational-visit-clock';
import { closedOperationalVisitCheckoutScope } from '@/lib/operational-visit-booked-stripe-test-checkout';
import { receiptRow } from '@/lib/operational-visit-receipt';
import { readOrdinaryTestSettlementWitness } from '@/lib/ordinary-visit-test-settlement-status';
import type { DurableTransactionalEmail } from '@/lib/transactional-email-service';
import { testVisitEmailLinks } from '@/lib/visit-email-content';
import { prepareLedgerBackedVisitEmail } from '@/lib/visit-lifecycle-delivery';
import { visitTestCanSimulateEmail } from '@/lib/visit-notifications';

function settings() {
  return process.env.CALMER_PAID_RECEIPT_EMAIL_SIMULATION_ENABLED === 'true'
    && process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED === 'true'
    ? localOperationalClockNoticeSettings() : null;
}

type SavedFixture = {
  row: unknown;
  verifiedAccount: { id: string; email: string; emailConfirmed: boolean; anonymous: boolean };
  accountId: string;
  settlement: { attempt: unknown; operation: unknown; webhookReceipt: unknown };
};
type PreparationPorts = Parameters<typeof prepareLedgerBackedVisitEmail>;
type Outcomes = 'simulated' | 'already_simulated' | 'disabled' | 'needs_review';

/**
 * Injectable offline handoff only. Production signed-settlement read settings
 * deliberately cannot enable fake mail, and no HTTP route calls this function.
 * The fixture must supply independent, already-recorded attempt, settlement
 * operation and processed signature receipt; never browser input.
 * The injected fake publisher must deduplicate by the existing operation key.
 */
export async function simulateSavedOperationalPaidReceipt(reference: string, owner: string, ports: {
  readFixture: () => Promise<SavedFixture | null>;
  readLedger: PreparationPorts[5];
  sendFake: (message: DurableTransactionalEmail) => Promise<string | null>;
}): Promise<Outcomes> {
  const gate = settings();
  if (!gate || reference !== gate.visitId || owner !== gate.ownerId) return 'disabled';
  try {
    const getVerified = async () => {
      const saved = await ports.readFixture();
      if (!saved) return null;
      const row = receiptRow.safeParse(saved.row);
      const account = saved.verifiedAccount;
      const address = account.email.trim().toLowerCase();
      if (!row.success || row.data.id !== reference || row.data.user_id !== gate.userId || account.id !== gate.userId
        || !account.emailConfirmed || account.anonymous || !z.email().safeParse(address).success
        || row.data.email.trim().toLowerCase() !== address || !visitTestCanSimulateEmail(address)
        || row.data.intake_context.operationalHostedCardTestFixture === true
        || row.data.intake_context.operationalOrdinaryCardTestEligible === true) return null;
      const scope = closedOperationalVisitCheckoutScope(row.data, owner, Date.now());
      if (!scope) return null;
      const witness = readOrdinaryTestSettlementWitness(scope, saved.accountId, saved.settlement);
      return witness ? { row: row.data, address, witness } : null;
    };

    const first = await getVerified();
    const receipt = testVisitEmailLinks(gate.origin, undefined, undefined, reference).receipt;
    if (!first || !receipt || !isDeepStrictEqual(settings(), gate)) return 'needs_review';
    const digest = createHash('sha256').update(JSON.stringify([
      first.witness.proof.request_metadata.accountId, first.witness.scope,
    ])).digest('hex');
    const key = 'visit-v2-ordinary-offline:' + reference + ':paid-test-receipt:' + digest + ':customer';
    const accepted = 'fake-resend-' + key;
    const readLedger: PreparationPorts[5] = async operationKey => {
      const rows = await ports.readLedger(operationKey);
      if (rows.some(entry => entry.provider_reference !== accepted)) throw new Error('Unexpected receipt evidence');
      return rows;
    };
    const prepare = () => prepareLedgerBackedVisitEmail(reference, first.address, key, 'customer_receipt', { portal: receipt }, readLedger, true);
    const planned = await prepare();
    const current = await getVerified();
    if (!isDeepStrictEqual(settings(), gate) || !isDeepStrictEqual(first, current)) return 'needs_review';
    if (planned.outcome === 'already_accepted') return 'already_simulated';
    if (planned.outcome !== 'prepared' || !visitTestCanSimulateEmail(first.address)) return 'needs_review';
    if (await ports.sendFake(planned.email) !== accepted) return 'needs_review';
    if (!isDeepStrictEqual(settings(), gate)) return 'needs_review';
    return (await prepare()).outcome === 'already_accepted' ? 'simulated' : 'needs_review';
  } catch {
    return 'needs_review';
  }
}
