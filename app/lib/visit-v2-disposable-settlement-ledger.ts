import 'server-only';
import { z } from 'zod';
import { getSupabaseAdmin } from '@/lib/supabase';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { prepareVisitV2SimulatedSettlement, projectVisitV2SimulatedReceipt } from '@/lib/visit-v2-simulated-receipt';

type Preparation = NonNullable<ReturnType<typeof prepareVisitV2SimulatedSettlement>>;
type Fixture = Extract<Preparation, { kind: 'fake_operation' }>['fixture'];
const columns = 'provider,operation_type,idempotency_key,status,provider_reference,request_metadata,response_metadata';

async function readSettlement(db: ReturnType<typeof getSupabaseAdmin>, fixture: Fixture) {
  const row = await withTimeout(Promise.resolve(db.from('provider_operations').select(columns)
    .eq('provider', fixture.provider).eq('idempotency_key', fixture.idempotency_key).maybeSingle()),
  TIMEOUT_LIMITS.DATABASE, 'Read the disposable V2 checkout operation');
  if (row.error) throw new Error('Could not read the simulated settlement.');
  return row.data;
}

type SettlementInput = Parameters<typeof prepareVisitV2SimulatedSettlement>[0];

const outstandingOperation = z.object({
  provider: z.literal('stripe'), operation_type: z.literal('visit_v2_checkout_simulation'),
  idempotency_key: z.string(), status: z.enum(['pending', 'failed_retryable', 'failed_permanent', 'unknown']),
  request_metadata: z.record(z.string(), z.unknown()),
});

function receiptFromStoredOperation(input: SettlementInput, fixture: Fixture, stored: unknown) {
  const outstanding = outstandingOperation.safeParse(stored);
  if (outstanding.success && outstanding.data.idempotency_key === fixture.idempotency_key
    && Object.entries(fixture.request_metadata).every(([key, value]) => outstanding.data.request_metadata[key] === value)) {
    // An unfinished or failed attempt is not proof of either money movement
    // or permission to retry. Do not expose provider details or a payment action.
    return { outcome: 'needs_review', testMode: true } as const;
  }
  const receipt = projectVisitV2SimulatedReceipt({
    visitId: input.setup.visitId, handoff: input.handoff, checkout: input.checkout,
    expectedProviderReference: fixture.provider_reference, savedOperation: stored,
  });
  return receipt ? { outcome: 'simulated', receipt } as const : { outcome: 'unverified' } as const;
}

// Read-only handoff for revisiting a receipt after disposable checkout. A
// successful lookup with no record is distinct from unverifiable evidence.
// Neither result permits a retry or creates a ledger operation.
export async function readVisitV2SimulatedReceipt(input: SettlementInput) {
  const staged = prepareVisitV2SimulatedSettlement(input);
  if (!staged) return { outcome: 'unverified' } as const;
  if (staged.kind === 'nothing_due') return { outcome: 'nothing_due', totalCents: staged.totalCents, testMode: staged.testMode } as const;
  const { fixture } = staged;
  try {
    const stored = await readSettlement(getSupabaseAdmin(), fixture);
    if (!stored) return { outcome: 'not_recorded' } as const;
    return receiptFromStoredOperation(input, fixture, stored);
  } catch {
    return { outcome: 'unverified' } as const;
  }
}

// Only the loopback test gate in the fixture builder can reach this ledger.
// Reuse the existing immutable operation key. An existing mismatched row is
// never rewritten or accepted, and only read-back evidence can make a receipt.
export async function recordVisitV2SimulatedReceipt(input: SettlementInput) {
  const staged = prepareVisitV2SimulatedSettlement(input);
  if (!staged) return { outcome: 'unverified' } as const;
  if (staged.kind === 'nothing_due') return { outcome: 'nothing_due', totalCents: staged.totalCents, testMode: staged.testMode } as const;
  const { fixture } = staged;
  try {
    const db = getSupabaseAdmin();
    let stored = await readSettlement(db, fixture);
    if (!stored) {
      // The unique provider/key constraint handles concurrent test retries.
      // Insert, rather than upsert, so a mismatched record cannot be replaced.
      const saved = await withTimeout(Promise.resolve(db.from('provider_operations').insert(fixture)),
        TIMEOUT_LIMITS.DATABASE, 'Save the disposable V2 checkout operation');
      if (saved.error && saved.error.code !== '23505') return { outcome: 'unverified' } as const;
      stored = await readSettlement(db, fixture);
    }
    return receiptFromStoredOperation(input, fixture, stored);
  } catch {
    return { outcome: 'unverified' } as const;
  }
}
