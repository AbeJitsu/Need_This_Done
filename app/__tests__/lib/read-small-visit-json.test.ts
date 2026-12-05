import { afterEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
import { readBoundedVisitJson, readSmallVisitJson } from '@/lib/read-small-visit-json';

const request = (body?: BodyInit) => new Request('http://localhost/', { method: 'POST', body });
afterEach(() => vi.useRealTimers());

it('reads valid JSON within the byte limit and preserves the small reader contract', async () => {
  expect(await readBoundedVisitJson(request('{"a":"é"}'), 10)).toEqual({ ok: true, data: { a: 'é' } });
  expect(await readSmallVisitJson(request('{"a":1}'))).toEqual({ a: 1 });
  expect(await readSmallVisitJson(request('{"a":'))).toBeNull();
});

it('counts UTF-8 bytes and distinguishes size, malformed JSON, and missing body', async () => {
  expect(await readBoundedVisitJson(request('{"a":"é"}'), 9)).toMatchObject({ ok: false, status: 413 });
  expect(await readBoundedVisitJson(request('{'), 100)).toEqual({ ok: false, status: 400, error: 'Invalid JSON.' });
  expect(await readBoundedVisitJson(request(), 100)).toMatchObject({ ok: false, status: 400, error: 'Request is required.' });
});

it('closes an unfinished stream when the whole-body deadline expires', async () => {
  vi.useFakeTimers();
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({ cancel });
  const pending = readBoundedVisitJson({ body: stream } as Request, 100, 50);
  await vi.advanceTimersByTimeAsync(50);
  expect(await pending).toEqual({ ok: false, status: 400, error: 'Invalid request body.' });
  expect(cancel).toHaveBeenCalledOnce();
});
