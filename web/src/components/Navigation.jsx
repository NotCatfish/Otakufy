"use client";

import React, { useState, useEffect } from "react";
import TransitionLink from "./TransitionLink";
import { usePathname } from "next/navigation";
import ThemeToggle from "./ThemeToggle";
import LanguageToggle from "./LanguageToggle";
import { useLanguage } from "@/context/LanguageContext";
import UserMenu from '@/features/auth/frontend/UserMenu';
import SmoothFade from "./SmoothFade";
import RevealText from "./RevealText";
import AnimatedLogo from "./AnimatedLogo";
import { useTransitionContext } from '@/context/TransitionContext';
import { useIsMounted } from '@/hooks/useIsMounted';
import { shouldAnimate, incrementVisit } from '@/utils/sessionVisitCounter';
import {
  prefetchDictionaryIntent,
  prefetchLeaderboardIntent,
  prefetchSuggestionsIntent,
} from '@/lib/routePreload';

const NAV_INTENT_PREFETCH = {
  '/dictionary': prefetchDictionaryIntent,
  '/leaderboard': () => prefetchLeaderboardIntent(),
  '/suggestions': prefetchSuggestionsIntent,
};

const NAV_LINKS = [
  { href: "/", label: "Dashboard" },
  { href: "/dictionary", label: "Dictionary" },
  { href: "/guide", label: "Guide" },
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/suggestions", label: "Suggestions" },
  { href: "/settings", label: "Settings" }
];

