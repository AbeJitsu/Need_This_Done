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

export type VisitLoginDestination = '/dashboard' | '/my-visits' | NonNullable<ReturnType<typeof visitReceiptPath>>;

export function visitLoginDestination(value: unknown): VisitLoginDestination {
  if (value === '/my-visits') return value;
  const prefix = '/my-visits?receipt=';
  if (typeof value !== 'string' || !value.startsWith(prefix)) return '/dashboard';
  return visitReceiptPath(value.slice(prefix.length)) ?? '/dashboard';
}

export function customerVisitLoginPath(next: Exclude<VisitLoginDestination, '/dashboard'>): string {
  return next === '/my-visits' ? '/login?next=/my-visits' : '/login?next=' + encodeURIComponent(next);
}
