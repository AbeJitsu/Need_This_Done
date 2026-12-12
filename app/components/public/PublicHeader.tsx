"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  CALMER_BRAND,
  CALMER_MARK_URL,
  CALMER_NAVIGATION,
  CALMER_VISIT_ACTION,
} from "@/lib/calmer-public";
import { isPublicRouteCurrent } from "@/lib/public-journey";

const links = CALMER_NAVIGATION;
const subscribeToHydration = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export default function PublicHeader() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // Avoid losing the first tap while server-rendered controls are hydrating.
  const interactive = useSyncExternalStore(subscribeToHydration, clientReady, serverReady);

  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [open]);

  return (
    <header className="public-header sticky top-0 z-40 border-b border-[var(--public-ink)]/10 bg-[var(--public-cream)]/95 text-[var(--public-ink)] backdrop-blur">
      <div className="mx-auto flex min-h-[72px] max-w-6xl items-center justify-between px-5 sm:px-8 lg:min-h-[80px]">
        <Link
          href="/"
          className="pf-wordmark"
          onClick={() => setOpen(false)}
        >
          <Image src={CALMER_MARK_URL} width={38} height={38} alt="" aria-hidden="true"
            className="pf-wordmark-mark" unoptimized />
          <span>
            <strong>{CALMER_BRAND.name}</strong><small>{CALMER_BRAND.tagline}</small>
          </span>
        </Link>
        <nav
          aria-label="Main navigation"
          className="hidden items-center gap-1 lg:flex"
        >
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={
                isPublicRouteCurrent(pathname, link.href) ? "page" : undefined
              }
              className={`inline-flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-semibold transition ${isPublicRouteCurrent(pathname, link.href) ? "bg-[var(--public-soft)] text-[var(--public-ink)]" : "text-[#40564e] hover:text-[var(--public-green)]"}`}
            >
              {link.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <Link href="/login?next=/my-visits" className="hidden text-sm font-semibold sm:inline-flex">Sign in</Link>
          <Link
            href={CALMER_VISIT_ACTION.href}
            className="hidden items-center rounded-full bg-[var(--public-green)] px-6 py-2.5 text-sm font-bold text-white transition hover:bg-[#0c563e] focus-visible:ring-[#d0a94f] sm:inline-flex"
          >
            {CALMER_VISIT_ACTION.label}
          </Link>
          <button
            ref={trigger}
            type="button"
            className="grid h-11 w-11 place-items-center rounded-lg transition hover:bg-[var(--public-sand)] focus-visible:ring-[#d0a94f] lg:hidden"
            aria-label={open ? "Close navigation menu" : "Open navigation menu"}
            disabled={!interactive}
            aria-expanded={open}
            aria-controls="public-mobile-navigation"
            onClick={() => setOpen((value) => !value)}
          >
            {open ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
          </button>
        </div>
      </div>
      {open && (
        <nav
          id="public-mobile-navigation"
          aria-label="Mobile navigation"
          className="max-h-[calc(100dvh_-_72px)] overflow-y-auto overscroll-contain border-t border-[var(--public-ink)]/10 bg-[var(--public-cream)] px-5 py-3 lg:hidden"
        >
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onClick={() => setOpen(false)}
              aria-current={
                isPublicRouteCurrent(pathname, link.href) ? "page" : undefined
              }
              className={`block rounded-lg px-3 py-3 font-semibold text-[var(--public-ink)] hover:bg-[var(--public-soft)] ${isPublicRouteCurrent(pathname, link.href) ? "bg-[var(--public-soft)]" : ""}`}
            >
              {link.label}
            </Link>
          ))}
          <Link href="/login?next=/my-visits" className="block rounded-lg px-3 py-3 font-semibold" onClick={() => setOpen(false)}>Sign in</Link>
          <Link
            href={CALMER_VISIT_ACTION.href}
            onClick={() => setOpen(false)}
            className="mt-2 block rounded-lg bg-[var(--public-green)] px-3 py-3 text-center font-bold text-white"
          >
            {CALMER_VISIT_ACTION.label}
          </Link>
        </nav>
      )}
    </header>
  );
}
