import { MetadataRoute } from 'next';
import { seoConfig } from '@/lib/seo-config';

// ============================================================================
// Robots.txt Configuration
// ============================================================================
// Tells search engine crawlers which pages to index and which to skip.
// Next.js automatically serves this at /robots.txt

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: [
          '/admin/',      // Admin dashboard - private
          '/api/',        // API routes - not for indexing
          '/dashboard/',  // User dashboard - private
          '/employee/',   // Private operator workspace
          '/prospecting/', // Private prospecting workspace
          '/account/',    // Authenticated account surfaces
          '/report/',     // Capability-linked audit reports are individually noindex
          '/auth/',       // Auth pages - private
          '/login',       // Login page - private
          '/visit',       // Capability-linked status, never index
          '/my-visits',   // Signed-in appointment details
        ],
      },
    ],
    sitemap: `${seoConfig.baseUrl}/sitemap.xml`,
  };
}
