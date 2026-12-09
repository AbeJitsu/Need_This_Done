import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizePublicOfferId, PUBLIC_OFFERS } from '@/lib/public-offers';
import {
  PUBLIC_NAVIGATION,
  PUBLIC_FOOTER_GROUPS,
  PUBLIC_PRIMARY_ACTION,
} from '@/lib/public-journey';
import { contrastRatio } from '@/lib/wcag-contrast';
import { PUBLIC_BRAND_TITLE } from '@/lib/public-copy';
import { CALMER_BRAND, CALMER_NAVIGATION, CALMER_PRINCIPLES, CALMER_SERVICE_GROUPS, CALMER_VISIT_ACTION, calculateCalmerLaborCents, estimateCalmerVisit } from '@/lib/calmer-public';
import { seoConfig } from '@/lib/seo-config';

const appRoot = resolve(__dirname, '..');
const repositoryRoot = resolve(appRoot, '..');
const source = (path: string) => readFileSync(resolve(appRoot, path), 'utf8').replace(/\s+/g, ' ');

describe('CALMER preview and retained legacy contracts', () => {
  it('introduces home and digital services without claiming live bookings', () => {
    const home = source('components/home/HomePageClient.tsx');
    expect(home).toContain('CALMER_BRAND.tagline');
    expect(home).toContain('CALMER_OUTCOMES');
    expect(home).toContain('<CalmerQuoteRequest testSubmissionEnabled=');
    expect(source('lib/calmer-public.ts')).toContain('Bookings are not open yet. Opening soon.');
    expect(source('components/public/CalmerQuoteRequest.tsx')).toContain('CALMER_BOOKING_COMING_SOON');
    expect(home).toContain('href="/philosophy"');
    expect(CALMER_SERVICE_GROUPS.some(service => service.name.includes('Websites'))).toBe(true);
    expect(CALMER_SERVICE_GROUPS.some(service => service.name.includes('hardware'))).toBe(true);
  });

  it('uses the CALMER preview navigation and preserves the legacy journey contract', () => {
    expect(CALMER_NAVIGATION.map(link => link.href)).toEqual(['/services', '/pricing', '/how-it-works', '/about', '/faq']);
    expect(CALMER_VISIT_ACTION.href).toBe('/#request-visit');
    expect(source('components/public/PublicHeader.tsx')).toContain('CALMER_NAVIGATION');
    expect(source('components/public/PublicFooter.tsx')).toContain('CALMER_NAVIGATION');
    expect(PUBLIC_NAVIGATION.map(link => link.href)).toEqual(['/work', '/examples', '/how-it-works', '/about', '/blog']);
    expect(PUBLIC_PRIMARY_ACTION.href).toBe('/contact');
    expect(PUBLIC_FOOTER_GROUPS.flatMap(group => group.links.map(link => link.href))).toContain('/privacy');
  });

  it('provides the agreed visit estimates and rejects unsupported durations', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(estimateCalmerVisit)).toEqual([100, 160, 220, 280, 340, 400, 460, 520]);
    for (const hours of [0, 1.5, 8.01, 9, NaN, Infinity]) expect(estimateCalmerVisit(hours)).toBeNull();
    for (const [seconds, cents] of [[0, 10000], [2700, 10000], [3659, 10000], [3660, 10100], [4500, 11500], [7800, 17000], [14400, 28000], [28800, 52000]]) expect(calculateCalmerLaborCents(seconds)).toBe(cents);
    for (const seconds of [-1, 0.5, 28801, NaN, Infinity]) expect(calculateCalmerLaborCents(seconds)).toBeNull();
    const pricing = source('components/pricing/UnifiedPricingPage.tsx');
    expect(pricing).toContain('MeteredVisitEstimate');
    expect(source('components/public/MeteredVisitEstimate.tsx')).toContain('aria-live="polite"');
    expect(pricing).not.toContain('OfferComparison');
    const home = source('components/home/HomePageClient.tsx');
    for (const id of ['services', 'pricing', 'request-visit']) expect(home).toContain('id="' + id + '"');
  });

  it('labels the optional system background as a paused unproven experiment', () => {
    const system = source('app/system/page.tsx');
    expect(system).toContain('Paused experiment');
    expect(system).toContain('A complete live execution workflow remains unproven.');
    expect(system).toContain('These are design goals.');
    expect(system).toContain('I have paused expansion');
    expect(system).toContain('Explore the working examples');
    expect(system).not.toContain('SYSTEM_PROOF_LANES');
    expect(system).not.toMatch(/MCP|Supabase|Hermes|Redis|OpenClaw|Vector memory|Evidence:/i);
    expect(system).not.toMatch(/href=["']https:\/\/github\.com/);
    expect(system).toContain('alternates: { canonical: "/system" }');
  });

  it('keeps legacy offer aliases compatible while de-emphasizing them in the portfolio', () => {
    expect(PUBLIC_OFFERS['website-improvement']).toMatchObject({ name: 'Website Fix', contactHref: '/contact?offer=website-fix', price: '$500 total' });
    expect(PUBLIC_OFFERS['ai-operator']).toMatchObject({ name: 'Managed Automation', contactHref: '/contact?offer=managed-automation', price: 'Priced by proposal' });
    expect(normalizePublicOfferId('website-fix')).toBe('website-improvement');
    expect(normalizePublicOfferId('managed-automation')).toBe('ai-operator');
  });

  it('keeps appointment and contact previews separate from legacy submissions', () => {
    const contact = source('app/contact/page.tsx');
    const quote = source('components/public/CalmerQuoteRequest.tsx');
    expect(contact).toContain('CALMER_BOOKING_COMING_SOON');
    expect(contact).toContain('This page doesn’t send a message.');
    expect(contact).not.toContain('/api/projects');
    expect(quote).toContain('Nothing is sent, saved or charged.');
    expect(quote).toContain('Review quote request');
    expect(quote).toContain('calculateCalmerLaborCents(draft.minutes * 60)');
    expect(quote).toContain('.format(cents / 100)');
    expect(quote).toContain("requestPilotOpen ? '/api/visit-requests/pilot' : '/api/visit-requests'");
    expect(quote).toContain("operationalIntakeOpen ? '/api/visit-requests/operational'");
    expect(quote).toContain("operationalIntakeOpen = false");
    expect(quote).toContain('requestPilotOpen = false');
    expect(source('app/api/visit-requests/pilot/route.ts')).toContain('!visitRequestPilotOpen()');
    expect(quote).not.toMatch(/localStorage|sessionStorage/);
    expect(source('lib/visit-request-test-mode.ts')).toContain('http://127.0.0.1:54321');
    expect(source('app/booking/page.tsx')).toContain('<CalmerQuoteRequest testSubmissionEnabled=');
    expect(source('components/home/HomePageClient.tsx')).toContain('<CalmerQuoteRequest testSubmissionEnabled=');
    expect(source('components/public/PublicChrome.tsx')).toContain('CALMER_HELP_ACTION');
  });

  it('distinguishes working examples from one inspectable independent project', () => {
    const services = source('components/services/ServicesPageClient.tsx');
    const work = source('components/work/WorkPageClient.tsx');
    const home = source('components/home/HomePageClient.tsx');
    expect(services).toContain('CALMER_SERVICE_GROUPS');
    expect(services).toContain('service.examples.map');
    expect(services).toContain('licensed electrician');
    expect(CALMER_SERVICE_GROUPS.every(group => group.examples.length >= 3)).toBe(true);
    expect(services).not.toContain('PUBLIC_OFFERS');
    expect(work).toContain('NeedThisDone is my own project.');
    expect(work).toContain('interface-craft.webp');
    expect(work.match(/<article\b/g)).toHaveLength(1);
    expect(work).toContain('The separate agent-execution experiment is paused');
    expect(work).toContain('EXAMPLE_SOURCE');
    expect(home).toContain('CALMER_OUTCOMES');
    expect(home).not.toContain('TaskBoard compact');
  });

  it('gives About and How It Works distinct portfolio jobs', () => {
    const howItWorks = source('app/how-it-works/page.tsx');
    const about = source('app/about/page.tsx');
    expect(howItWorks).toContain('CALMER_STEPS');
    expect(howItWorks).toContain('{CALMER_REQUEST_MESSAGE}');
    expect(about).toContain('Meet Abe.');
    expect(about).toContain('technology support');
    expect(about).toContain('href="/philosophy"');
    expect(CALMER_PRINCIPLES.map(principle => principle.letter).join('')).toBe('CALMER');
    expect(source('app/philosophy/page.tsx')).toContain('not rules imposed on customers');
    expect(about).not.toContain('Meet the team');
  });

  it('keeps public styles scoped away from the authenticated interface', () => {
    expect(source('components/public/PublicChrome.tsx')).toContain('className="public-shell"');
    expect(source('app/globals.css')).toContain('.public-shell');
    expect(source('components/public/PublicChrome.tsx')).toContain('if (isPrivate)');
    expect(source('components/public/PublicChrome.tsx')).not.toContain('HomeJourneyProgress');
    expect(source('app/globals.css')).not.toContain('homepage-journey-progress');
    expect(source('components/public/PublicHeader.tsx')).not.toContain('href="/login"');
    expect(source('components/public/PublicFooter.tsx')).toContain('href={CALMER_OWNER_ACCESS.href}');
    expect(source('lib/calmer-public.ts')).toContain('href: "/login?next=/admin/operations"');
    expect(source('app/layout.tsx')).toContain('portfolio.css');
  });

  it('keeps the editorial palette readable and honors reduced motion', () => {
    for (const [foreground, background] of [
      ['#53665a', '#f6f3ec'], ['#286349', '#f6f3ec'], ['#ffffff', '#236247'],
      ['#183229', '#e8e2d5'], ['#dce8dd', '#18372e'],
    ]) expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(4.5);
    const styles = source('app/globals.css');
    expect(styles).toContain('@media (prefers-reduced-motion: reduce)');
    expect(styles).toContain('scroll-behavior: auto');
  });

  it('keeps the public front door separate from the assistant roadmap', () => {
    const readme = readFileSync(resolve(repositoryRoot, 'README.md'), 'utf8');
    const roadmap = readFileSync(resolve(repositoryRoot, 'ROADMAP.md'), 'utf8');
    expect(readme).toContain('# CALMER Home Services');
    expect(readme).toContain('## Public website and private assistant');
    expect(roadmap).toContain('Master Roadmap');
    expect(roadmap).toContain('Historical reference');
    expect(readme).toContain('The earlier private assistant experiment is paused.');
  });

  it('uses CALMER metadata and blocks preview indexing', () => {
    expect(CALMER_BRAND.tagline).toBe('A little help. A calmer life.');
    expect(PUBLIC_BRAND_TITLE).toContain(CALMER_BRAND.tagline);
    expect(source('components/public/PublicHeader.tsx')).toContain('CALMER_BRAND.tagline');
    expect(source('components/public/PublicFooter.tsx')).toContain('CALMER_BRAND.tagline');
    expect(CALMER_BRAND.name).toBe('NeedThisDone.com');
    expect(source('app/layout.tsx')).toContain('PUBLIC_BRAND_TITLE');
    expect(seoConfig.description).toContain('Citrus County');
    expect(source('app/layout.tsx')).toContain('index: false');
  });
});
