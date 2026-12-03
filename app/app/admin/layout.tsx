'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import AdminSidebar from '@/components/AdminSidebar';
import { containerBg, mutedTextColors } from '@/lib/colors';

// ============================================================================
// Shared Admin Layout - Wraps all /admin/* routes
// ============================================================================
// What: Provides consistent layout with sidebar navigation for all admin pages
// Why: Makes admin sections easily discoverable and navigable
// How: Checks for admin authentication and renders sidebar with main content

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { isAuthenticated, isAdmin, isLoading } = useAuth();

  // ============================================================================
  // Redirect non-admins
  // ============================================================================
  useEffect(() => {
    if (!isLoading) {
      if (!isAuthenticated) {
        router.push('/login');
      } else if (!isAdmin) {
        router.push('/dashboard');
      }
    }
  }, [isAuthenticated, isAdmin, isLoading, router]);

  // ============================================================================
  // Loading state
  // ============================================================================
  if (isLoading) {
    return (
      <div className={`min-h-screen flex items-center justify-center ${containerBg.page}`}>
        <div className="flex flex-col items-center gap-4">
          <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
          <p className={mutedTextColors.light}>Loading...</p>
        </div>
      </div>
    );
  }

  // ============================================================================
  // Don't render if not admin (will redirect)
  // ============================================================================
  if (!isAuthenticated || !isAdmin) {
    return null;
  }

  // ============================================================================
  // Render admin layout with sidebar
  // ============================================================================
  return (
    <div className={`flex min-h-screen flex-col lg:flex-row ${containerBg.page}`}>
      <AdminSidebar />
      <main className="min-w-0 flex-1">
        <div className="p-4 sm:p-6 lg:p-8">
          {children}
        </div>
      </main>
    </div>
  );
}
