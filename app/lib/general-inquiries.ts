import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { visitRequestPilotSettings } from '@/lib/visit-request-pilot';

export const generalInquiryFields = {
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().max(254).toLowerCase().pipe(z.email()),
  question: z.string().trim().min(1).max(1000),
};
export const generalInquiryInput = z.object({
  reference: z.uuid().transform(value => value.toLowerCase()), ...generalInquiryFields,
}).strict();
type Inquiry = z.infer<typeof generalInquiryInput>;

export function generalInquirySettings(env = process.env) {
  if (env.CALMER_GENERAL_INQUIRY_ENABLED !== 'true' || env.OFFLINE_ASSEMBLY_PROOF !== 'false'
    || env.SKIP_CACHE === 'true' || !env.REDIS_URL?.trim()) return null;
  return visitRequestPilotSettings(env);
}

export async function saveGeneralInquiry(input: Inquiry) {
  const { reference, ...fields } = input;
  const fingerprint = createHash('sha256').update(JSON.stringify(fields)).digest('hex');
  try {
    const { getSupabaseAdmin } = await import('@/lib/supabase');
    const db = getSupabaseAdmin();
    const table = db.from('general_inquiries');
    const saved = await withTimeout(Promise.resolve(table.insert({
      id: reference, ...fields, submission_fingerprint: fingerprint,
    }).select('id').single()), TIMEOUT_LIMITS.DATABASE, 'Save general inquiry');
    if (!saved.error && saved.data?.id === reference) return 'saved';
    if (saved.error?.code !== '23505') return 'unverified';
    const prior = await withTimeout(Promise.resolve(db.from('general_inquiries')
      .select('id,submission_fingerprint').eq('id', reference).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Verify inquiry retry');
    if (prior.error) return 'unverified';
    return prior.data?.id === reference && prior.data.submission_fingerprint === fingerprint ? 'already_saved' : 'conflict';
  } catch { return 'unverified'; }
}
