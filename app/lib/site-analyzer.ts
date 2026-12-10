/**
 * Site Analyzer Library
 *
 * Core analysis engine extracted from the CLI prototype. Importable by
 * API routes, scripts, and any other consumer.
 *
 * Uses parse5 to read static HTML without executing scripts or loading resources.
 */

import { generateText } from 'ai';
import { openai } from '@ai-sdk/openai';
import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes } from 'parse5';
import { parsePublicHttpUrl } from '@/lib/public-url';
import { acceptPublicGeneratedCopy } from '@/lib/public-copy';

// ============================================
// TYPES
// ============================================

export interface AccessibilityMetrics {
  hasLangAttribute: boolean;
  langValue: string | null;
  hasSkipNav: boolean;
  landmarks: { main: number; nav: number; header: number; footer: number; complementary: number };
  formLabels: { total: number; labeled: number; unlabeled: string[] };
  emptyInteractives: string[];
  genericLinkText: string[];
  positiveTabindex: number;
  autoplayMedia: number;
  missingAutocomplete: string[];
  altTextIssues: { emptyAlt: number; longAlt: number };
}

export interface TechnicalMetrics {
  url: string;
  httpStatus: number;
  https: boolean;
  title: string | null;
  metaDescription: string | null;
  hasViewportMeta: boolean;
  wordCount: number;
  readingLevel: string;
  headings: { tag: string; text: string }[];
  h1Count: number;
  headingHierarchyGaps: string[];
  images: { total: number; withAlt: number; withoutAlt: number; altCoverage: string; svgCount: number; bgImageCount: number; pictureCount: number };
  links: { internal: number; external: number; total: number };
  ctas: string[];
  metaCompleteness: { title: boolean; description: boolean; viewport: boolean; ogTitle: boolean; ogDescription: boolean; ogImage: boolean };
  accessibility: AccessibilityMetrics;
}

export interface ScoreBreakdown {
  total: number;
  grade: string;
  categories: { name: string; earned: number; possible: number; note: string }[];
}

export interface SiteReport {
  url: string;
  score: number;
  grade: string;
  categories: ScoreBreakdown['categories'];
  executiveSummary: string;
  aiAnalysis: string;
  metrics: TechnicalMetrics[];
  pagesCrawled: number;
}

interface PageData {
  url: string;
  metrics: TechnicalMetrics;
  content: string;
}

// ============================================
// HTML FETCHING
// ============================================

export async function fetchHTML(url: string): Promise<{ html: string; status: number; url: string }> {
  let target = await parsePublicHttpUrl(url);

  for (let redirects = 0; redirects <= 5; redirects++) {
    const response = await fetch(target, {
      headers: {
        'User-Agent': 'NeedThisDone-SiteReviewer/1.0',
        'Accept': 'text/html,application/xhtml+xml',
      },
      redirect: 'manual',
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error('Website returned a redirect without a location.');
      if (redirects === 5) throw new Error('Website redirected too many times.');

      target = await parsePublicHttpUrl(new URL(location, target).href);
      continue;
    }

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
      throw new Error('Website did not return an HTML page.');
    }

    return { html: await response.text(), status: response.status, url: target.href };
  }

  throw new Error('Website redirected too many times.');
}

// ============================================
// TEXT EXTRACTION HELPERS
// ============================================

const INLINE_TAGS = new Set([
  'span', 'a', 'em', 'strong', 'b', 'i', 'u', 'mark', 'small', 'sub', 'sup',
  'abbr', 'cite', 'code', 'kbd', 'samp', 'var', 'time', 'data', 'label',
]);

type HtmlElement = DefaultTreeAdapterTypes.Element;
type HtmlParent = DefaultTreeAdapterTypes.ParentNode;

const isElement = defaultTreeAdapter.isElementNode;
const isText = defaultTreeAdapter.isTextNode;
const tag = (node: HtmlElement) => node.tagName.toLowerCase();
const attr = (node: HtmlElement | undefined, name: string) => node?.attrs.find(
  attribute => !attribute.namespace && attribute.name === name,
)?.value;

function* descendants(parent: HtmlParent, skip?: (node: HtmlElement) => boolean) {
  const stack = [...parent.childNodes].reverse();
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (isElement(node) && skip?.(node)) continue;
    yield node;
    if (isElement(node)) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]);
    }
  }
}

function hasAncestor(node: HtmlElement, matches: (node: HtmlElement) => boolean) {
  for (let parent = node.parentNode; parent && isElement(parent); parent = parent.parentNode) {
    if (matches(parent)) return true;
  }
  return false;
}

function elements(parent: HtmlParent) {
  return Array.from(descendants(parent)).filter(isElement);
}

const nonTextTags = new Set(['script', 'style']);
const metricHiddenTags = new Set(['script', 'style', 'noscript', 'svg', 'nav', 'template']);
const promptHiddenTags = new Set(['script', 'style', 'noscript', 'svg', 'iframe', 'template']);
const blockTags = new Set(['p', 'div', 'section', 'article', 'li', 'tr', 'blockquote', 'header',
  'footer', 'main', 'aside', 'figure']);
const headingTag = /^h[1-6]$/;

