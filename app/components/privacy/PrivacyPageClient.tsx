'use client';

import LegalPageClient from '@/components/legal/LegalPageClient';
import type { PrivacyPageContent } from '@/lib/page-content-types';

interface PrivacyPageClientProps {
  initialContent: PrivacyPageContent;
  preview?: boolean;
}

/** Compatibility wrapper for the existing /privacy route and content shape. */
export default function PrivacyPageClient({ initialContent, preview }: PrivacyPageClientProps) {
  return <LegalPageClient document="privacy" visualKind="privacy-boundary" initialContent={initialContent} preview={preview} />;
}
