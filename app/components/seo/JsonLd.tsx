import { seoConfig } from '@/lib/seo-config';

function JsonLd({ schema }: { schema: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }}
    />
  );
}

/** Portfolio identity; do not infer a public business address, hours, or open bookings. */
export function PersonJsonLd() {
  return <JsonLd schema={{
    '@context': 'https://schema.org',
    '@type': 'Person',
    '@id': new URL('/about#abe', seoConfig.baseUrl).href,
    name: 'Abe',
    url: new URL('/about', seoConfig.baseUrl).href,
    description: 'Abe has experience in technology support and software development and is building CALMER Home Services.',
    sameAs: ['https://github.com/AbeJitsu'],
  }} />;
}

export function WebSiteJsonLd() {
  return <JsonLd schema={{
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: seoConfig.siteName,
    url: seoConfig.baseUrl,
    description: seoConfig.description,
  }} />;
}

// Blog post structured data for individual articles
interface BlogPostingJsonLdProps {
  post: {
    title: string;
    excerpt?: string | null;
    meta_description?: string | null;
    featured_image?: string | null;
    published_at?: string | null;
    updated_at?: string | null;
    author_name?: string | null;
    tags?: string[] | null;
    slug: string;
  };
}

export function BlogPostingJsonLd({ post }: BlogPostingJsonLdProps) {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.meta_description || post.excerpt || '',
    ...(post.featured_image && { image: post.featured_image }),
    datePublished: post.published_at || undefined,
    ...(post.updated_at && { dateModified: post.updated_at }),
    author: {
      '@type': 'Person',
      name: post.author_name || seoConfig.siteName,
      url: `${seoConfig.baseUrl}/work`,
    },
    publisher: {
      '@type': 'Organization',
      name: seoConfig.siteName,
      url: seoConfig.baseUrl,
    },
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': `${seoConfig.baseUrl}/blog/${post.slug}`,
    },
    ...(post.tags && post.tags.length > 0 && { keywords: post.tags.join(', ') }),
  };

  return <JsonLd schema={schema} />;
}