function getCleanText(el: HtmlElement, exclusions = nonTextTags): string {
  const parts: string[] = [];
  for (const child of descendants(el, node => exclusions.has(tag(node)))) {
    if (isText(child) && child.value.trim()) parts.push(child.value.trim());
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function textContent(root: HtmlParent | undefined, exclusions = new Set<string>()) {
  if (!root) return '';
  const parts: string[] = [];
  for (const node of descendants(root, child => exclusions.has(tag(child)))) {
    if (isText(node)) parts.push(node.value);
  }
  return parts.join('');
}

// ============================================
// READABILITY (Flesch-Kincaid approximation)
// ============================================

function countSyllables(word: string): number {
  word = word.toLowerCase().replace(/[^a-z]/g, '');
  if (word.length <= 3) return 1;
  word = word.replace(/e$/, '');
  const vowelGroups = word.match(/[aeiouy]+/g);
  const count = vowelGroups ? vowelGroups.length : 1;
  return Math.max(1, count);
}

function computeReadingLevel(text: string): string {
  const sentences = text.split(/[.!?]+/).filter((s) => s.trim().length > 0);
  const words = text.split(/\s+/).filter((w) => w.length > 0);

  if (sentences.length === 0 || words.length === 0) return 'N/A';

  const totalSyllables = words.reduce((sum, w) => sum + countSyllables(w), 0);
  const avgWordsPerSentence = words.length / sentences.length;
  const avgSyllablesPerWord = totalSyllables / words.length;

  const grade = 0.39 * avgWordsPerSentence + 11.8 * avgSyllablesPerWord - 15.59;
  const clampedGrade = Math.max(1, Math.min(18, Math.round(grade)));

  if (clampedGrade <= 6) return `Grade ${clampedGrade} (Easy; useful for general audience)`;
  if (clampedGrade <= 8) return `Grade ${clampedGrade} (Conversational; good for most websites)`;
  if (clampedGrade <= 12) return `Grade ${clampedGrade} (Moderate; may lose some readers)`;
  return `Grade ${clampedGrade} (Complex; consider simplifying)`;
}

// ============================================
// CONTENT EXTRACTION (static HTML)
// ============================================

export function extractMetrics(html: string, url: string, httpStatus: number): TechnicalMetrics {
  const all = elements(parse(html));
  const tags = (name: string) => all.filter(el => tag(el) === name);
  const parsedUrl = new URL(url);

  // Title & meta tags
  const title = tags('title').map(node => textContent(node)).join('').trim() || null;
  const metas = tags('meta');
  const meta = (key: 'name' | 'property', value: string) => metas.find(node => attr(node, key) === value);
  const metaDescription = attr(meta('name', 'description'), 'content') || null;
  const hasViewportMeta = !!meta('name', 'viewport');
  const ogTitle = attr(meta('property', 'og:title'), 'content') || null;
  const ogDescription = attr(meta('property', 'og:description'), 'content') || null;
  const ogImage = attr(meta('property', 'og:image'), 'content') || null;

  // Headings
  const headings: { tag: string; text: string }[] = [];
  all.filter(el => headingTag.test(tag(el))).forEach(el => {
    const text = getCleanText(el);
    if (text) headings.push({ tag: el.tagName.toLowerCase(), text });
  });

  const h1Count = headings.filter((h) => h.tag === 'h1').length;

  // Heading hierarchy gap detection
  const headingHierarchyGaps: string[] = [];
  for (let i = 1; i < headings.length; i++) {
    const prevLevel = parseInt(headings[i - 1].tag[1]);
    const currLevel = parseInt(headings[i].tag[1]);
    if (currLevel > prevLevel + 1) {
      headingHierarchyGaps.push(`${headings[i - 1].tag} → ${headings[i].tag} (skipped ${currLevel - prevLevel - 1} level(s))`);
    }
  }

  // Images
  const allImages = tags('img');
  const withAlt = allImages.filter((img) => {
    const alt = attr(img, 'alt');
    return alt && alt.trim().length > 0;
  });
  const svgCount = tags('svg').length;
  const pictureCount = tags('picture').length;
  let bgImageCount = 0;
  all.filter(el => attr(el, 'style') !== undefined).forEach(el => {
    const style = attr(el, 'style') || '';
    if (/background(-image)?\s*:/.test(style) && style.includes('url(')) {
      bgImageCount++;
    }
  });

  // Links
  let internalCount = 0;
  let externalCount = 0;

  const links = tags('a').filter(el => attr(el, 'href') !== undefined);
  links.forEach(a => {
    const href = attr(a, 'href') || '';
    if (href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
    try {
      const linkUrl = new URL(href, url);
      if (linkUrl.hostname === parsedUrl.hostname) {
        internalCount++;
      } else {
        externalCount++;
      }
    } catch {
      internalCount++;
    }
  });

  // Walk the body, skipping non-content subtrees.
  const visibleText = textContent(tags('body')[0], metricHiddenTags).replace(/\s+/g, ' ').trim();
  const wordCount = visibleText.split(/\s+/).filter((w) => w.length > 0).length;

  const readingLevel = computeReadingLevel(visibleText);

  // ── Accessibility checks (WCAG 2.1 AA, static HTML only) ──

  const langValue = attr(tags('html')[0], 'lang')?.trim() || null;
  const hasLangAttribute = !!langValue;

  const hasSkipNav = all.some(el => {
    const classes = attr(el, 'class') || '';
    const classList = classes.split(/\s+/);
    const href = attr(el, 'href') || '';
    return classes.includes('skip-to') || (tag(el) === 'a' && (
      href.startsWith('#main') || href.startsWith('#content') || href === '#skip'
      || classList.includes('skip-nav') || classList.includes('skip-link')
    ));
  });

  const countLandmark = (name: string, role: string) => all.filter(
    el => tag(el) === name || attr(el, 'role') === role,
  ).length;
  const landmarks = {
    main: countLandmark('main', 'main'),
    nav: countLandmark('nav', 'navigation'),
    header: countLandmark('header', 'banner'),
    footer: countLandmark('footer', 'contentinfo'),
    complementary: countLandmark('aside', 'complementary'),
  };

  const excludedTypes = new Set(['hidden', 'submit', 'button', 'reset']);
  const formInputs = all.filter(el => tag(el) === 'select' || tag(el) === 'textarea'
    || (tag(el) === 'input' && !excludedTypes.has((attr(el, 'type') || '').toLowerCase())));
  const labelTargets = new Set(tags('label').map(el => attr(el, 'for')));
  const unlabeledInputs: string[] = [];
  formInputs.forEach((input) => {
    const id = attr(input, 'id');
    const hasLabel = !!(
      attr(input, 'aria-label') ||
      attr(input, 'aria-labelledby') ||
      attr(input, 'title') ||
      (id && labelTargets.has(id)) ||
      hasAncestor(input, node => tag(node) === 'label')
    );
    if (!hasLabel) {
      const type = attr(input, 'type') || input.tagName.toLowerCase();
      const name = attr(input, 'name') || attr(input, 'placeholder') || 'unnamed';
      unlabeledInputs.push(`${type}[${name}]`);
    }
  });
  const formLabels = { total: formInputs.length, labeled: formInputs.length - unlabeledInputs.length, unlabeled: unlabeledInputs };

  const emptyInteractives: string[] = [];
  all.filter(el => (tag(el) === 'a' && attr(el, 'href') !== undefined) || tag(el) === 'button'
    || attr(el, 'role') === 'button' || attr(el, 'role') === 'link').forEach(el => {
    const text = getCleanText(el).trim();
    const ariaLabel = attr(el, 'aria-label')?.trim();
    const ariaLabelledBy = attr(el, 'aria-labelledby');
    const children = elements(el);
    const hasImgAlt = children.some(node => tag(node) === 'img' && !!attr(node, 'alt'));
    const hasSvgTitle = children.some(node => tag(node) === 'title'
      && hasAncestor(node, ancestor => tag(ancestor) === 'svg'));
    if (!text && !ariaLabel && !ariaLabelledBy && !hasImgAlt && !hasSvgTitle) {
      const tag = el.tagName.toLowerCase();
      const href = attr(el, 'href') || '';
      const cls = (attr(el, 'class') || '').split(' ').slice(0, 2).join('.');
      emptyInteractives.push(`<${tag}${cls ? '.' + cls : ''}${href ? ' href="' + href.slice(0, 40) + '"' : ''}>`);
    }
  });

  const GENERIC_PATTERNS = /^(click here|here|read more|learn more|more|link|go|continue|details|info)$/i;
  const genericLinkText: string[] = [];
  links.forEach(a => {
    const text = getCleanText(a).trim();
    if (GENERIC_PATTERNS.test(text)) {
      const href = attr(a, 'href') || '';
      genericLinkText.push(`"${text}" → ${href.slice(0, 50)}`);
    }
  });

  let positiveTabindex = 0;
  all.filter(el => attr(el, 'tabindex') !== undefined).forEach(el => {
    const val = parseInt(attr(el, 'tabindex') || '0', 10);
    if (val > 0) positiveTabindex++;
  });

  const AUTOCOMPLETE_TYPES = new Set(['text', 'email', 'tel', 'url', 'search']);
  const PERSONAL_NAMES = /\b(name|email|phone|tel|address|city|state|zip|postal|country|street)\b/i;
  const missingAutocomplete: string[] = [];
  formInputs.forEach((input) => {
    const type = attr(input, 'type') || 'text';
    const name = attr(input, 'name') || '';
    const id = attr(input, 'id') || '';
    if (AUTOCOMPLETE_TYPES.has(type) && PERSONAL_NAMES.test(name + ' ' + id)) {
      if (!attr(input, 'autocomplete')) {
        missingAutocomplete.push(`${type}[${name || id}]`);
      }
    }
  });

  let autoplayMedia = 0;
  all.filter(el => (tag(el) === 'video' || tag(el) === 'audio')
    && attr(el, 'autoplay') !== undefined).forEach(el => {
    if (attr(el, 'muted') === undefined) autoplayMedia++;
  });

  let emptyAlt = 0;
  let longAlt = 0;
  allImages.forEach((img) => {
    const alt = attr(img, 'alt');
    if (alt === '') {
      const src = attr(img, 'src') || '';
      const isLikelyContent = attr(img, 'role') === 'img' || /logo|hero|product|team|photo/i.test(src);
      if (isLikelyContent) emptyAlt++;
    } else if (alt && alt.length > 125) {
      longAlt++;
    }
  });

  const accessibility: AccessibilityMetrics = {
    hasLangAttribute, langValue, hasSkipNav, landmarks, formLabels,
    emptyInteractives, genericLinkText, positiveTabindex, autoplayMedia,
    missingAutocomplete, altTextIssues: { emptyAlt, longAlt },
  };

  // CTA detection
  const ctas: string[] = [];
  all.filter(el => ['a', 'button'].includes(tag(el)) || attr(el, 'role') === 'button').forEach(el => {
    let text = getCleanText(el);
    if (text.length > 2 && text.length < 80) {
      if (text.includes('?')) return;
      if (text.split(/\s+/).length > 10) return;
      text = text.replace(/^\d+\s+/, '');
      const actionWords = /\b(get|start|book|schedule|contact|buy|order|sign up|join|try|learn|download|request|claim|grab|reserve)\b/i;
      if (actionWords.test(text)) {
        ctas.push(text);
      }
    }
  });

  return {
    url, httpStatus,
    https: parsedUrl.protocol === 'https:',
    title, metaDescription, hasViewportMeta, wordCount, readingLevel,
    headings, h1Count, headingHierarchyGaps,
    images: {
      total: allImages.length, withAlt: withAlt.length,
      withoutAlt: allImages.length - withAlt.length,
      altCoverage: allImages.length > 0
        ? `${Math.round((withAlt.length / allImages.length) * 100)}%`
        : 'N/A (no <img>)',
      svgCount, bgImageCount, pictureCount,
    },
    links: { internal: internalCount, external: externalCount, total: internalCount + externalCount },
    ctas: Array.from(new Set(ctas)),
    metaCompleteness: {
      title: !!title, description: !!metaDescription, viewport: hasViewportMeta,
      ogTitle: !!ogTitle, ogDescription: !!ogDescription, ogImage: !!ogImage,
    },
    accessibility,
  };
}

// ============================================
// EXTRACT VISIBLE TEXT FOR AI PROMPT
// ============================================

export function extractVisibleContent(html: string, _url: string, maxChars: number = 2000): string {
  const body = elements(parse(html)).find(node => tag(node) === 'body');
  const parts: string[] = [];
  const stack: (DefaultTreeAdapterTypes.ChildNode | '\n')[] = (body?.childNodes ?? []).slice().reverse();

  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node === '\n') { parts.push('\n'); continue; }
    if (isText(node)) {
      const text = node.value.trim();
      if (text) parts.push(text);
      continue;
    }
    if (!isElement(node)) continue;

    const name = tag(node);
    if (promptHiddenTags.has(name)) continue;
    const style = attr(node, 'style') || '';
    if (style.includes('display: none') || style.includes('display:none')) continue;
    if (style.includes('visibility: hidden') || style.includes('visibility:hidden')) continue;

    if (name === 'br') { parts.push('\n'); continue; }
    if (headingTag.test(name)) {
      const text = getCleanText(node, promptHiddenTags);
      if (text) { parts.push(`\n\n[${name.toUpperCase()}] ${text}\n`); continue; }
    }

    if (blockTags.has(name)) {
      parts.push('\n');
      stack.push('\n');
    }
    if (INLINE_TAGS.has(name)) parts.push(' ');
    for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]);
  }

  return parts.join('')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\s+|\s+$/gm, '')
    .trim()
    .slice(0, maxChars);
}

