import 'server-only';
import { z } from 'zod';

/** No storage, upload endpoint, payment or expense-policy activation. */
export function ownerExpensePreviewOwner(env = process.env) {
  if (env.CALMER_OWNER_EXPENSE_PREVIEW_ENABLED !== 'true' || env.OFFLINE_ASSEMBLY_PROOF !== 'true'
    || env.SKIP_EMAILS !== 'true' || env.STRIPE_INVOICE_PROVIDER !== 'disabled') return null;
  return z.uuid().safeParse(env.CALMER_REQUEST_PILOT_OWNER_ID).data ?? null;
}
