import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

type Exposure = 'public' | 'authenticated' | 'operator' | 'mcp_client' | 'signed_worker' | 'signed_webhook' | 'retired';
type Capability = {
  route: string;
  methods: string[];
  exposure: Exposure;
  capability: string;
  evidence: string[];
};

const appRoot = resolve(__dirname, '..');
const repositoryRoot = resolve(appRoot, '..');
const manifestPath = resolve(appRoot, 'config/capability-manifest.json');
const routeRoot = resolve(appRoot, 'app');
const allowedMethods = ['DELETE', 'GET', 'HEAD', 'OPTIONS', 'PATCH', 'POST', 'PUT'];
const allowedExposure: Exposure[] = ['public', 'authenticated', 'operator', 'mcp_client', 'signed_worker', 'signed_webhook', 'retired'];

function routeFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? routeFiles(path) : entry.name === 'route.ts' ? [path] : [];
  });
}

function routeForFile(file: string) {
  const route = `/${relative(routeRoot, dirname(file)).replaceAll('\\', '/')}`;
  return route === '/.' ? '/' : route;
}

function methodsForSource(source: string) {
  const methods = new Set<string>();
  for (const match of source.matchAll(/export\s+(?:async\s+)?function\s+(DELETE|GET|HEAD|OPTIONS|PATCH|POST|PUT)\b/g)) methods.add(match[1]);
  for (const match of source.matchAll(/export\s+const\s+(DELETE|GET|HEAD|OPTIONS|PATCH|POST|PUT)\s*=/g)) methods.add(match[1]);
  for (const match of source.matchAll(/\bas\s+(DELETE|GET|HEAD|OPTIONS|PATCH|POST|PUT)\b/g)) methods.add(match[1]);
  return [...methods].sort();
}