// ============================================
// MULTI-PAGE CRAWL — Discover nav-linked pages
// ============================================

export function discoverNavPages(html: string, baseUrl: string): string[] {
  const all = elements(parse(html));
  const parsedBase = new URL(baseUrl);

  const seen = new Set<string>();
  const pages: string[] = [];

  const homepageUrl = `${parsedBase.origin}/`;
  seen.add(homepageUrl);
  pages.push(homepageUrl);

  const SKIP_PATHS = new Set(['/cart', '/wishlist', '/checkout', '/login', '/signup', '/register', '/privacy', '/terms', '/cookie-policy']);

  const navTags = new Set(['header', 'nav', 'footer']);
  all.filter(el => tag(el) === 'a' && attr(el, 'href') !== undefined
    && hasAncestor(el, ancestor => navTags.has(tag(ancestor)))).forEach(a => {
    const href = attr(a, 'href') || '';
    if (href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) return;

    try {
      const linkUrl = new URL(href, baseUrl);
      if (linkUrl.hostname !== parsedBase.hostname) return;

      const path = linkUrl.pathname.replace(/\/$/, '') || '/';
      if (SKIP_PATHS.has(path)) return;

      linkUrl.hash = '';
      const normalized = linkUrl.href.replace(/\/$/, '') || linkUrl.origin;

      if (seen.has(normalized) || seen.has(normalized + '/')) return;
      seen.add(normalized);

      pages.push(linkUrl.href);
    } catch {
      // Malformed URL — skip
    }
  });

  return pages;
}

