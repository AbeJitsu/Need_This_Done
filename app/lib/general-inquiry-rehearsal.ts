import 'server-only';
import { operationalTestCheckoutLoopbackOrigin } from '@/lib/operational-test-card-browser-settings';

export function generalInquiryRehearsalOrigin(env = process.env) {
  if (env.CALMER_GENERAL_INQUIRY_REHEARSAL_ENABLED !== 'true' || env.ENV_TARGET !== 'local'
    || env.VERCEL === '1' || env.VERCEL_ENV || env.OFFLINE_ASSEMBLY_PROOF !== 'true'
    || env.SKIP_EMAILS !== 'true' || env.TRANSACTIONAL_RESEND_PROVIDER !== 'disabled'
    || env.STRIPE_INVOICE_PROVIDER !== 'disabled') return null;
  return operationalTestCheckoutLoopbackOrigin(env.NEXT_PUBLIC_SITE_URL);
}
