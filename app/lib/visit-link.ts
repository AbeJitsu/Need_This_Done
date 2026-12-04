// Safe to share between the client UI and the server's test email renderer.
export const visitReferenceAndToken = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;
export const visitReference = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const visitPanelId = (reference: string) => 'visit-' + reference;
export const visitClaimPrefix = '/visit/claim#';

export function isVisitClaimPath(path: unknown): path is string {
  return typeof path === 'string' && path.startsWith(visitClaimPrefix) && visitReferenceAndToken.test(path.slice(visitClaimPrefix.length));
}
