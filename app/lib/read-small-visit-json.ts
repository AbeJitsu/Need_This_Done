import 'server-only';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';

type VisitJsonResult =
  | { ok: true; data: unknown }
  | { ok: false; status: 400 | 413; error: string };

export async function readBoundedVisitJson(
  request: Request,
  maxBytes: number,
  timeoutMs: number = TIMEOUT_LIMITS.DATABASE,
): Promise<VisitJsonResult> {
  const reader = request.body?.getReader();
  if (!reader) return { ok: false, status: 400, error: 'Request is required.' };

  const read = async (): Promise<VisitJsonResult> => {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0, raw = '';
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > maxBytes) return { ok: false, status: 413, error: 'Request is too large.' };
      raw += decoder.decode(part.value, { stream: true });
    }
    raw += decoder.decode();
    try {
      return { ok: true, data: JSON.parse(raw) as unknown };
    } catch {
      return { ok: false, status: 400, error: 'Invalid JSON.' };
    }
  };

  try {
    // One deadline covers the entire stream, not one timer per chunk.
    return await withTimeout(read(), timeoutMs, 'Read visit request body');
  } catch {
    return { ok: false, status: 400, error: 'Invalid request body.' };
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export async function readSmallVisitJson(request: Request): Promise<unknown> {
  const result = await readBoundedVisitJson(request, 1024);
  return result.ok ? result.data : null;
}

/** Keep the bytes verbatim for signature validation; never decode or reserialize JSON first. */
export async function readBoundedVisitBytes(request: Request, maxBytes: number, timeoutMs: number):
  Promise<{ ok: true; bytes: Buffer } | { ok: false; status: 400 | 413 }> {
  const reader = request.body?.getReader();
  if (!reader) return { ok: false, status: 400 };
  const read = async () => {
    let length = 0;
    const chunks: Uint8Array[] = [];
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > maxBytes) return { ok: false, status: 413 } as const;
      chunks.push(part.value);
    }
    return length > 0 ? { ok: true, bytes: Buffer.concat(chunks, length) } as const : { ok: false, status: 400 } as const;
  };
  try {
    return await withTimeout(read(), timeoutMs, 'Read signed visit request body');
  } catch {
    return { ok: false, status: 400 };
  } finally {
    void reader.cancel().catch(() => {});
  }
}
