// A preference is not an assignment or pricing choice.
export const requestedVisitHelpers = ['Abe', 'Andrea', 'Both'] as const;
export const visitHelperPreferences = ['No preference', ...requestedVisitHelpers] as const;
export type VisitHelperPreference = typeof visitHelperPreferences[number];
export const defaultVisitHelperPreference = visitHelperPreferences[0];

export function isVisitHelperPreference(value: string): value is VisitHelperPreference {
  return visitHelperPreferences.some(option => option === value);
}
