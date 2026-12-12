const clockNoticeKinds = ['depart', 'arrive', 'checkout', 'no_answer', 'paid_receipt', 'arrival_link'] as const;

export const operationalLifecycleNoticeKinds = [
  'quote_ready', 'booked', 'replacement_offered', 'rescheduled', 'canceled', 'declined', ...clockNoticeKinds,
] as const;

export type OperationalLifecycleNoticeKind = typeof operationalLifecycleNoticeKinds[number];

export function isOperationalClockNotice(event: OperationalLifecycleNoticeKind) {
  return clockNoticeKinds.some(kind => kind === event);
}
