"use client";

import { usePathname } from "next/navigation";
import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import PublicHeader from "./PublicHeader";
import PublicFooter from "./PublicFooter";
import Link from "next/link";
import { CALMER_QUESTION_ACTION, CALMER_VISIT_ACTION } from "@/lib/calmer-public";
import PublicEngagementTracker from "./PublicEngagementTracker";

const privatePrefixes = [
  "/dashboard",
  "/employee",
  "/prospecting",
  "/admin",
  "/account",
];

export default function PublicChrome({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  if (pathname === '/visit' || pathname === '/my-visits') return <>{children}</>;
  const isPrivate = privatePrefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  if (isPrivate)
    return (
      <>
        <Navigation />
        {children}
        <Footer />
      </>
    );
  return (
    <div className="public-shell" data-public-page={pathname}>
      <PublicEngagementTracker />
      <PublicHeader />
      {children}
      {!["/", "/login", "/contact", "/booking", "/how-it-works"].includes(pathname) && <section className="calmer-shared-cta pf-wrap" aria-label="Next steps"><p>What would make your life easier?</p><div className="pf-actions"><Link className="pf-button pf-button--green" href={CALMER_VISIT_ACTION.href}>{CALMER_VISIT_ACTION.label}</Link><Link className="pf-text-link" href={CALMER_QUESTION_ACTION.href}>{CALMER_QUESTION_ACTION.label}</Link></div></section>}
      <PublicFooter />
    </div>
  );
}
