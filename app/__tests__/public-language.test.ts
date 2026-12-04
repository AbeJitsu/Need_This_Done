import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  acceptPublicGeneratedCopy,
  findLongPublicSentences,
  hasBannedPublicReportTerm,
  isPublicCopyWithinLimit,
  isPublicCopyWithinHardLimit,
  PUBLIC_CORE_PROMISE,
  PUBLIC_REPORT_FALLBACK,
} from '@/lib/public-copy';
import { CALMER_OUTCOMES } from '@/lib/calmer-public';
import { PUBLIC_OFFERS } from '@/lib/public-offers';
import { RETAINED_ARTICLE_COPY } from '@/lib/public-article-copy';
import { defaultFAQContent, defaultPrivacyContent, defaultTermsContent } from '@/lib/default-page-content';
import { getBlogPost, getRetiredBlogDestination, listBlogPosts } from '@/lib/blog-content';
import {
  buildDeterministicAnalysis,
  buildExecutiveSummary,
  computeSiteScore,
  extractMetrics,
} from '@/lib/site-analyzer';

const appRoot = resolve(__dirname, '..');
const readApp = (path: string) => readFileSync(resolve(appRoot, path), 'utf8');

function textValues(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(textValues);
  if (value && typeof value === 'object') return Object.values(value).flatMap(textValues);
  return [];
}

