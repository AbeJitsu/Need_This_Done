'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { adminSidebarColors, focusRingClasses, dividerColors } from '@/lib/colors';

// ============================================================================
// Admin Sidebar Component - Persistent navigation for admin sections
// ============================================================================
// What: Left sidebar with navigation links to all admin sections
// Why: Makes admin pages easily discoverable when logged in as admin
// How: Uses adminSidebarColors for consistent styling, highlights active route

// Navigation items for the admin sidebar
const adminNavItems = [
  {
    href: '/admin/operations',
    label: 'Operations',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
      </svg>
    ),
    iconColorKey: 'dashboard' as const,
  },
  {
    href: '/employee',
    label: 'Employee Workspace',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 3a2.25 2.25 0 00-2.25 2.25v.75h-1.5A2.25 2.25 0 003.75 8.25v8.25a2.25 2.25 0 002.25 2.25h12a2.25 2.25 0 002.25-2.25V8.25A2.25 2.25 0 0018 6h-1.5v-.75A2.25 2.25 0 0014.25 3h-4.5zM9 13.5h.008v.008H9V13.5zm6 0h.008v.008H15V13.5zM9 16.5h6" />
      </svg>
    ),
    iconColorKey: 'dashboard' as const,
  },
  {
    href: '/prospecting',
    label: 'Prospecting & Outreach',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8.25A2.25 2.25 0 015.25 6h13.5A2.25 2.25 0 0121 8.25v7.5A2.25 2.25 0 0118.75 18H9l-4.5 3v-3.75A2.25 2.25 0 013 15.75v-7.5z" />
      </svg>
    ),
    iconColorKey: 'users' as const,
  },
  {
    href: '/admin/reports',
    label: 'Report Queue',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17v-2m3 2v-4m3 4v-6m-9 10h12a2 2 0 002-2V5a2 2 0 00-2-2H6a2 2 0 00-2 2v14a2 2 0 002 2z" />
      </svg>
    ),
    iconColorKey: 'appointments' as const,
  },
  {
    href: '/admin/users',
    label: 'Users',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
      </svg>
    ),
    iconColorKey: 'users' as const,
  },
];

export default function AdminSidebar() {
  const pathname = usePathname();
  const menuToggle = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  // Check if a nav item is active (current path or nested under it)
  const isActive = (href: string) => {
    return pathname.startsWith(href);
  };

  return (
    <div
      className="w-full lg:w-64 lg:shrink-0"
      onKeyDown={event => {
        if (event.key === 'Escape' && menuOpen && menuToggle.current?.offsetWidth) {
          setMenuOpen(false);
          menuToggle.current.focus();
        }
      }}
    >
      {/* On phones the menu takes up space only when opened; it never overlays visit controls. */}
      <button
        ref={menuToggle}
        type="button"
        onClick={() => setMenuOpen(open => !open)}
        className={`
          lg:hidden m-4 mb-0 inline-flex min-h-11 items-center gap-2 rounded-lg px-3 py-2
          bg-blue-600 text-white shadow-lg
          ${focusRingClasses.blue}
        `}
        aria-expanded={menuOpen}
        aria-controls="admin-navigation"
      >
        {!menuOpen ? (
          <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        ) : (
          <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        )}
        {menuOpen ? 'Close admin menu' : 'Open admin menu'}
      </button>

      {/* Sidebar */}
      <aside
        id="admin-navigation"
        className={`
          ${menuOpen ? 'flex' : 'hidden'} lg:sticky lg:top-0 lg:flex lg:h-dvh
          flex-col lg:border-r
          ${adminSidebarColors.bg} ${adminSidebarColors.border}
        `}
        aria-label="Admin navigation"
      >
        {/* Header */}
        <div className={`p-4 border-b ${dividerColors.border}`}>
          <Link href="/admin/operations" className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center">
              <span className="text-white font-bold text-sm">N</span>
            </div>
            <div>
              <h2 className={`font-semibold ${adminSidebarColors.headerText}`}>
                Admin
              </h2>
              <p className={`text-xs ${adminSidebarColors.headerSubtext}`}>
                NeedThisDone
              </p>
            </div>
          </Link>
        </div>

        {/* Navigation */}
        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
          {adminNavItems.map((item) => {
            const active = isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMenuOpen(false)}
                className={`
                  flex items-center gap-3 px-3 py-2.5 rounded-lg
                  transition-all duration-200
                  ${focusRingClasses.blue}
                  ${active
                    ? `${adminSidebarColors.activeBg} ${adminSidebarColors.activeText} ${adminSidebarColors.activeBorder} -ml-0.5`
                    : `${adminSidebarColors.linkText} ${adminSidebarColors.linkHover} ${adminSidebarColors.linkHoverText}`
                  }
                `}
                aria-current={active ? 'page' : undefined}
              >
                <span className={active ? adminSidebarColors.activeText : adminSidebarColors.iconColors[item.iconColorKey]}>
                  {item.icon}
                </span>
                <span className="font-medium">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Footer */}
        <div className={`shrink-0 border-t p-4 ${dividerColors.border}`}>
          <Link
            href="/"
            className={`
              flex items-center gap-2 text-sm
              ${adminSidebarColors.linkText} ${adminSidebarColors.linkHoverText}
              transition-colors duration-200
            `}
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
            Back to Site
          </Link>
        </div>
      </aside>

    </div>
  );
}
