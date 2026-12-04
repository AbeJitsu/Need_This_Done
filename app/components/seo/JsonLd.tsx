// ============================================================================
// JSON-LD Structured Data Component
// ============================================================================
// Provides schema.org structured data for rich search results.
// This helps search engines understand the content and display rich snippets.

import { seoConfig } from '@/lib/seo-config';
import { PUBLIC_CORE_PROMISE } from '@/lib/public-copy';
import { PUBLIC_OFFERS } from '@/lib/public-offers';

interface JsonLdProps {
  type: 'LocalBusiness' | 'WebSite' | 'Service' | 'FAQPage' | 'ProfessionalService';
}

/** Identity for the public portfolio; service schemas remain on legacy offer pages. */
export function PersonJsonLd() {
  const person = {
    '@context': 'https://schema.org', '@type': 'Person',
    '@id': `${seoConfig.baseUrl}/about#abe-reyes`,
    name: 'Abe Reyes', url: `${seoConfig.baseUrl}/about`,
    description: 'Abe Reyes has experience in technology support and software development and is building CALMER Home Services.',
    sameAs: ['https://github.com/AbeJitsu'],
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(person).replace(/</g, '\\u003c') }} />;
}

// Base business information used across all schema types - sourced from seoConfig
const businessInfo = {
  name: seoConfig.siteName,
  url: seoConfig.baseUrl,
  description: PUBLIC_CORE_PROMISE,
  address: {
    '@type': 'PostalAddress',
    addressLocality: seoConfig.business.address.locality,
    addressRegion: seoConfig.business.address.region,
    addressCountry: seoConfig.business.address.country,
  },
  email: seoConfig.business.email,
  priceRange: seoConfig.business.priceRange,
};

// Schema definitions for different page types
const schemas = {
  LocalBusiness: {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    '@id': businessInfo.url,
    name: businessInfo.name,
    url: businessInfo.url,
    description: businessInfo.description,
    address: businessInfo.address,
    email: businessInfo.email,
    priceRange: businessInfo.priceRange,
    image: `${businessInfo.url}/og-image.png`,
    sameAs: seoConfig.business.socialLinks,
    openingHoursSpecification: {
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: seoConfig.business.openingHours.days,
      opens: seoConfig.business.openingHours.opens,
      closes: seoConfig.business.openingHours.closes,
    },
  },

  ProfessionalService: {
    '@context': 'https://schema.org',
    '@type': 'ProfessionalService',
    '@id': businessInfo.url,
    name: businessInfo.name,
    url: businessInfo.url,
    description: businessInfo.description,
    address: businessInfo.address,
    email: businessInfo.email,
    priceRange: businessInfo.priceRange,
    image: `${businessInfo.url}/og-image.png`,
    sameAs: seoConfig.business.socialLinks,
    openingHoursSpecification: {
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: seoConfig.business.openingHours.days,
      opens: seoConfig.business.openingHours.opens,
      closes: seoConfig.business.openingHours.closes,
    },
    areaServed: {
      '@type': 'Country',
      name: 'United States',
    },
    hasOfferCatalog: {
      '@type': 'OfferCatalog',
      name: 'Focused outcome services',
      itemListElement: seoConfig.services.map((service) => ({
        '@type': 'Offer',
        itemOffered: {
          '@type': 'Service',
          name: service.name,
          description: service.description,
        },
      })),
    },
  },

  WebSite: {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: businessInfo.name,
    url: businessInfo.url,
    description: businessInfo.description,
  },

  Service: {
    '@context': 'https://schema.org',
    '@type': 'Service',
    name: 'Need This Done outcome partnership',
    provider: {
      '@type': 'LocalBusiness',
      name: businessInfo.name,
      url: businessInfo.url,
    },
    description: businessInfo.description,
    areaServed: {
      '@type': 'Country',
      name: 'United States',
    },
    serviceType: ['Website Fix', 'Managed Automation'],
  },

  FAQPage: {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      {
        '@type': 'Question',
        name: 'What is Website Fix?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: `${PUBLIC_OFFERS['website-improvement'].summary} ${PUBLIC_OFFERS['website-improvement'].price}.`,
        },
      },
      {
        '@type': 'Question',
        name: 'When do we agree on the price?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'We agree on the work and price with you before you commit.',
        },
      },
      {
        '@type': 'Question',
        name: 'What is Managed Automation?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: PUBLIC_OFFERS['ai-operator'].summary,
        },
      },
      {
        '@type': 'Question',
        name: 'How do I start Managed Automation?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Share the repeated problem at work and the better result you want. We agree on the work and price with you before you commit.',
        },
      },
      {
        '@type': 'Question',
        name: 'How do you review a technical problem?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'We look at the visible experience, the system behind it, and the next useful change.',
        },
      },
    ],
  },
};

export default function JsonLd({ type }: JsonLdProps) {
  const schema = schemas[type];

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
    />
  );
}

// Export individual schema components for specific pages
export function LocalBusinessJsonLd() {
  return <JsonLd type="LocalBusiness" />;
}

export function WebSiteJsonLd() {
  return <JsonLd type="WebSite" />;
}

export function ServiceJsonLd() {
  return <JsonLd type="Service" />;
}

export function ProfessionalServiceJsonLd() {
  return <JsonLd type="ProfessionalService" />;
}

// Dynamic service schema for individual services
interface ServiceSchemaProps {
  serviceName: string;
  serviceDescription: string;
  serviceType: string;
  price?: string;
}

export function DynamicServiceJsonLd({ serviceName, serviceDescription, serviceType, price }: ServiceSchemaProps) {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Service',
    name: serviceName,
    description: serviceDescription,
    serviceType: serviceType,
    provider: {
      '@type': 'ProfessionalService',
      name: seoConfig.siteName,
      url: seoConfig.baseUrl,
    },
    areaServed: {
      '@type': 'Country',
      name: 'United States',
    },
    ...(price && {
      offers: {
        '@type': 'Offer',
        price: price.replace(/[^0-9]/g, ''),
        priceCurrency: 'USD',
        priceSpecification: {
          '@type': 'PriceSpecification',
          price: price.replace(/[^0-9]/g, ''),
          priceCurrency: 'USD',
          description: price,
        },
      },
    }),
  };

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
    />
  );
}

// All services schema for services page
export function AllServicesJsonLd() {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'Professional Services',
    description: PUBLIC_CORE_PROMISE,
    itemListElement: seoConfig.services.map((service, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      item: {
        '@type': 'Service',
        name: service.name,
        description: service.description,
        serviceType: service.serviceType,
        provider: {
          '@type': 'ProfessionalService',
          name: seoConfig.siteName,
        },
      },
    })),
  };

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
    />
  );
}

export function FAQPageJsonLd() {
  return <JsonLd type="FAQPage" />;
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

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
    />
  );
}
