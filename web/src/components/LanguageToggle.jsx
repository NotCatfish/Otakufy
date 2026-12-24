"use client";

import { useLanguage } from "@/context/LanguageContext";

export default function LanguageToggle() {
  const { lang, toggleLang } = useLanguage();

  return (
    <button
      onClick={toggleLang}
      className="h-9 sm:h-11 min-h-[36px] sm:min-h-[44px] px-2.5 sm:px-3.5 rounded-full glass-panel hover:scale-105 transition-all flex items-center justify-center gap-1.5 sm:gap-2 shadow-sm border border-[var(--strong-border)] bg-[var(--card-bg)] dark:border-white/15 dark:bg-black/40 dark:hover:bg-black/60 group shrink-0"
      aria-label="Toggle Application Language (English / 日本語)"
      title={lang === "en" ? "Switch to Japanese (日本語)" : "Switch to English"}
    >
      <span className={`text-xs font-bold tracking-wider transition-colors ${lang === "en" ? "text-[var(--foreground)] dark:text-white underline decoration-[var(--heading-color)] dark:decoration-white decoration-2 underline-offset-4" : "text-[var(--muted-text)] dark:text-white/40 group-hover:text-[var(--foreground)] dark:group-hover:text-white/70"}`}>
        EN
      </span>
      <span className="text-[var(--muted-text)]/50 dark:text-white/20 text-[10px] select-none">/</span>
      <span className={`text-xs font-bold tracking-wider transition-colors ${lang === "ja" ? "text-[var(--foreground)] dark:text-white underline decoration-[var(--heading-color)] dark:decoration-white decoration-2 underline-offset-4" : "text-[var(--muted-text)] dark:text-white/40 group-hover:text-[var(--foreground)] dark:group-hover:text-white/70"}`}>
        JP
      </span>
    </button>
  );
}
