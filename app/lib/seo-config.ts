import type { Metadata } from "next";
import { CALMER_BRAND } from "./calmer-public";
import { PUBLIC_SITE_DESCRIPTION } from "./public-copy";

// ============================================================================
// Centralized SEO Configuration
// ============================================================================
// Single source of truth for all SEO-related values.
// Import from '@/lib/seo-config' instead of hardcoding URLs and business info.

export const seoConfig = {
  // Base URL - uses environment variable with fallback
  baseUrl: process.env.NEXT_PUBLIC_SITE_URL || 'https://needthisdone.com',

  // Site identity
  siteName: 'NeedThisDone.com',
  description: PUBLIC_SITE_DESCRIPTION,
  keywords: [
    'CALMER Home Services',
    'Citrus County home services',
    'everyday household help',
    'home organization and assembly',
    'home technology support',
  ],
};

// Type export for consumers that need the shape
export type SeoConfig = typeof seoConfig;

/** Shared social preview for current service pages, not the legacy portfolio asset. */
export const calmerShareImage = {
  url: '/opengraph-image', width: 1200, height: 630,
  alt: `${CALMER_BRAND.serviceName} in ${CALMER_BRAND.area}. ${CALMER_BRAND.tagline}`,
};

/** Keep the canonical page, tab title and link preview aligned. */
export function calmerPageMetadata(
  url: `/${string}`, title: string, description: string,
): Metadata {
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { url, title, description, type: 'website', images: [calmerShareImage] },
    twitter: { card: 'summary_large_image', title, description, images: [calmerShareImage] },
  };
}
