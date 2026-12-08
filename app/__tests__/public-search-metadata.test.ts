import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BlogPostingJsonLd, PersonJsonLd, WebSiteJsonLd } from '@/components/seo/JsonLd';
import { seoConfig } from '@/lib/seo-config';

function readSchema(markup: string) {
  const json = markup.match(/<script type="application\/ld\+json">(.+)<\/script>/)?.[1];
  expect(json).toBeDefined();
  return JSON.parse(json!);
}

describe('public search metadata', () => {
  it('describes the current site without asserting a business address, hours or old offers', () => {
    const website = readSchema(renderToStaticMarkup(createElement(WebSiteJsonLd)));
    expect(website).toEqual({
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: seoConfig.siteName,
      url: seoConfig.baseUrl,
      description: seoConfig.description,
    });
    expect(website.description).toContain('Citrus County, Florida');
    expect(seoConfig.keywords).toContain('Citrus County home services');
    expect(seoConfig.keywords.join(' ')).not.toMatch(/Orlando|Managed Automation|website development/i);
    expect(readSchema(renderToStaticMarkup(createElement(PersonJsonLd)))).toMatchObject({
      '@type': 'Person',
      name: 'Abe',
      url: new URL('/about', seoConfig.baseUrl).href,
    });
  });

  it('keeps historical article schema and encodes markup as safe JSON text', () => {
    const title = 'An example </script> without a real script tag';
    const markup = renderToStaticMarkup(createElement(BlogPostingJsonLd, { post: { title, slug: 'example' } }));
    expect(markup.match(/<\/script>/g)).toHaveLength(1);
    expect(readSchema(markup)).toMatchObject({
      '@type': 'BlogPosting',
      headline: title,
      mainEntityOfPage: { '@id': `${seoConfig.baseUrl}/blog/example` },
    });
  });
});