describe('public language contract', () => {
  it('keeps the brand-led core promise centralized and within the sentence target', () => {
    expect(PUBLIC_CORE_PROMISE).toBe(
      'Make everyday life easier with practical home, technology and personal project assistance in Citrus County, Florida. One transparent rate.',
    );
    expect(isPublicCopyWithinLimit(PUBLIC_CORE_PROMISE)).toBe(true);
  });

  it('keeps the retired narrow brand promise out of active public copy', () => {
    const retiredPromise = 'NeedThisDone helps owners and founders fix one website problem or one repeated task.';
    const activePublicSources = [
      'lib/public-copy.ts',
      'components/home/HomePageClient.tsx',
      'components/services/ServicesPageClient.tsx',
      'components/public/OfferPage.tsx',
      'app/how-it-works/page.tsx',
      'app/about/page.tsx',
      'app/contact/page.tsx',
      'components/faq/FAQPageClient.tsx',
      'lib/page-config.ts',
    ].map(readApp).join('\n');

    expect(activePublicSources).not.toContain(retiredPromise);
  });

  it('presents one CALMER operator and keeps technology without inventing staff or client work', () => {
    const home = readApp('components/home/HomePageClient.tsx');
    const about = readApp('app/about/page.tsx');
    const work = readApp('components/work/WorkPageClient.tsx');
    expect(home).toContain('One dependable person');
    expect(home).toContain('Meet Abe Reyes');
    expect(about).toContain('Abe Reyes');
    expect(CALMER_OUTCOMES.find(({ id }) => id === 'technology')?.detail).toContain('websites');
    expect(CALMER_OUTCOMES.map(({ examples }) => examples.length)).toEqual([3, 3, 3, 3]);
    expect(work).toContain('NeedThisDone is my own project.');
    expect([home, about, work].join('\n')).not.toMatch(/Meet the team|Our clients|Trusted by|We are an agency/i);
  });

  it('labels CALMER examples without implying completed customer projects', () => {
    const publicSurfacePaths = [
      'components/home/HomePageClient.tsx',
      'components/services/ServicesPageClient.tsx',
      'components/work/WorkPageClient.tsx',
      'components/public/OfferPage.tsx',
      'components/public/ServiceIllustration.tsx',
      'components/public/PublicClosing.tsx',
      'components/public/PublicChrome.tsx',
      'components/public/PublicHeader.tsx',
      'app/about/page.tsx',
      'app/ada-compliance/page.tsx',
      'app/blog/page.tsx',
      'app/blog/[slug]/page.tsx',
      'app/contact/page.tsx',
      'app/faq/page.tsx',
      'app/how-it-works/page.tsx',
      'app/managed-automation/page.tsx',
      'app/pricing/page.tsx',
      'app/privacy/page.tsx',
      'app/services/page.tsx',
      'app/system/page.tsx',
      'app/terms/page.tsx',
      'app/website-fix/page.tsx',
      'app/work/page.tsx',
      'lib/public-capabilities.ts',
      'lib/public-offers.ts',
    ];
    const homePath = 'components/home/HomePageClient.tsx';
    const approvedHomeLabels = [
      'Illustrative visit ideas, not actual customer projects.',
    ];
    const home = readApp(homePath);
    for (const label of approvedHomeLabels) expect(home).toContain(label);
    expect(home).toContain("We review each task before acceptance.");
    const publicCopy = publicSurfacePaths.map(path => {
      const source = readApp(path);
      return path === homePath ? approvedHomeLabels.reduce((copy, label) => copy.replace(label, ''), source) : source;
    }).join('\n');
    const trustRiskPatterns = [
      /\billustrative\b/i,
      /\bhypothetical\b/i,
      /\bnot\b[\s\S]{0,80}\bcase stud(?:y|ies)\b/i,
      /\bnot\s+(?:customer|client)\s+results?\b/i,
      /\bnot\s+screenshots?\b/i,
      /\bwhat this could look like\b/i,
      /\bcould look like\b/i,
      /\b(?:does not|doesn't)\s+(?:represent|reflect)\s+(?:real|actual)\s+work\b/i,
      /\bnot\s+(?:a|an)\s+(?:real|actual)\s+(?:project|example)\b/i,
    ];
    const matches = trustRiskPatterns
      .filter((pattern) => pattern.test(publicCopy))
      .map((pattern) => pattern.source);

    expect(matches, 'Public copy must describe real capability and evidence directly.').toEqual([]);
    expect(publicCopy).toContain('NeedThisDone is my own project.');
  });

  it('keeps the future-work reassurance in the FAQ defaults', () => {
    expect(defaultFAQContent.items).toContainEqual({
      question: 'Can we discuss another piece of work later?',
      answer: 'The work starts with one clear piece so you can see what you are agreeing to. If something else would help, we can discuss it separately.',
    });
  });

  it('keeps retained article copy to short sentences while preserving code blocks', () => {
    for (const article of Object.values(RETAINED_ARTICLE_COPY)) {
      for (const field of [article.title, article.excerpt, article.meta_title, article.meta_description, article.content]) {
        expect(findLongPublicSentences(field)).toEqual([]);
      }
    }
  });

  it('serves the reviewed copy for the reviewed article routes', () => {
    const posts = listBlogPosts().filter((post) => post.slug in RETAINED_ARTICLE_COPY);
    expect(posts.map((post) => post.slug)).toEqual([
      'rewriting-copy-plain-language',
      'loading-tricks-feel-instant',
      'ai-context-budget-tips',
    ]);
    expect(posts.map((post) => post.title)).toEqual([
      'Plain-Language Copy Helps People Understand Technical Work',
      '4 Loading Tricks That Make a Site Feel Faster',
      'A Smaller AI Brief Works Better',
    ]);
  });

  it('keeps active notes free of singular operator voice', () => {
    for (const summary of listBlogPosts()) {
      const post = getBlogPost(summary.slug);
      expect(post).not.toBeNull();
      if (!post) continue;
      const publicText = [
        post.title,
        post.excerpt,
        post.content,
        post.meta_title,
        post.meta_description,
      ].filter(Boolean).join('\n');
      expect(publicText).not.toMatch(/\b(?:I|I['’]m|I['’]ll|I['’]ve|my|me)\b/);
    }
  });

  it('keeps legal and offer copy readable', () => {
    const legalCopy = [
      ...textValues(defaultPrivacyContent),
      ...textValues(defaultTermsContent),
    ];
    for (const value of legalCopy) expect(findLongPublicSentences(value)).toEqual([]);
    for (const offer of Object.values(PUBLIC_OFFERS)) {
      expect(findLongPublicSentences(`${offer.fit} ${offer.summary}`)).toEqual([]);
    }
  });

  it('rejects unsafe or overlong generated report prose', () => {
    expect(acceptPublicGeneratedCopy('Clear findings\u2014with next steps.', PUBLIC_REPORT_FALLBACK)).toBe(PUBLIC_REPORT_FALLBACK);
    expect(acceptPublicGeneratedCopy('Clear findings&mdash;with next steps.', PUBLIC_REPORT_FALLBACK)).toBe(PUBLIC_REPORT_FALLBACK);
    const long = 'This sentence has more than twenty words because generated report copy must stay short and clear for owners reading a limited website snapshot today.';
    expect(findLongPublicSentences(long)[0].words).toBeGreaterThan(20);
    expect(acceptPublicGeneratedCopy(long, PUBLIC_REPORT_FALLBACK)).toBe(PUBLIC_REPORT_FALLBACK);
    expect(acceptPublicGeneratedCopy('The site earned an A grade and carries legal risk.', PUBLIC_REPORT_FALLBACK)).toBe(PUBLIC_REPORT_FALLBACK);
    expect(hasBannedPublicReportTerm('This report is an accessibility certification.')).toBe(true);
    expect(isPublicCopyWithinHardLimit('One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty one two three four five six.')).toBe(false);
    expect(isPublicCopyWithinLimit('“One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty one two three four five six.”')).toBe(true);
  });

  it('keeps deterministic report summaries within the public language contract', () => {
    const html = '<html lang="en"><head><title>Example</title><meta name="description" content="A short page."></head><body><h1>Example</h1><p>One short paragraph.</p></body></html>';
    const metrics = [extractMetrics(html, 'https://example.com/')];
    const score = computeSiteScore(metrics);
    expect(findLongPublicSentences(buildExecutiveSummary(score, metrics))).toEqual([]);
    expect(findLongPublicSentences(buildDeterministicAnalysis(score))).toEqual([]);
    expect(hasBannedPublicReportTerm(buildExecutiveSummary(score, metrics))).toBe(false);
  });

  it('keeps offer names, prices, and intake destinations consistent', () => {
    expect(PUBLIC_OFFERS['website-improvement']).toMatchObject({
      name: 'Website Fix',
      price: '$500 total',
      contactHref: '/contact?offer=website-fix',
      detailHref: '/website-fix',
    });
    expect(PUBLIC_OFFERS['ai-operator']).toMatchObject({
      name: 'Managed Automation',
      price: 'Priced by proposal',
      contactHref: '/contact?offer=managed-automation',
      detailHref: '/managed-automation',
    });
    expect(PUBLIC_OFFERS['website-improvement'].summary).toContain(PUBLIC_CORE_PROMISE);
    expect(PUBLIC_OFFERS['ai-operator'].summary).toContain(PUBLIC_CORE_PROMISE);
    expect(readApp('lib/page-config.ts')).toContain('$250 manual invoice for Website Fix');
    expect(readApp('lib/page-config.ts')).toContain('No automatic renewal');
  });

  it('removes unsupported claims from public report and tool surfaces', () => {
    const publicSources = [
      'components/report/AccessibilityCallout.tsx',
      'components/report/ReportHero.tsx',
      'components/report/ScoreBreakdown.tsx',
    ].map(readApp).join('\n');

    expect(publicSources).not.toMatch(/lawsuit|legal risk|AI[- ]powered|\bgrade\b|certif(?:y|ication|ied)/i);
    expect(publicSources).not.toContain('100-point');
  });

  it('keeps the contact preview honest and does not collect inquiries yet', () => {
    const contact = readApp('app/contact/page.tsx');
    expect(contact).toContain('This page doesn’t send a message.');
    expect(contact).toContain('href={CALMER_VISIT_ACTION.href}');
    expect(contact).toContain('href="/services"');
    expect(contact).toContain('href="/faq"');
    expect(contact).not.toMatch(/<form\b|<input\b|<textarea\b|fetch\(/);
  });

  it('keeps internal system terms out of the public explanation', () => {
    const system = readApp('app/system/page.tsx');
    const privateStatus = readApp('components/dashboard/SystemStatusPanel.tsx');

    expect(system).not.toMatch(/Hermes|OpenClaw|Codex|worktree|MCP|Supabase|Redis|Upstash Vector|Technical map|Evidence:/i);
    expect(system).not.toContain('SYSTEM_PROOF_LANES');
    expect(privateStatus).toContain('SYSTEM_PROOF_LANES');
    expect(privateStatus).toContain('Evidence:');
  });

  it('keeps legacy redirect destinations unchanged', () => {
    expect(readApp('app/guide/page.tsx')).toContain("permanentRedirect('/faq')");
    expect(readApp('app/resume/page.tsx')).toContain("permanentRedirect('/work')");
    expect(readApp('app/build/page.tsx')).toContain("permanentRedirect('/contact?offer=website-fix')");
    expect(readApp('app/build/success/page.tsx')).toContain("permanentRedirect('/contact?offer=website-improvement')");
    expect(getRetiredBlogDestination('combat-medic-to-code-military-discipline-development')).toBe('/work');
    expect(getRetiredBlogDestination('rag-supabase-pgvector-nextjs-tutorial')).toBe('/services');
    expect(getRetiredBlogDestination('polish-day')).toBe('/blog');
  });
});
