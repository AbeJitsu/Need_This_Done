// Safe to share between the client UI and the server's test email renderer.
export const visitReferenceAndToken = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;
export const visitReference = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export function operationalOwnerRequestPath(reference: string) {
  return visitReference.test(reference) ? '/admin/operations/visit-requests/' + reference : null;
}
export const visitRequestScheduleId = 'quote-date';
export const visitRequestSchedulePath = '/booking#' + visitRequestScheduleId;
export const repeatVisitQueryKey = 'next-visit';
export const repeatVisitRequestPath = '/booking?' + repeatVisitQueryKey + '=1#' + visitRequestScheduleId;
export const visitPanelId = (reference: string) => 'visit-' + reference;
export const operationalClaimRehearsalQuery = 'rehearsal';
export const operationalClaimRehearsalValue = 'operational';
export const visitClaimPrefix = '/visit/claim#';
export const visitStatusPrefix = '/visit#';

export function matchesVisitStatusPath(path: unknown, reference: string): path is string {
  if (typeof path !== 'string' || !path.startsWith(visitStatusPrefix)) return false;
  return visitReferenceAndToken.exec(path.slice(visitStatusPrefix.length))?.[1] === reference;
}

export function isVisitClaimPath(path: unknown): path is string {
  return typeof path === 'string' && path.startsWith(visitClaimPrefix) && visitReferenceAndToken.test(path.slice(visitClaimPrefix.length));
}
