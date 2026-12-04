import 'server-only';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';

export async function readSmallVisitJson(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0, raw = '';
  try {
    while (true) {
      const part = await withTimeout(reader.read(), TIMEOUT_LIMITS.DATABASE, 'Read local visit request');
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 1024) return null;
      raw += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(raw + decoder.decode()) as unknown;
  } catch { return null; }
  finally { void reader.cancel().catch(() => {}); }
}

