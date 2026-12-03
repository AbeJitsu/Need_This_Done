import type { MetadataRoute } from 'next';
import { seoConfig } from '@/lib/seo-config';

// Public CALMER route inventory. Retained portfolio URLs are still reachable
// from historical links but are no longer advertised as the customer journey.
// The root layout keeps this feature preview noindex pending release approval.
const publicPages = [
  '/', '/services', '/pricing', '/how-it-works', '/about', '/philosophy',
  '/work', '/faq', '/contact', '/booking',
] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  return publicPages.map(path => ({
    url: new URL(path, seoConfig.baseUrl).toString(),
    changeFrequency: path === '/' ? 'weekly' : 'monthly',
    priority: path === '/' ? 1 : 0.7,
  }));
}