export default function Navigation() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mounted = useIsMounted();
  const pathname = usePathname();
  const [prevPathname, setPrevPathname] = useState(pathname);
  const { t } = useLanguage();
  const transitionContext = useTransitionContext();
  const hasExitedOnce = transitionContext ? transitionContext.hasExitedOnce : false;
  const [allowInitialAnim] = useState(() => shouldAnimate('site_nav'));
  const isInitialLoad = mounted && allowInitialAnim && !hasExitedOnce;
  const displayT = (key) => (mounted ? t(key) : key);

  useEffect(() => {
    if (mounted) {
      incrementVisit('site_nav');
    }
  }, [mounted]);

  if (prevPathname !== pathname) {
    setPrevPathname(pathname);
    if (mobileMenuOpen) {
      setMobileMenuOpen(false);
    }
  }

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && mobileMenuOpen) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileMenuOpen]);

  return (
    <nav
      className="site-primary-nav sticky top-0 z-50 text-[var(--foreground)] dark:text-white backdrop-blur-md py-3.5 font-light w-full transition-all duration-500 shadow-none"
      suppressHydrationWarning
    >
      <SmoothFade as="div" delay={0.2} disabled={!isInitialLoad} ignoreExit={true} className="flex justify-between items-center w-full px-4 md:px-6 max-w-[1440px] mx-auto gap-2">
        {/* Far Left: Otakufy Logo & Core Links */}
        <div className="flex items-center gap-2 sm:gap-10 min-w-0">
          <TransitionLink href="/" className="min-h-[40px] sm:min-h-[44px] flex items-center shrink-0">
            <AnimatedLogo className="font-serif font-black text-[16px] sm:text-[22px] tracking-wider sm:tracking-widest inline-block relative py-1">
              Otakufy
            </AnimatedLogo>
          </TransitionLink>

          {/* Desktop Main Navigation */}
          <div className="hidden md:flex gap-6 lg:gap-8 text-[15px] font-serif items-center">
            {NAV_LINKS.map(link => {
              const isActive = pathname === link.href || (link.href !== "/" && pathname?.startsWith(link.href));
              const onIntent = NAV_INTENT_PREFETCH[link.href];
              return (
                <TransitionLink
                  key={link.href}
                  href={link.href}
                  onMouseEnter={onIntent}
                  onFocus={onIntent}
                  className={`transition-colors py-1 relative font-bold ${isActive ? "text-[var(--heading-color)]" : "text-[var(--foreground)] hover:text-[var(--theme-color)]"
                    }`}
                >
                  <RevealText text={displayT(link.label)} baseDelay={0.2 + (0.2 * NAV_LINKS.indexOf(link))} disabled={!isInitialLoad} ignoreExit={true} />
                  {isActive && (
                    <span
                      className={`absolute bottom-0 left-0 right-0 h-[2px] bg-[var(--foreground)] rounded-full origin-center ${isInitialLoad ? 'animate-expand-line' : ''}`}
                      style={isInitialLoad ? { animationDelay: `${0.4 + (0.2 * NAV_LINKS.indexOf(link))}s`, opacity: 0, animationFillMode: 'forwards' } : undefined}
                    />
                  )}
                </TransitionLink>
              );
            })}
          </div>
        </div>

        {/* Far Right: Theme Controls (desktop) & Profile Icon Dropdown + Hamburger */}
        <div className="flex items-center gap-1.5 sm:gap-3 ml-auto shrink-0">
          {mounted && (
            <>
              <div className="hidden md:flex items-center gap-2 lg:gap-4">
                <LanguageToggle />
                <ThemeToggle />
              </div>
              <UserMenu />
            </>
          )}

          {/* Hamburger Menu Button for Mobile (< 768px) */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden min-w-[38px] min-h-[38px] p-2 rounded-xl border border-[var(--strong-border)] bg-[var(--card-bg)] text-[var(--foreground)] dark:border-white/15 dark:bg-white/5 dark:hover:bg-white/10 dark:text-white flex flex-col justify-center items-center gap-1.5 transition-all shrink-0"
            aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={mobileMenuOpen}
          >
            <span className={`block w-4.5 h-0.5 bg-current transition-transform duration-300 ${mobileMenuOpen ? "rotate-45 translate-y-[7px]" : ""}`} />
            <span className={`block w-4.5 h-0.5 bg-current transition-opacity duration-300 ${mobileMenuOpen ? "opacity-0" : ""}`} />
            <span className={`block w-4.5 h-0.5 bg-current transition-transform duration-300 ${mobileMenuOpen ? "-rotate-45 -translate-y-[7px]" : ""}`} />
          </button>
        </div>
      </SmoothFade>

      {/* Mobile Drawer (< 768px) */}
      {mobileMenuOpen && (
        <div data-modal="true" role="dialog" className="md:hidden px-4 pt-3.5 pb-6 mt-3 border-t border-[var(--strong-border)] dark:border-white/10 flex flex-col gap-2 animate-fade-in font-serif">
          <div className="flex items-center justify-between gap-3 pb-3 mb-1 border-b border-[var(--strong-border)]/60 dark:border-white/10">
            <span className="text-xs font-sans uppercase tracking-[0.16em] text-[var(--muted-text)] font-semibold">
              {t("Settings")}
            </span>
            <div className="flex items-center gap-2">
              <LanguageToggle />
              <ThemeToggle />
            </div>
          </div>
          {NAV_LINKS.map(link => {
            const isActive = pathname === link.href || (link.href !== "/" && pathname?.startsWith(link.href));
            return (
              <TransitionLink
                key={link.href}
                href={link.href}
                className={`min-h-[44px] px-4 py-3 rounded-xl text-[15px] font-bold flex items-center justify-between transition-colors ${isActive
                    ? "bg-[var(--foreground)] text-[var(--background)] border border-[var(--foreground)]"
                    : "text-[var(--muted-text)] hover:bg-black/5 dark:hover:bg-white/5 hover:text-[var(--foreground)]"
                  }`}
              >
                <span>{t(link.label)}</span>
                {isActive && <span className="text-xs bg-[var(--background)] text-[var(--foreground)] font-sans px-2 py-0.5 rounded-full uppercase tracking-wider font-bold">{t("Active")}</span>}
              </TransitionLink>
            );
          })}
        </div>
      )}
    </nav>
  );
}
