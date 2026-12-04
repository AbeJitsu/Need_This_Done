'use client';

import LegalPageClient from '@/components/legal/LegalPageClient';
import type { TermsPageContent } from '@/lib/page-content-types';

interface TermsPageClientProps {
  initialContent: TermsPageContent;
  preview?: boolean;
}

/** Compatibility wrapper for the existing /terms route and content shape. */
export default function TermsPageClient({ initialContent, preview }: TermsPageClientProps) {
  return <LegalPageClient document="terms" visualKind="terms-agreement" initialContent={initialContent} preview={preview} />;
}
