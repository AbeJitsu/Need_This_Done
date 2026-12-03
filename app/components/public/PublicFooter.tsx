"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CALMER_BRAND, CALMER_NAVIGATION, CALMER_OWNER_ACCESS, CALMER_HELP_ACTION, CALMER_STATUS_HELP, CALMER_VISIT_ACTION, CALMER_VISIT_IDEAS } from "@/lib/calmer-public";
import { isPublicRouteCurrent } from "@/lib/public-journey";

export default function PublicFooter() {
  const pathname = usePathname();
  return (
    <footer className="pf-footer">
      <div className="pf-wrap">
        <div className="pf-footer-inner">
          <div>
            <Link href="/" className="pf-footer-name">{CALMER_BRAND.name}</Link>
            <p><strong>{CALMER_BRAND.serviceName}</strong><br />{CALMER_BRAND.tagline}</p>
            <p>Planned service area: {CALMER_BRAND.area}</p>
          </div>
          <nav aria-label="Footer navigation">
            {CALMER_NAVIGATION.map((link) => (
              <Link key={link.href} href={link.href} aria-current={isPublicRouteCurrent(pathname, link.href) ? "page" : undefined}>{link.label}</Link>
            ))}
            <Link href="/philosophy">Our Philosophy</Link>
            <Link href={CALMER_VISIT_IDEAS.href}>{CALMER_VISIT_IDEAS.label}</Link>
            <Link href={CALMER_VISIT_ACTION.href}>{CALMER_VISIT_ACTION.label}</Link>
            <Link href={CALMER_HELP_ACTION.href}>{CALMER_HELP_ACTION.label}</Link>
            <Link href={CALMER_STATUS_HELP.href}>{CALMER_STATUS_HELP.label}</Link>
          </nav>
        </div>
        <div className="pf-footer-bottom">
          <span>{CALMER_BRAND.name} / {CALMER_BRAND.serviceName}</span>
          <div>
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
            <Link href={CALMER_OWNER_ACCESS.href}>{CALMER_OWNER_ACCESS.label}</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
