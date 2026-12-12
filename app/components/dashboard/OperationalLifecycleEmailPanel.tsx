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
import { prepareOrdinaryPaidReceiptEmail, readPaidReceiptEmailDeliveryScope } from '@/lib/ordinary-paid-receipt-email';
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
    const linked = await withTimeout(db.auth.admin.getUserById(saved.user_id),
      TIMEOUT_LIMITS.DATABASE, 'Verify linked visit email account');
    if (linked.error) return review;
    const user = linked.data.user;
    const recipient = user?.id === saved.user_id ? verifiedOperationalVisitEmail(user) : null;
    if (!recipient) return null;
    const savedCustomerEmail = saved.email;
    const now = Date.now();
    const readLedger = (key: string) => readOperationalLifecycleLedger(db, key);
    const notice = currentProtectedVisitDeliveryNotice(saved.intake_context);
    const arrival = section === 'clock' && operationalLifecycleDestinationEnabled('arrival_link')
      ? operationalArrivalDeliveryScope(saved, reference, owner, now) : null;
    const paidScope = section === 'clock' && notice?.event === 'checkout' && operationalLifecycleDestinationEnabled('paid_receipt')
      ? readPaidReceiptEmailDeliveryScope(saved, owner, settings.origin, now) : null;

    function control(title: string, type: typeof operationalLifecycleNoticeKinds[number], revision: number,
      readiness: 'ready' | 'accepted' | 'review', address: string) {
      return <section key={type} aria-label={title} className="space-y-2">
        <h2>{title}</h2>
        <OperationalVisitEmailControl key={reference + ':' + type + ':' + revision} reference={reference}
          recipient={address} kind={{ type, revision }} readiness={readiness} />
      </section>;
    }
    const arrivalPanel = async () => {
      if (!arrival || arrival.row.user_id !== saved.user_id) return null;
      const state = await readOperationalArrivalDelivery(arrival, recipient, readLedger, now);
      return control('Guest arrival email', 'arrival_link', arrival.revision,
        state === 'ready' ? 'ready' : state === 'already_accepted' ? 'accepted' : 'review', recipient);
    };
    const paidPanel = async () => {
      if (!paidScope) return null;
      const readiness = await prepareOrdinaryPaidReceiptEmail({
        savedRow: saved, ownerId: owner, origin: settings.origin, linkedAccount: { id: saved.user_id, verifiedEmail: recipient },
      }, { readPaidWitness: async () => paidScope.mode === 'direct' ? paidScope.witness : null, readDeliveryLedger: readLedger });
      return readiness.outcome === 'disabled' ? null : control('Paid receipt email', 'paid_receipt', paidScope.revision,
        readiness.outcome === 'prepared' ? 'ready' : readiness.outcome === 'already_accepted' ? 'accepted' : 'review', recipient);
    };
    const lifecyclePanel = async () => {
      if (!notice || notice.revision < 1) return null;
      const { event, revision } = notice;
      const supported = z.enum(operationalLifecycleNoticeKinds).safeParse(event);
      if (!supported.success || (section === 'clock') !== isOperationalClockNotice(supported.data)
        || !operationalLifecycleDestinationEnabled(supported.data)) return null;
      if (event === 'checkout' && !operationalCheckoutNoticeReadable(saved, reference, owner, now)) return null;
      if (event === 'declined' && !operationalDeclineNoticeReadable(saved, reference, owner, revision)) return null;
      if (event === 'quote_ready') {
        const booking = readOperationalBookingContext(saved.intake_context);
        if (!booking || !readOperationalProposal(booking, now)) return null;
      }
      const readiness = await prepareVisitLifecycleDelivery({
        reference, revision, savedContext: saved.intake_context, savedCustomerEmail, verifiedLinkedEmail: recipient,
      }, { siteUrl: settings.origin, readOperations: readLedger });
      const title = event === 'checkout' ? 'Completion email' : event === 'arrive' ? 'Signed-in arrival email' : 'Customer email';
      return readiness.outcome === 'disabled' ? null : control(title, supported.data, revision,
        readiness.outcome === 'prepared' ? 'ready' : readiness.outcome === 'already_accepted' ? 'accepted' : 'review', recipient);
    };
    const [arrivalEmail, lifecycleEmail, paidEmail] = await Promise.all([
      arrivalPanel(), lifecyclePanel(), paidPanel(),
    ].map(panel => panel.catch(() => review)));
    return <>{arrivalEmail}{lifecycleEmail}{paidEmail}</>;
  } catch {
    return review;
  }
}
