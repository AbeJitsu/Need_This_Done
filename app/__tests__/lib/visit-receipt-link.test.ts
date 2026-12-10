import { expect, it } from 'vitest';
import { customerVisitLoginPath, parseVisitReceiptReference, visitLoginDestination, visitReceiptPath, visitStatusPath } from '@/lib/visit-receipt-link';

const reference = '00000000-0000-4000-8000-000000000001';
it('keeps only the exact receipt destination through the login round trip', () => {
  const path = visitReceiptPath(reference);
  expect(path).toBe('/my-visits?receipt=' + reference);
  if (!path) throw new Error('Missing receipt path');
  const login = new URL(customerVisitLoginPath(path), 'https://example.test');
  expect(visitLoginDestination(login.searchParams.get('next'))).toBe(path);
  expect(visitLoginDestination('/my-visits')).toBe('/my-visits');
});

it('rejects duplicates, suffixes, and other login destinations', () => {
  for (const value of [[reference], reference + '\n', reference + '&next=/admin', reference + '#other',
    '//outside.example', 'https://outside.example', '/my-visits?receipt=' + reference]) {
    expect(parseVisitReceiptReference(value)).toBeNull();
  }
  for (const value of ['/my-visits?receipt=' + reference + '&extra=1', '//outside.example/my-visits?receipt=' + reference,
    ['/my-visits?receipt=' + reference], '/my-visits?other=' + reference, '/my-visits?receipt=' + reference + '#other']) {
    expect(visitLoginDestination(value)).toBe('/dashboard');
  }
});

it('keeps only the exact account status destination through login', () => {
  const path = visitStatusPath(reference);
  expect(path).toBe('/my-visits?visit=' + reference);
  if (!path) throw new Error('Missing status path');
  const login = new URL(customerVisitLoginPath(path), 'https://example.test');
  expect(visitLoginDestination(login.searchParams.get('next'))).toBe(path);
  for (const path of ['/my-visits?visit=' + reference + '&visit=' + reference,
    '/my-visits?visit=' + reference + '&receipt=' + reference, '/my-visits?visit=' + reference + '#tracking',
    '/my-visits?visit=' + reference + '%26next%3D%2Fadmin', 'https://outside.example/my-visits?visit=' + reference]) {
    expect(visitLoginDestination(path)).toBe('/dashboard');
  }
});