// ============================================
// AI EVALUATION PROMPT
// ============================================

export function buildTechnicalFindings(allMetrics: TechnicalMetrics[], _score: ScoreBreakdown): string {
  const lines: string[] = [];

  for (const category of _score.categories) {
    if (category.earned < category.possible) {
      lines.push(`- ${category.name}: ${category.note}`);
    }
  }

  const allGaps = allMetrics.flatMap((m) =>
    m.headingHierarchyGaps.map((gap) => `${new URL(m.url).pathname}: ${gap}`)
  );
  if (allGaps.length > 0) {
    lines.push(`- Heading Gaps: ${allGaps.join(', ')}`);
  }

  const pageSignals = allMetrics.map((m) => {
    const path = new URL(m.url).pathname;
    return `${path} ${m.wordCount} visible words`;
  });
  lines.push(`- Page text signals: ${pageSignals.join(', ')}`);

  const a11y = allMetrics[0].accessibility;
  const a11yFindings: string[] = [];
  if (!a11y.hasLangAttribute) a11yFindings.push('missing <html lang>');
  if (!a11y.hasSkipNav) a11yFindings.push('no skip-nav link');
  if (!allMetrics.some((m) => m.accessibility.landmarks.main > 0)) a11yFindings.push('no <main> landmark');
  const unlabeledTotal = allMetrics.reduce((s, m) => s + m.accessibility.formLabels.unlabeled.length, 0);
  if (unlabeledTotal > 0) a11yFindings.push(`${unlabeledTotal} unlabeled form inputs`);
  const emptyTotal = allMetrics.reduce((s, m) => s + m.accessibility.emptyInteractives.length, 0);
  if (emptyTotal > 0) a11yFindings.push(`${emptyTotal} empty links/buttons`);
  const genericTotal = allMetrics.reduce((s, m) => s + m.accessibility.genericLinkText.length, 0);
  if (genericTotal > 0) a11yFindings.push(`${genericTotal} generic link text instances`);
  const tabTotal = allMetrics.reduce((s, m) => s + m.accessibility.positiveTabindex, 0);
  if (tabTotal > 0) a11yFindings.push(`${tabTotal} positive tabindex elements`);

  if (a11yFindings.length > 0) {
    lines.push(`- Accessibility checks: ${a11yFindings.join(', ')}`);
  } else {
    lines.push(`- Accessibility checks: No selected barriers flagged`);
  }

  return lines.join('\n');
}

