import 'server-only';
import { z } from 'zod';
import { savedTestVisitMeter } from '@/lib/visit-billing-consent';
import { readVisitMeter } from '@/lib/visit-meter';
import { readVisitV2CheckoutHandoff } from '@/lib/visit-v2-checkout-handoff';
import { verifyVisitV2CompletedCardSetup } from '@/lib/visit-v2-card-setup';

const savedCheckoutContext = z.object({
  workflow: z.object({ revision: z.number().int().nonnegative() }),
  protectedCheckoutHandoff: z.unknown(),
  meteredCheckoutPreview: z.unknown(),
  meteredVisitClock: savedTestVisitMeter,
});

type CheckoutInput = Parameters<typeof readVisitV2CheckoutHandoff>[1];

// Rebuild the closed timer and itemization from the saved visit row. Later
// actions such as feedback must not change the immutable checkout identity.
export function readSavedVisitV2SettlementSummary(context: unknown, checkout: CheckoutInput) {
  const saved = savedCheckoutContext.safeParse(context);
  if (!saved.success) return null;
  const { workflow, protectedCheckoutHandoff, meteredCheckoutPreview, meteredVisitClock } = saved.data;
  if (meteredVisitClock.agreementId !== checkout.agreement.agreementId || checkout.checkoutRevision > workflow.revision) return null;
  const { events } = meteredVisitClock;
  const meter = readVisitMeter(events, events.at(-1)?.atMs ?? -1);
  return readVisitV2CheckoutHandoff(protectedCheckoutHandoff, { ...checkout, meter, checkout: meteredCheckoutPreview });
}

type Summary = NonNullable<ReturnType<typeof readSavedVisitV2SettlementSummary>>;
type SetupEvidence = Parameters<typeof verifyVisitV2CompletedCardSetup>;

// Internal disabled handoff. Only pass the current visit/customer's
// server-loaded setup plan and trusted provider evidence, not browser data.
// Deliberately has no execution function, provider identifiers, or retry signal.
export function prepareDisabledVisitV2Settlement(input: {
  visitId: string;
  context: unknown;
  checkout: CheckoutInput;
  setupEvidence?: SetupEvidence;
}) {
  const visitId = z.uuid().safeParse(input.visitId);
  const summary = readSavedVisitV2SettlementSummary(input.context, input.checkout);
  if (!visitId.success || !summary) return { outcome: 'unverified' } as const;
  if (summary.totalCents === 0) return { outcome: 'nothing_due', totalCents: 0 } as const;
  const evidence = input.setupEvidence;
  const plan = evidence?.[0];
  const tags = plan?.parameters.metadata;
  const setup = evidence && plan?.parameters.client_reference_id === visitId.data
    && tags?.visit_id === visitId.data && tags.visit_booking_id === summary.bookingId
    && tags.visit_agreement_id === summary.agreementId
    && tags.visit_approval_revision === String(summary.approvalRevision)
    && tags.visit_rate_version === summary.rateVersion && tags.visit_payment_purpose === 'setup_v2'
    ? verifyVisitV2CompletedCardSetup(...evidence)
    : null;
  if (!setup || setup.mode !== 'test_setup_only' || setup.bookingId !== summary.bookingId
    || setup.agreementId !== summary.agreementId || setup.approvalRevision !== summary.approvalRevision
    || setup.rateVersion !== summary.rateVersion) return { outcome: 'setup_unverified', summary } as const;
  return {
    outcome: 'disabled' as const,
    version: 1 as const,
    requestMetadata: {
      visit_id: visitId.data,
      booking_id: summary.bookingId,
      agreement_id: summary.agreementId,
      approval_revision: summary.approvalRevision,
      checkout_revision: summary.checkoutRevision,
      rate_version: summary.rateVersion,
    },
    summary,
  };
}

export function matchingVisitV2SettlementSummaries(a: Summary, b: Summary) {
  return (Object.keys(a) as Array<keyof Summary>).every(key => a[key] === b[key]);
}
