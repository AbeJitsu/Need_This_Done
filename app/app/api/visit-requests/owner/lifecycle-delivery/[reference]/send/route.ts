import { isDeepStrictEqual } from 'node:util';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { readOperationalLifecycleLedger } from '@/lib/operational-lifecycle-ledger';
import { operationalLifecycleNoticeKinds } from '@/lib/operational-lifecycle-notice-kind';
import { operationalCheckoutNoticeReadable, operationalDeclineNoticeReadable, operationalLifecycleDestinationEnabled, operationalLifecycleDeliverySettings, operationalLifecycleNoticeFields } from '@/lib/operational-lifecycle-delivery-settings';
import { deliverOperationalArrivalLink, operationalArrivalDeliveryScope, operationalArrivalIssuanceFields } from '@/lib/operational-visit-arrival-issuance';
import { operationalVisitMode, verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import { currentProtectedVisitDeliveryNotice } from '@/lib/protected-visit-notice-intents';
import { prepareOrdinaryPaidReceiptEmail, readPaidReceiptEmailDeliveryScope } from '@/lib/ordinary-paid-receipt-email';
import { planOrdinaryLiveHoldPaidWitness, readOrdinaryStripeLiveBookingHoldCaptureWitness } from '@/lib/ordinary-stripe-live-booking-hold';
import { ordinaryPaidWitness } from '@/lib/ordinary-live-paid-witness';
import { readOrdinaryStripePaidWitness } from '@/lib/ordinary-stripe-confirm-payment';
import { getSupabaseAdmin } from '@/lib/supabase';
import { sendDurableTransactionalEmail } from '@/lib/transactional-email-service';
import { prepareVisitLifecycleDelivery } from '@/lib/visit-lifecycle-delivery';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';

export const dynamic = 'force-dynamic';
const respond = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Appointment notice sending unavailable.' }, 404);
const review = () => respond({ outcome: 'needs_review' }, 409);

export async function POST(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  const settings = operationalLifecycleDeliverySettings();
  if (!settings || !matchesVisitRequestPilotOrigin(request, settings.origin) || request.body !== null) return unavailable();
  // An explicit operator confirmation is tied to one event and revision, not
  // "send whatever the newest notice is". Other events keep their own gates.
  const confirmation = /^"([a-z_]+):(0|[1-9][0-9]{0,15})"$/.exec(request.headers.get('if-match') ?? '');
  const event = z.enum(operationalLifecycleNoticeKinds).safeParse(confirmation?.[1]);
  const revision = Number(confirmation?.[2]);
  if (!event.success || !Number.isSafeInteger(revision) || revision < 1) return respond({ outcome: 'confirmation_required' }, 428);
  if (!operationalLifecycleDestinationEnabled(event.data)) return unavailable();
  try {
    const reference = z.uuid().safeParse((await params).reference);
    if (!reference.success) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== settings.ownerId) return unavailable();

    const db = getSupabaseAdmin();
    const scoped = () => db.from('projects').select(operationalLifecycleNoticeFields).eq('id', reference.data)
      .eq('service', 'visit-request').eq('intake_context->>requestMode', operationalVisitMode);
    const read = await withTimeout(Promise.resolve(scoped().maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read saved visit notice');
    if (read.error) return review();
    const row = read.data;
    if (!row?.user_id || !row.email || !row.updated_at) return unavailable();
    const accountEmail = async () => {
      const linked = await withTimeout(db.auth.admin.getUserById(row.user_id!),
        TIMEOUT_LIMITS.DATABASE, 'Verify linked notice recipient');
      if (linked.error) throw new Error('Linked notice recipient unavailable.');
      const user = linked.data.user;
      return user?.id === row.user_id ? verifiedOperationalVisitEmail(user) : null;
    };
    if (event.data === 'arrival_link') {
      const clock = operationalArrivalDeliveryScope(row, reference.data, settings.ownerId, Date.now());
      if (!clock || clock.revision !== revision) return review();
      const verifiedLinkedEmail = await accountEmail();
      if (!verifiedLinkedEmail) return unavailable();
      const enabled = () => isDeepStrictEqual(operationalLifecycleDeliverySettings(), settings)
        && operationalLifecycleDestinationEnabled('arrival_link');
      const bind = (source: ReturnType<typeof scoped>, current: typeof clock.row) => source
        .eq('user_id', current.user_id).eq('email', current.email).eq('updated_at', current.updated_at)
        .eq('visit_scheduled_start', current.visit_scheduled_start).eq('visit_scheduled_end', current.visit_scheduled_end)
        .is('visit_change_request', null).eq('intake_context', JSON.stringify(current.intake_context));
      const status = await deliverOperationalArrivalLink(clock, {
        ownerId: settings.ownerId, origin: settings.origin, revision, verifiedEmail: verifiedLinkedEmail,
      }, {
        enabled,
        readLedger: key => readOperationalLifecycleLedger(db, key),
        compareAndSave: async (current, next) => {
          if (!enabled()) return null;
          const update = db.from('projects').update({ intake_context: next, updated_at: new Date().toISOString() })
            .eq('id', current.id).eq('service', 'visit-request').eq('status', 'submitted')
            .eq('intake_context->>requestMode', operationalVisitMode)
            .eq('user_id', current.user_id).eq('email', current.email).eq('updated_at', current.updated_at)
            .eq('visit_scheduled_start', current.visit_scheduled_start).eq('visit_scheduled_end', current.visit_scheduled_end)
            .is('visit_change_request', null).eq('intake_context', JSON.stringify(current.intake_context))
            .select(operationalArrivalIssuanceFields);
          const committed = await withTimeout(Promise.resolve(update.maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Save arrival link digest');
          return committed.error ? null : committed.data;
        },
        verifyCurrent: async committed => {
          if (await accountEmail() !== verifiedLinkedEmail || !enabled()) return false;
          const latest = await withTimeout(Promise.resolve(bind(scoped(), committed).eq('status', 'submitted').maybeSingle()),
            TIMEOUT_LIMITS.DATABASE, 'Recheck arrival visit before delivery');
          return !latest.error && isDeepStrictEqual(latest.data, committed);
        },
        send: message => enabled() ? sendDurableTransactionalEmail(message) : Promise.resolve(null),
      });
      return status === 'accepted' || status === 'already_accepted'
        ? respond({ outcome: status, delivery: 'provider_accepted' }, 200) : review();
    }
    const paid = event.data === 'paid_receipt';
    const paidScope = paid ? readPaidReceiptEmailDeliveryScope(row, settings.ownerId, settings.origin, Date.now()) : null;
    const noticeMatches = (context: unknown) => {
      const notice = currentProtectedVisitDeliveryNotice(context);
      return paid ? notice?.event === 'checkout' && notice.revision <= revision
        : notice?.event === event.data && notice.revision === revision;
    };
    if (!noticeMatches(row.intake_context) || (paid && (!paidScope || paidScope.revision !== revision
      || paidScope.row.id !== reference.data))) return review();

    if (event.data === 'checkout' && !operationalCheckoutNoticeReadable(row, reference.data, settings.ownerId, Date.now())) return review();
    if (event.data === 'declined' && !operationalDeclineNoticeReadable(row, reference.data, settings.ownerId, revision)) return review();

    const verifiedLinkedEmail = await accountEmail();
    if (!verifiedLinkedEmail) return unavailable();
    const input = { reference: reference.data, revision, savedContext: row.intake_context,
      savedCustomerEmail: row.email, verifiedLinkedEmail };
    let expectedReceipt: string | undefined;
    const options = { siteUrl: settings.origin,
      readOperations: (key: string) => readOperationalLifecycleLedger(db, key, expectedReceipt) };
    const prepare = () => paid ? prepareOrdinaryPaidReceiptEmail({
      savedRow: row, ownerId: settings.ownerId, origin: settings.origin,
      linkedAccount: { id: row.user_id!, verifiedEmail: verifiedLinkedEmail },
    }, { readPaidWitness: async () => paidScope?.mode === 'direct' ? paidScope.witness : null, readDeliveryLedger: options.readOperations })
      : prepareVisitLifecycleDelivery(input, options);
    const prepared = await prepare();
    if (prepared.outcome === 'already_accepted') return respond({ outcome: 'already_accepted', delivery: 'provider_accepted' }, 200);
    if (prepared.outcome !== 'prepared') return review();

    if (paidScope) {
      if (!isDeepStrictEqual(operationalLifecycleDeliverySettings(), settings) || !operationalLifecycleDestinationEnabled('paid_receipt')) return review();
      if (paidScope.mode === 'hold') {
        const observed = await readOrdinaryStripeLiveBookingHoldCaptureWitness(paidScope.row, settings.ownerId, settings.origin, paidScope.requested);
        if (planOrdinaryLiveHoldPaidWitness(paidScope.row, settings.ownerId, settings.origin, observed, Date.now())?.state !== 'unchanged') return review();
      } else {
        const refreshed = ordinaryPaidWitness.safeParse(await readOrdinaryStripePaidWitness(paidScope.row, settings.ownerId,
          settings.origin, paidScope.scope.consent, paidScope.startedAt));
        if (!refreshed.success) return review();
        const { verifiedAt, ...fresh } = refreshed.data;
        const { verifiedAt: savedVerifiedAt, ...saved } = paidScope.witness;
        if (!isDeepStrictEqual(fresh, saved) || Date.parse(verifiedAt) < Date.parse(savedVerifiedAt) || Date.parse(verifiedAt) > Date.now()) return review();
      }
    }

    // Recheck the saved recipient and snapshot immediately before dispatch.
    // Links open the current signed-in visit, never an actionable old quote.
    if (await accountEmail() !== verifiedLinkedEmail) return review();
    const current = await withTimeout(Promise.resolve(scoped().eq('user_id', row.user_id)
      .eq('email', row.email).eq('updated_at', row.updated_at)
      .eq('intake_context', JSON.stringify(row.intake_context)).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Recheck saved visit notice');
    const freshSettings = operationalLifecycleDeliverySettings();
    if (current.error || !current.data || freshSettings?.ownerId !== settings.ownerId || freshSettings.origin !== settings.origin
      || !noticeMatches(current.data.intake_context)
      || (paid && !isDeepStrictEqual(current.data, row))
      || !operationalLifecycleDestinationEnabled(event.data)
      || (event.data === 'checkout' && !operationalCheckoutNoticeReadable(current.data, reference.data, settings.ownerId, Date.now()))
      || (event.data === 'declined' && !operationalDeclineNoticeReadable(current.data, reference.data, settings.ownerId, revision))) return review();
    const providerReceipt = await sendDurableTransactionalEmail({ ...prepared.email, redactProviderFailure: true });
    if (!providerReceipt || !z.uuid().safeParse(providerReceipt).success) return review();
    expectedReceipt = providerReceipt;
    const evidence = await prepare();
    return evidence.outcome === 'already_accepted'
      ? respond({ outcome: 'accepted', delivery: 'provider_accepted' }, 200) : review();
  } catch {
    return review();
  }
}