export function buildEvaluationPrompt(allMetrics: TechnicalMetrics[], score: ScoreBreakdown): string {
  const homepage = allMetrics[0];
  const totalPages = allMetrics.length;

  const perPageSummary = allMetrics.map((m) => {
    const path = new URL(m.url).pathname;
    return `  ${path.padEnd(25)} | ${(m.title || 'NO TITLE').slice(0, 30).padEnd(30)} | ${String(m.wordCount).padStart(5)} words | H1: ${m.h1Count}`;
  }).join('\n');

  const allCtas = Array.from(new Set(allMetrics.flatMap((m) => m.ctas)));
  const technicalFindings = buildTechnicalFindings(allMetrics, score);

  return `You are a senior website consultant who reviews small business websites. You give specific, actionable feedback grounded in the observed pages.

RULES:
- Reference specific text, headlines, and CTAs from the page content. Quote them.
- Every recommendation must reference something concrete on a specific page. Include the page path.
- Do NOT say things like "add more keywords" or "improve your SEO." Those are useless.
- Write as if speaking to a non-technical person reviewing a business website.
- Use short sentences and everyday words. Keep every sentence to 20 words or fewer.
- Never exceed 25 words in one sentence. Code, URLs, and quoted website text may stay as supplied.
- Do not use em dashes, internal communication-framework names, or instructional terminology.
- Do not mention grades, certifications, lawsuits, legal risk, or AI-powered claims.
- Do not invent results, visitor feelings, or previous attempts. Promise only work that has been agreed.
- Be direct but encouraging. Start with what's working before what needs fixing.
- Reference technical findings where relevant (e.g., missing OG tags, heading gaps).
- Do NOT repeat the same recommendation across sections. Each insight should appear only once.

SITE OVERVIEW:
- Pages crawled: ${totalPages}
- HTTPS: ${homepage.https ? 'Yes' : 'No'}
- Homepage title: ${homepage.title ? `"${homepage.title}"` : 'MISSING'}
- Homepage meta description: ${homepage.metaDescription ? `"${homepage.metaDescription.slice(0, 120)}"` : 'MISSING'}

TECHNICAL FINDINGS (reference these in your analysis):
${technicalFindings}

PER-PAGE METRICS:
${perPageSummary}

DETECTED CTAs ACROSS SITE:
${allCtas.length > 0 ? allCtas.map(c => `  "${c}"`).join('\n') : '  None detected'}

ANALYZE THESE 6 AREAS:

## 1. First Impression & Messaging
Is it immediately clear what this business does and who it's for? Quote the homepage headline. Do pages tell a cohesive story, or does each feel disconnected? Reference specific messaging from at least 2 pages.

## 2. Service & Offer Clarity
Are services and pricing explained clearly? Can a visitor understand what they'd get and what it costs? Quote specific descriptions; flag any that are vague, jargon-heavy, or missing key details.

## 3. Trust Signals
What trust elements exist (testimonials, case studies, credentials, guarantees, social proof)? What's missing? Be specific about where trust signals should appear and what form they should take.

## 4. Technical Health
Reference the technical findings above. Explain what selected page signals mean in plain language. Focus on useful next steps, not developer jargon.

## 5. Accessibility checks
Based on the technical findings, what accessibility barriers exist? Explain each issue in plain language: what does it mean for someone using a screen reader, keyboard navigation, or assistive technology? Reference specific pages and elements. Prioritize observed barriers to using the page. Do not infer legal risk, certify compliance, or claim selected checks cover every interaction.

## 6. Top 5 Action Items
The 5 highest-impact changes the team responsible for this website could make this week, in priority order. Be specific. "Change the headline on /services from X to Y" not "improve your headlines." Do NOT repeat recommendations already made in sections 1-5. These should be NEW, additional improvements.

FORMAT: Use markdown with ## headers for each section. Keep each section to 3-5 sentences. End with Action Items as a numbered list.`;
}