describe('HTTP capability manifest', () => {
  it('classifies every route and rejects stale or incomplete entries', () => {
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Capability[];
    const files = routeFiles(routeRoot);
    const actualRoutes = files.map(routeForFile).sort();
    const manifestRoutes = manifest.map((entry) => entry.route).sort();

    expect(new Set(manifestRoutes).size).toBe(manifestRoutes.length);
    expect(manifestRoutes).toEqual(actualRoutes);

    for (const entry of manifest) {
      expect(entry.capability.trim().length).toBeGreaterThan(4);
      expect(allowedExposure).toContain(entry.exposure);
      expect(entry.methods.length).toBeGreaterThan(0);
      expect(entry.methods.every((method) => allowedMethods.includes(method))).toBe(true);
      expect(entry.evidence.length).toBeGreaterThan(0);
      for (const evidence of entry.evidence) expect(existsSync(resolve(repositoryRoot, evidence))).toBe(true);

      const file = files.find((candidate) => routeForFile(candidate) === entry.route);
      expect(file).toBeDefined();
      const source = readFileSync(file!, 'utf8');
      expect(entry.methods.slice().sort()).toEqual(methodsForSource(source));

      if (['/api/visit-requests', '/api/visit-requests/owner'].includes(entry.route)) {
        expect(source).toMatch(/if\s*\(!visitRequestTestEnabled\(\)\)\s*return/);
      }
      if (['/api/visit-claims', '/api/visit-status', '/api/visit-status/renew'].includes(entry.route)) {
        expect(source).toContain('const operational = local ? null : operationalVisitAccessSettings()');
        expect(source).toContain('if (!local && !operational) return unavailable()');
        expect(source).toContain('matchesVisitRequestPilotOrigin');
      }
      if (entry.route === '/api/visit-requests/operational') {
        expect(entry.exposure).toBe('public');
        expect(source).toContain('operationalVisitIntakeSettings()');
        expect(readFileSync(resolve(appRoot, 'lib/visit-request-pilot.ts'), 'utf8')).toContain('CALMER_OPERATIONAL_VISIT_INTAKE_ENABLED');
        expect(source).toContain('denyWhenUnavailable: true');
        expect(source).toContain('matchesVisitRequestPilotOrigin');
      }
      if (entry.route === '/api/visit-requests/owner/access-invitation/[reference]') {
        expect(entry.exposure).toBe('operator');
        expect(source).toContain('CALMER_OPERATIONAL_VISIT_INVITATION_ENABLED');
        expect(source).toContain('operationalVisitAccessSettings');
      }
      if (entry.route === '/api/visit-status') {
        expect(source).toContain('CALMER_OPERATIONAL_VISIT_ARRIVAL_STATUS_ENABLED');
      }
      if (entry.route === '/api/visit-requests/pilot') {
        expect(entry.exposure).toBe('public');
        expect(source).toContain('!visitRequestPilotOpen()');
        expect(source).toContain('denyWhenUnavailable: true');
        expect(source).not.toContain('export async function GET');
      }
      if (entry.route === '/api/visit-requests/pilot/owner') {
        expect(entry.exposure).toBe('operator');
        expect(source).toContain('auth.user.id === settings.ownerId');
        expect(source).toContain("matchesVisitRequestPilotOrigin(request, settings.origin, 'PATCH')");
      }
      if (entry.route === '/api/visit-status/renew') {
        expect(entry.exposure).toBe('authenticated');
        expect(source).toContain('const local = visitStatusRenewalTestEnabled()');
        expect(source).toContain("eq('user_id', user.id)");
      }
      if (entry.route === '/api/visit-requests/feedback') {
        expect(entry.exposure).toBe('authenticated');
        expect(source).toContain('if (!visitBillingConsentTestEnabled()) return unavailable()');
        expect(source).toContain('isSameLocalVisitOrigin(request)');
        expect(source).toContain('verifiedVisitTrackingEmail(auth.user)');
        expect(source).toContain('readTestVisitReceipt(context.testReceipt, workflow.data)');
      }
      if (entry.route === '/api/visit-requests/change') {
        expect(entry.exposure).toBe('authenticated');
        expect(source).toContain('if (!visitChangeRequestTestEnabled()) return unavailable()');
        expect(source).toContain('isSameLocalVisitOrigin(request)');
        expect(source).toContain("eq('user_id', auth.user.id)");
      }
      if (entry.route === '/api/visit-billing/consent') {
        expect(source).toMatch(/if\s*\(!visitBillingConsentTestEnabled\(\)\)\s*return/);
      }
      if (entry.route === '/api/visit-billing/sandbox-setup') {
        expect(source).toContain('readVisitSandboxFixture()');
        expect(source).toContain('if (!fixture) return unavailable()');
        expect(source).toContain('isVisitSandboxOrigin(request)');
        expect(source).toContain("eq('user_id', user.id)");
      }
      if (entry.exposure === 'operator') {
        expect(source).toMatch(/verifyAdmin(?:Auth)?\s*\(/);
        expect(source).not.toMatch(/verifyProjectAccess\s*\(|verifyAuth\s*\(/);
      }
      if (entry.exposure === 'authenticated') {
        expect(source).toMatch(/verifyAuth\s*\(/);
        if (entry.route === '/api/visit-requests/existing-rehearsal/work-extension') {
          expect(source).toContain("role === 'owner' ? await verifyAdmin() : await verifyAuth()");
          expect(source).toContain("input.data.action === 'propose' ? 'owner' : 'customer'");
          expect(source).toContain('CALMER_EXISTING_REHEARSAL_OWNER_ID');
          expect(source).toContain('CALMER_EXISTING_REHEARSAL_CUSTOMER_ID');
        } else if (entry.route === '/api/visit-requests/operational/booking/[reference]') {
          expect(source).toContain("input.action === 'propose'");
          expect(source).toContain('const auth = isOwner ? await verifyAdmin() : await verifyAuth()');
          expect(source).toContain('verifiedOperationalVisitEmail');
          expect(source).toContain('operationalVisitBookingSettings()');
          expect(readFileSync(resolve(appRoot, 'lib/operational-visit-booking.ts'), 'utf8')).toContain('CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED');
        } else if (entry.route === '/api/visit-requests/operational/change/[reference]') {
          expect(source).toContain("input.action === 'suggest' || input.action === 'cancel' || input.action === 'dismiss'");
          expect(source).toContain('const auth = isOwner ? await verifyAdmin() : await verifyAuth()');
          expect(source).toContain('verifiedOperationalVisitEmail');
          expect(source).toContain('operationalVisitChangeSettings()');
          expect(readFileSync(resolve(appRoot, 'lib/operational-visit-change.ts'), 'utf8')).toContain('CALMER_OPERATIONAL_VISIT_CHANGE_ENABLED');
        } else expect(source).not.toMatch(/verifyAdmin(?:Auth)?\s*\(/);
      }
      if (entry.exposure === 'mcp_client') {
        expect(source).toMatch(/handleMcpRequest/);
      }
      if (entry.exposure === 'retired') {
        expect(source).toMatch(/status:\s*410/);
      }
      if (entry.exposure === 'signed_worker') {
        expect(source).toMatch(/verifySigned(?:AgentBridge|Worker)Request\s*\(/);
      }
      if (entry.exposure === 'signed_webhook') {
        expect(source).toMatch(/signature|verifyResendWebhook|Webhook\(/i);
      }
    }
  });
});
