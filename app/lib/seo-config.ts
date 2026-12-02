import { PUBLIC_OFFERS } from "./public-offers";
import { PUBLIC_CORE_PROMISE, PUBLIC_SITE_DESCRIPTION } from "./public-copy";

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
  corePromise: PUBLIC_CORE_PROMISE,

  // Business information for structured data
  business: {
    name: 'Need This Done',
    email: 'hello@needthisdone.com',
    priceRange: '$$',
    address: {
      locality: 'Orlando',
      region: 'FL',
      country: 'US',
    },
    socialLinks: ['https://linkedin.com/in/weneedthisdone'],
    openingHours: {
      days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
      opens: '09:00',
      closes: '17:00',
    },
  },

  // SEO keywords
  keywords: [
    'Citrus County home services',
    'home maintenance and assembly',
    'computer hardware and software help',
    'home technology support',
    'website development and maintenance',
    'CALMER Home Services',
  ],

  // Services for structured data
  services: [
    {
      name: 'Website Fix',
      description: PUBLIC_OFFERS["website-improvement"].summary,
      serviceType: 'Website Fix',
      price: PUBLIC_OFFERS["website-improvement"].price,
    },
    {
      name: 'Managed Automation',
      description: PUBLIC_OFFERS["ai-operator"].summary,
      serviceType: 'Managed Automation',
      price: PUBLIC_OFFERS["ai-operator"].price,
    },
  ],
};

// Type export for consumers that need the shape
export type SeoConfig = typeof seoConfig;