// ============================================
// SCORING SYSTEM (100 points, A-F grade)
// ============================================

function computeAccessibilityScore(allMetrics: TechnicalMetrics[]): ScoreBreakdown['categories'][0] {
  let earned = 0;
  const issues: string[] = [];

  if (allMetrics[0].accessibility.hasLangAttribute) { earned += 2; } else { issues.push('missing lang attribute'); }
  if (allMetrics[0].accessibility.hasSkipNav) { earned += 2; } else { issues.push('no skip navigation link'); }

  const hasMain = allMetrics.some((m) => m.accessibility.landmarks.main > 0);
  const hasNav = allMetrics.some((m) => m.accessibility.landmarks.nav > 0);
  if (hasMain && hasNav) earned += 3;
  else if (hasMain || hasNav) { earned += 1; issues.push(`missing ${hasMain ? '<nav>' : '<main>'} landmark`); }
  else issues.push('missing <main> and <nav> landmarks');

  const totalInputs = allMetrics.reduce((s, m) => s + m.accessibility.formLabels.total, 0);
  const totalLabeled = allMetrics.reduce((s, m) => s + m.accessibility.formLabels.labeled, 0);
  if (totalInputs === 0) { earned += 4; }
  else {
    const labelPts = Math.round((totalLabeled / totalInputs) * 4);
    earned += labelPts;
    if (labelPts < 4) issues.push(`${totalInputs - totalLabeled} form input(s) without labels`);
  }

  const totalEmpty = allMetrics.reduce((s, m) => s + m.accessibility.emptyInteractives.length, 0);
  if (totalEmpty === 0) { earned += 3; }
  else { earned += Math.max(0, 3 - totalEmpty); issues.push(`${totalEmpty} empty link(s)/button(s)`); }

  const totalGeneric = allMetrics.reduce((s, m) => s + m.accessibility.genericLinkText.length, 0);
  if (totalGeneric === 0) { earned += 2; }
  else { earned += Math.max(0, 2 - totalGeneric); issues.push(`${totalGeneric} generic link text ("click here", "read more")`); }

  const totalTabindex = allMetrics.reduce((s, m) => s + m.accessibility.positiveTabindex, 0);
  if (totalTabindex === 0) { earned += 2; } else { issues.push(`${totalTabindex} element(s) with positive tabindex`); }

  const totalAutoplay = allMetrics.reduce((s, m) => s + m.accessibility.autoplayMedia, 0);
  if (totalAutoplay === 0) { earned += 2; } else { issues.push(`${totalAutoplay} auto-playing media without muted`); }

  earned = Math.max(0, Math.min(20, earned));

  const note = issues.length === 0
    ? 'No selected barriers flagged'
    : issues.slice(0, 3).join(', ');

  return { name: 'Accessibility', earned, possible: 20, note };
}

