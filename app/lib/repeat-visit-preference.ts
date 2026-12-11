import { z } from 'zod';
import { easternVisitDate } from '@/lib/visit-scheduling';

const key = 'calmer.next-visit-preference.v1';
const ttlMs = 10 * 60_000;
const preferenceSchema = z.object({
  date: z.iso.date(), preferredTime: z.union([z.literal(''), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)]),
}).strict();
const recordSchema = preferenceSchema.extend({ savedAt: z.number().int().nonnegative() });
type Preference = z.infer<typeof preferenceSchema>;

export function saveRepeatVisitPreference(preference: Preference) {
  try {
    const now = Date.now();
    const parsed = preferenceSchema.safeParse(preference);
    const today = easternVisitDate(new Date(now).toISOString());
    // Only the deliberately selected preference; no old appointment ID or
    // customer details, and no query parameter or request to a server.
    if (today && parsed.success && parsed.data.date >= today) {
      window.sessionStorage.setItem(key, JSON.stringify({ ...parsed.data, savedAt: now }));
    } else window.sessionStorage.removeItem(key);
  } catch { /* The fresh request remains usable without browser storage. */ }
}

export function takeRepeatVisitPreference(): Preference | null {
  try {
    const stored = window.sessionStorage.getItem(key);
    if (!stored) return null;
    window.sessionStorage.removeItem(key);
    const parsed = recordSchema.safeParse(JSON.parse(stored));
    if (!parsed.success) return null;
    const now = Date.now();
    const { date, preferredTime, savedAt } = parsed.data;
    const today = easternVisitDate(new Date(now).toISOString());
    return savedAt <= now && now - savedAt <= ttlMs && today && date >= today ? { date, preferredTime } : null;
  } catch { return null; }
}
