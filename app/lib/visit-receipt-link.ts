import { z } from 'zod';
import { visitReference } from './visit-link';

const receiptReferenceSchema = z.uuid();

export function parseVisitReceiptReference(value: unknown): string | null {
  return typeof value === 'string' && visitReference.test(value) && receiptReferenceSchema.safeParse(value).success ? value : null;
}

export function visitReceiptPath(value: unknown): `/my-visits?receipt=${string}` | null {
  const reference = parseVisitReceiptReference(value);
  return reference ? `/my-visits?receipt=${reference}` : null;
}

export function visitStatusPath(value: unknown): `/my-visits?visit=${string}` | null {
  const reference = parseVisitReceiptReference(value);
  return reference ? `/my-visits?visit=${reference}` : null;
}

export type VisitLoginDestination = '/dashboard' | '/my-visits'
  | NonNullable<ReturnType<typeof visitReceiptPath>> | NonNullable<ReturnType<typeof visitStatusPath>>;

export function visitLoginDestination(value: unknown): VisitLoginDestination {
  if (value === '/my-visits') return value;
  if (typeof value !== 'string') return '/dashboard';
  const receiptPrefix = '/my-visits?receipt=';
  const visitPrefix = '/my-visits?visit=';
  if (value.startsWith(receiptPrefix)) return visitReceiptPath(value.slice(receiptPrefix.length)) ?? '/dashboard';
  if (value.startsWith(visitPrefix)) return visitStatusPath(value.slice(visitPrefix.length)) ?? '/dashboard';
  return '/dashboard';
}

export function customerVisitLoginPath(next: Exclude<VisitLoginDestination, '/dashboard'>): string {
  return next === '/my-visits' ? '/login?next=/my-visits' : '/login?next=' + encodeURIComponent(next);
}