export function computeSiteScore(allMetrics: TechnicalMetrics[]): ScoreBreakdown {
  const total = allMetrics.length;
  const categories: ScoreBreakdown['categories'] = [];

  const httpsScore = allMetrics[0].https ? 5 : 0;
  categories.push({ name: 'HTTPS', earned: httpsScore, possible: 5, note: httpsScore === 5 ? 'Secure connection' : 'Connection is not HTTPS' });

  const pagesWithMeta = allMetrics.filter((m) => m.metaCompleteness.title && m.metaCompleteness.description).length;
  const metaScore = Math.round((pagesWithMeta / total) * 10);
  categories.push({ name: 'Meta Tags', earned: metaScore, possible: 10, note: `${pagesWithMeta}/${total} pages have title + description` });

  const pagesWithOg = allMetrics.filter((m) => m.metaCompleteness.ogTitle && m.metaCompleteness.ogImage).length;
  const ogScore = Math.round((pagesWithOg / total) * 10);
  categories.push({ name: 'OG Tags', earned: ogScore, possible: 10, note: `${pagesWithOg}/${total} pages have complete social-sharing data` });

  const pagesWithGaps = allMetrics.filter((m) => m.headingHierarchyGaps.length > 0).length;
  const headingScore = Math.max(0, 10 - (2 * pagesWithGaps));
  categories.push({ name: 'Heading Structure', earned: headingScore, possible: 10, note: pagesWithGaps === 0 ? 'Clean hierarchy on all pages' : `${pagesWithGaps} page(s) have heading gaps` });

  const avgWords = Math.round(allMetrics.reduce((sum, m) => sum + m.wordCount, 0) / total);
  let contentScore: number;
  if (avgWords >= 400) contentScore = 10;
  else if (avgWords >= 200) contentScore = 7;
  else if (avgWords >= 100) contentScore = 4;
  else contentScore = 0;
  categories.push({ name: 'Content Depth', earned: contentScore, possible: 10, note: `Avg ${avgWords} words/page` });

  const uniqueCtas = Array.from(new Set(allMetrics.flatMap((m) => m.ctas)));
  const ctaScore = Math.round(Math.min(uniqueCtas.length / 3, 1) * 10);
  categories.push({ name: 'CTA Presence', earned: ctaScore, possible: 10, note: `${uniqueCtas.length} unique CTAs detected` });

  const pagesWithOneH1 = allMetrics.filter((m) => m.h1Count === 1).length;
  const h1Score = Math.round((pagesWithOneH1 / total) * 5);
  categories.push({ name: 'H1 Consistency', earned: h1Score, possible: 5, note: `${pagesWithOneH1}/${total} pages have exactly 1 H1` });

  const coverageScore = Math.round(Math.min(total / 5, 1) * 10);
  categories.push({ name: 'Page Coverage', earned: coverageScore, possible: 10, note: `${total} pages crawled` });

  const gradeNumbers = allMetrics.map((m) => {
    const match = m.readingLevel.match(/Grade (\d+)/);
    return match ? parseInt(match[1]) : 8;
  });
  const avgGrade = Math.round(gradeNumbers.reduce((s, g) => s + g, 0) / gradeNumbers.length);
  let readabilityScore: number;
  if (avgGrade >= 6 && avgGrade <= 8) readabilityScore = 10;
  else if (avgGrade === 5 || avgGrade === 9) readabilityScore = 7;
  else readabilityScore = 4;
  categories.push({ name: 'Readability', earned: readabilityScore, possible: 10, note: `Average reading signal: level ${avgGrade}` });

  const a11y = computeAccessibilityScore(allMetrics);
  categories.push(a11y);

  const totalScore = categories.reduce((sum, c) => sum + c.earned, 0);

  let grade: string;
  if (totalScore >= 90) grade = 'A';
  else if (totalScore >= 80) grade = 'B';
  else if (totalScore >= 70) grade = 'C';
  else if (totalScore >= 60) grade = 'D';
  else grade = 'F';

  return { total: totalScore, grade, categories };
}

// ============================================
// EXECUTIVE SUMMARY (template-based, no AI)
// ============================================

export function buildExecutiveSummary(score: ScoreBreakdown, allMetrics: TechnicalMetrics[]): string {
  const lines: string[] = [`We checked selected website signals across ${allMetrics.length} page${allMetrics.length === 1 ? '' : 's'}.`];

  const lostPoints = score.categories
    .map((c) => ({ ...c, lost: c.possible - c.earned }))
    .filter((c) => c.lost > 0)
    .sort((a, b) => b.lost - a.lost);

  if (lostPoints.length > 0) {
    const topIssues: string[] = [];
    for (const issue of lostPoints.slice(0, 3)) {
      if (issue.name === 'OG Tags' && issue.earned === 0) {
        topIssues.push('Social-sharing data is missing on every checked page');
      } else if (issue.name === 'Heading Structure') {
        const gapPages = allMetrics.filter((metric) => metric.headingHierarchyGaps.length > 0).length;
        topIssues.push(`${gapPages} page${gapPages === 1 ? '' : 's'} have heading-order gaps`);
      } else if (issue.name === 'Content Depth' && issue.earned <= 5) {
        const avgWords = Math.round(allMetrics.reduce((s, m) => s + m.wordCount, 0) / allMetrics.length);
        topIssues.push(`Pages average ${avgWords} visible words`);
      } else if (issue.name === 'Meta Tags') {
        const pagesWithMeta = allMetrics.filter((metric) => metric.metaCompleteness.title && metric.metaCompleteness.description).length;
        const missingPages = allMetrics.length - pagesWithMeta;
        topIssues.push(`${missingPages} page${missingPages === 1 ? '' : 's'} need a title or description`);
      } else if (issue.name === 'CTA Presence' && issue.earned < 7) {
        topIssues.push('Few clear next-step links were found');
      } else if (issue.name === 'H1 Consistency') {
        const pagesWithOneH1 = allMetrics.filter((metric) => metric.h1Count === 1).length;
        const missingPages = allMetrics.length - pagesWithOneH1;
        topIssues.push(`${missingPages} page${missingPages === 1 ? '' : 's'} need one main heading`);
      } else if (issue.name === 'Accessibility') {
        const a11yParts: string[] = [];
        const unlabeledCount = allMetrics.reduce((s, m) => s + m.accessibility.formLabels.unlabeled.length, 0);
        if (unlabeledCount > 0) a11yParts.push('missing form labels');
        if (!allMetrics[0].accessibility.hasSkipNav) a11yParts.push('skip navigation link');
        if (!allMetrics[0].accessibility.hasLangAttribute) a11yParts.push('lang attribute');
        const emptyCount = allMetrics.reduce((s, m) => s + m.accessibility.emptyInteractives.length, 0);
        if (emptyCount > 0) a11yParts.push('empty links/buttons');
        topIssues.push(a11yParts.length > 0
          ? `Accessibility checks flagged ${a11yParts.join(', ')}`
          : 'Accessibility checks flagged a barrier');
      }
    }

    if (topIssues.length > 0) {
      lines.push(`${topIssues.slice(0, 3).join('. ')}.`);
    }
  }

  if (lines.length === 1) {
    lines.push('These selected signals show no measured gaps. A fuller review may find other issues.');
  }

  return lines.join(' ');
}

