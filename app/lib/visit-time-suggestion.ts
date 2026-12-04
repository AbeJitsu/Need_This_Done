import { z } from 'zod';
import { MAX_DRIVE_MINUTES } from '@/lib/visit-scheduling';

export const timeSuggestionReply = z.enum(['works', 'different']);
const suggestion = z.object({
  id: z.uuid(), date: z.string().length(10), time: z.string().length(5),
  start: z.iso.datetime(), end: z.iso.datetime(),
  driveMinutes: z.number().int().min(0).max(MAX_DRIVE_MINUTES).optional(),
  reply: timeSuggestionReply.optional(),
}).strict();

export function readTimeSuggestion(value: unknown) {
  const parsed = suggestion.safeParse(value);
  return parsed.success ? parsed.data : null;
}
