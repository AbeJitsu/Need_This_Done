import 'server-only';

import { z } from 'zod';
import OperationalVisitEmailControl from '@/components/dashboard/OperationalVisitEmailControl';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { isOperationalClockNotice, operationalLifecycleNoticeKinds } from '@/lib/operational-lifecycle-notice-kind';
import { readOperationalPaidReceiptReadiness } from '@/lib/operational-paid-receipt-readiness';
import { readOperationalLifecycleReadiness } from '@/lib/operational-lifecycle-readiness';
import { readOperationalLifecycleLedger } from '@/lib/operational-lifecycle-ledger';
import { operationalCheckoutNoticeReadable, operationalDeclineNoticeReadable, operationalLifecycleDestinationEnabled, operationalLifecycleDeliverySettings, operationalLifecycleNoticeFields } from '@/lib/operational-lifecycle-delivery-settings';
import { readOperationalBookingContext, readOperationalProposal } from '@/lib/operational-visit-booking';
import { operationalVisitMode, verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import { currentProtectedVisitDeliveryNotice } from '@/lib/protected-visit-notice-intents';
import { prepareOrdinaryPaidReceiptEmail, readOrdinaryPaidReceiptEmailScope, readSavedOrdinaryPaidReceiptEmail } from '@/lib/ordinary-paid-receipt-email';
import { getSupabaseAdmin } from '@/lib/supabase';
import { operationalArrivalDeliveryScope, readOperationalArrivalDelivery } from '@/lib/operational-visit-arrival-issuance';
import { prepareVisitLifecycleDelivery } from '@/lib/visit-lifecycle-delivery';

export default async function OperationalLifecycleEmailPanel({ reference, owner, section }: {
  reference: string; owner: string; section: 'booking' | 'clock';
}) {
  if (!z.uuid().safeParse(reference).success) return null;
  const settings = operationalLifecycleDeliverySettings();
  const review = <p role="status">Could not verify the visit email status. Refresh the visit to review it.</p>;
  try {
    if (!settings) {
      if (section === 'booking') {
        const decline = await readOperationalLifecycleReadiness(reference, owner, 'declined');
        if (!decline || decline.readiness === 'disabled') return null;
        return <section aria-label="Request-declined email" className="space-y-2">
          <h2>Request-declined email</h2>
          <p role="status">{decline.readiness === 'prepared' ? 'The request-declined email passed its readiness check. Sending is off.'
            : decline.readiness === 'already_accepted' ? 'An earlier send was accepted. Sending is off.'
              : 'The closed request or delivery record needs review. Sending is off.'}</p>
        </section>;
      }
      const [result, paidReceipt] = await Promise.all([
        readOperationalLifecycleReadiness(reference, owner, 'checkout'),
        readOperationalPaidReceiptReadiness(reference, owner),
      ]);
      return <>
        {result && result.readiness !== 'disabled' && <section aria-label="Completion email" className="space-y-2">
          <h2>Completion email</h2>
          <p role="status">{result.readiness === 'prepared' ? 'The completion email passed its readiness check. Sending is off.'
            : result.readiness === 'already_accepted' ? 'An earlier send was accepted. Sending is off.'
              : 'The receipt or delivery record needs review. Sending is off.'}</p>
        </section>}
        {paidReceipt && <section aria-label="Test paid receipt email" className="space-y-2">
          <h2>Test paid receipt email</h2>
          <p role="status">{paidReceipt === 'prepared' ? 'The test paid receipt email is ready. Sending is off.'
            : paidReceipt === 'settlement_pending' ? 'Waiting for verified test payment. Sending is off.'
              : paidReceipt === 'already_accepted' ? 'A previous test receipt email was accepted. Sending is off.'
                : 'The test payment or receipt email needs review. Sending is off.'}</p>
        </section>}
      </>;
    }
    if (settings.ownerId !== owner) return null;
    const db = getSupabaseAdmin();
    const row = await withTimeout(Promise.resolve(db.from('projects').select(operationalLifecycleNoticeFields)
      .eq('id', reference).eq('service', 'visit-request').eq('intake_context->>requestMode', operationalVisitMode)
      .maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read owner visit email status');
    if (row.error) return review;
    const saved = row.data;
    if (!saved?.user_id || saved.user_id === owner || !saved.email) return null;
    const arrival = section === 'clock' && operationalLifecycleDestinationEnabled('arrival_link')
      ? operationalArrivalDeliveryScope(saved, reference, owner, Date.now()) : null;
    if (arrival) {
      const linked = await withTimeout(db.auth.admin.getUserById(arrival.row.user_id),
        TIMEOUT_LIMITS.DATABASE, 'Verify linked arrival customer');
      if (linked.error) return review;
      const identity = linked.data.user;
      const address = identity?.id === arrival.row.user_id ? verifiedOperationalVisitEmail(identity) : null;
      if (!address) return null;
      const state = await readOperationalArrivalDelivery(arrival, address, key => readOperationalLifecycleLedger(db, key), Date.now());
      return <section aria-label="Guest arrival email" className="space-y-2">
        <h2>Guest arrival email</h2>
        <OperationalVisitEmailControl reference={reference} recipient={address} kind={{ type: 'arrival_link', revision: arrival.revision }}
          readiness={state === 'ready' ? 'ready' : state === 'already_accepted' ? 'accepted' : 'review'} />
      </section>;
    }
    const notice = currentProtectedVisitDeliveryNotice(saved.intake_context);
    if (!notice) return null;
    const paidScope = section === 'clock' && notice.event === 'checkout' && operationalLifecycleDestinationEnabled('paid_receipt')
      ? readOrdinaryPaidReceiptEmailScope(saved, owner, Date.now()) : null;
    const paidRecord = paidScope && readSavedOrdinaryPaidReceiptEmail(paidScope, Date.now());
    const revision = paidRecord && paidScope ? paidScope.consent.revision : notice.revision;
    const supported = z.enum(operationalLifecycleNoticeKinds).safeParse(paidRecord ? 'paid_receipt' : notice.event);
    if (!supported.success || revision < 1) return null;
    const event = supported.data;
    if ((section === 'clock') !== isOperationalClockNotice(event)
      || !operationalLifecycleDestinationEnabled(event)) return null;
    if (event === 'checkout' && !operationalCheckoutNoticeReadable(saved, reference, owner, Date.now())) return null;
    if (event === 'declined' && !operationalDeclineNoticeReadable(saved, reference, owner, revision)) return null;
    if (event === 'quote_ready') {
      const booking = readOperationalBookingContext(saved.intake_context);
      if (!booking || !readOperationalProposal(booking, Date.now())) return null;
    }
    const linked = await withTimeout(db.auth.admin.getUserById(saved.user_id),
      TIMEOUT_LIMITS.DATABASE, 'Verify linked visit email account');
    if (linked.error) return review;
    const user = linked.data.user;
    const verifiedLinkedEmail = user?.id === saved.user_id ? verifiedOperationalVisitEmail(user) : null;
    if (!verifiedLinkedEmail) return null;
    const readiness = paidRecord ? await prepareOrdinaryPaidReceiptEmail({
      savedRow: saved, ownerId: owner, origin: settings.origin, linkedAccount: { id: saved.user_id, verifiedEmail: verifiedLinkedEmail },
    }, { readPaidWitness: async () => paidRecord.witness, readDeliveryLedger: key => readOperationalLifecycleLedger(db, key) })
      : await prepareVisitLifecycleDelivery({
      reference, revision, savedContext: saved.intake_context, savedCustomerEmail: saved.email, verifiedLinkedEmail,
    }, { siteUrl: settings.origin, readOperations: key => readOperationalLifecycleLedger(db, key) });
    if (readiness.outcome === 'disabled') return null;
    return <section aria-label="Customer email" className="space-y-2">
      <h2>Customer email</h2>
      <OperationalVisitEmailControl key={reference + ':' + event + ':' + revision} reference={reference}
        recipient={verifiedLinkedEmail} kind={{ type: event, revision }}
        readiness={readiness.outcome === 'prepared' ? 'ready' : readiness.outcome === 'already_accepted' ? 'accepted' : 'review'} />
    </section>;
  } catch {
    return review;
  }
}