export function buildDeterministicAnalysis(score: ScoreBreakdown): string {
  const priorities = score.categories
    .map((category) => ({
      ...category,
      lost: category.possible - category.earned,
      percentage: category.possible ? Math.round((category.earned / category.possible) * 100) : 100,
    }))
    .filter((category) => category.lost > 0)
    .sort((left, right) => right.lost - left.lost || left.percentage - right.percentage)
    .slice(0, 3);

  if (!priorities.length) {
    return 'Selected checks found no gaps in the measured signals. A fuller review may find other issues.';
  }

  const recommendations = priorities.map((category, index) =>
    `${index + 1}. ${category.name} (${category.earned}/${category.possible}): ${category.note}.`,
  );
  return [
    'These priorities come from the measured page data; no external model service was used.',
    ...recommendations,
  ].join('\n');
}

// ============================================
// ORCHESTRATOR — Full site analysis
// ============================================

export async function analyzeSite(url: string, onProgress?: (msg: string) => void): Promise<SiteReport> {
  const log = onProgress || (() => {});

  // 1. Fetch homepage
  log('Fetching homepage...');
  const { html: homepageHtml, status: homepageStatus, url: homepageUrl } = await fetchHTML(url);

  // 2. Discover nav pages
  log('Discovering pages...');
  const pageUrls = discoverNavPages(homepageHtml, homepageUrl);
  log(`Found ${pageUrls.length} pages`);

  // 3. Fetch + extract metrics for each page
  const pages: PageData[] = [];

  for (const pageUrl of pageUrls) {
    const path = new URL(pageUrl).pathname;
    log(`Analyzing ${path}...`);

    try {
      let html: string;
      let status: number;
      if (pageUrl === pageUrls[0]) {
        html = homepageHtml;
        status = homepageStatus;
      } else {
        const result = await fetchHTML(pageUrl);
        html = result.html;
        status = result.status;
      }

      const metrics = extractMetrics(html, pageUrl, status);
      const content = extractVisibleContent(html, pageUrl, 6000);
      pages.push({ url: pageUrl, metrics, content });
    } catch {
      log(`Failed to process ${path}`);
    }
  }

  if (pages.length === 0) {
    throw new Error('No pages could be processed');
  }

  // 4. Compute score
  const allMetrics = pages.map((p) => p.metrics);
  const score = computeSiteScore(allMetrics);

  // 5. Build executive summary
  const executiveSummary = buildExecutiveSummary(score, allMetrics);

  // 6. Build a useful local evidence analysis first. An optional model may
  // improve the prose, but provider availability never decides whether the
  // retained report succeeds.
  let aiAnalysis = buildDeterministicAnalysis(score);
  const model = process.env.NEXT_PUBLIC_CHATBOT_MODEL || 'gpt-4.1-nano';

  const combinedContent = pages.map((p) => {
    const path = new URL(p.url).pathname;
    return `PAGE: ${path}\n[title] ${p.metrics.title || 'No title'}\n[content]\n${p.content}`;
  }).join('\n\n---\n\n');

  if (process.env.OPENAI_API_KEY && process.env.OFFLINE_ASSEMBLY_PROOF !== 'true') {
    log('Improving analysis with the configured model...');
    try {
      const result = await generateText({
        model: openai(model),
        system: buildEvaluationPrompt(allMetrics, score),
        messages: [{ role: 'user', content: `Here is the visible content from all pages on ${url}:\n\n${combinedContent}` }],
        temperature: 0.3,
        maxOutputTokens: 2000,
      });
      aiAnalysis = acceptPublicGeneratedCopy(result.text, aiAnalysis);
    } catch {
      log('Model analysis unavailable; using local evidence analysis.');
    }
  } else {
    log('Using local evidence analysis.');
  }

  // 7. Return structured result
  return {
    url,
    score: score.total,
    grade: score.grade,
    categories: score.categories,
    executiveSummary,
    aiAnalysis,
    metrics: allMetrics,
    pagesCrawled: pages.length,
  };
}
