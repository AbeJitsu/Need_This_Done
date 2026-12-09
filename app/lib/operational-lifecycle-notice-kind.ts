export const operationalLifecycleNoticeKinds = [
  'quote_ready', 'booked', 'replacement_offered', 'rescheduled', 'canceled', 'arrive', 'checkout',
] as const;
export type OperationalLifecycleNoticeKind = typeof operationalLifecycleNoticeKinds[number];
