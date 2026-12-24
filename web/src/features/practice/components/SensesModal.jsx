"use client";

import React, { useEffect, useRef } from 'react';
import { X, BookOpen } from 'lucide-react';

export default function SensesModal({ card, isOpen, onClose, tLocal = (s) => s }) {
  const contentRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e) => {
      if (e.key === 'Escape' || e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        onClose();
      }
    };

    const handleWheel = (e) => {
      const container = contentRef.current;
      if (!container) return;

      if (!container.contains(e.target)) {
        e.preventDefault();
        container.scrollTop += e.deltaY;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('wheel', handleWheel);
    };
  }, [isOpen, onClose]);

  if (!isOpen || !card) return null;

  const senses = card.senses || [];
  const primaryReading = (card.reading && (Array.isArray(card.reading) ? card.reading[0] : card.reading)) || 
                         (card.readings && card.readings[0]) || '';
  const allReadings = Array.isArray(card.reading)
    ? card.reading
    : Array.isArray(card.readings)
      ? card.readings
      : card.reading
        ? [card.reading]
        : [];
  const allMeanings = Array.isArray(card.meaning)
    ? card.meaning
    : Array.isArray(card.meanings)
      ? card.meanings
      : card.meaning
        ? [card.meaning]
        : [];
  const fallbackExample = card.example || (Array.isArray(card.examples) && card.examples[0]) || null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[var(--background)]/75 dark:bg-black/85 backdrop-blur-md animate-fade-in"
      onClick={onClose}
      data-modal="true"
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-xl bg-[var(--foreground)] text-[var(--background)] dark:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:text-white border border-[var(--foreground)] dark:border-[var(--heading-color)] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-scale-up"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 border-b border-[var(--background)]/20 dark:border-white/20 bg-transparent">
          <div className="flex items-center gap-2">
            <span className="text-2xl font-light text-[var(--background)] dark:text-white font-serif tracking-wide">
              {card.kanji}
            </span>
            {primaryReading && (
              <span className="text-sm text-[var(--background)]/75 dark:text-white/75 font-light">
                ({primaryReading})
              </span>
            )}
            {card.jlpt_level && (
              <span className="text-[10px] uppercase font-bold tracking-widest px-2.5 py-0.5 rounded-full border border-[var(--strong-border)] bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white">
                {card.jlpt_level}
              </span>
            )}
          </div>

          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--background)]/75 dark:text-white/75 hover:text-[var(--background)] dark:hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            title={tLocal("Close (Esc or E)")}
          >
            <X size={18} />
          </button>
        </div>

        {/* Content */}
        <div ref={contentRef} className="p-4 sm:p-6 overflow-y-auto space-y-4 custom-scrollbar overscroll-contain">
          {senses.length > 0 ? (
            senses.map((s, idx) => {
              const exJa = s.example?.ja || (idx === 0 && card.example?.ja ? card.example.ja : null);
              const exEn = s.example?.en || (idx === 0 && card.example?.en ? card.example.en : null);
              const cleanJa = typeof exJa === 'string' ? exJa.replace(/[{}]/g, '') : exJa;
              const cleanEn = typeof exEn === 'string' ? exEn.replace(/[{}]/g, '') : exEn;

              return (
                <div
                  key={idx}
                  className="p-4 rounded-xl border border-[var(--strong-border)] bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white transition-all duration-300 space-y-3 shadow-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold uppercase tracking-[0.2em] text-[var(--foreground)] dark:text-white">
                      {tLocal("Sense")} {s.sense_index || idx + 1}
                    </span>
                  </div>

                  {/* Synonym & Definition Badges */}
                  <div className="flex flex-wrap gap-2">
                    {(s.meanings || []).map((m, mIdx) => (
                      <span
                        key={mIdx}
                        className="px-3.5 py-1.5 rounded-full text-sm font-medium tracking-wide bg-[var(--surface)] dark:bg-[#1c1c1e] text-[var(--foreground)] dark:text-white border border-[var(--strong-border)] shadow-xs"
                      >
                        {m}
                      </span>
                    ))}
                  </div>

                  {/* Japanese Example & English Translation */}
                  {cleanJa && (
                    <div className="mt-3 pt-3 border-t border-[var(--strong-border)]/60 flex flex-col gap-2">
                      <span className="text-xs uppercase tracking-[0.18em] text-[var(--muted-text)] font-semibold">
                        {tLocal("Example")}
                      </span>
                      <div className="flex flex-col gap-1">
                        <p className="text-base text-[var(--theme-color,#F59E0B)] font-serif tracking-wide leading-relaxed">
                          {cleanJa}
                        </p>
                        {cleanEn && (
                          <p className="text-sm text-[var(--foreground)]/85 dark:text-white/85 font-light italic leading-relaxed">
                            {cleanEn}
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            <div className="p-4 rounded-xl border border-[var(--strong-border)] bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white space-y-3 shadow-xs">
              {allReadings.length > 0 && (
                <div>
                  <span className="text-xs uppercase tracking-[0.18em] text-[var(--muted-text)] font-semibold block mb-1.5">
                    {tLocal("Reading")}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {allReadings.map((r, rIdx) => (
                      <span
                        key={rIdx}
                        className="px-3 py-1 rounded-full text-sm font-medium bg-[var(--surface)] dark:bg-[#1c1c1e] text-[var(--foreground)] dark:text-white border border-[var(--strong-border)]"
                      >
                        {r}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {allMeanings.length > 0 && (
                <div>
                  <span className="text-xs uppercase tracking-[0.18em] text-[var(--muted-text)] font-semibold block mb-1.5">
                    {tLocal("Meaning")}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {allMeanings.map((m, mIdx) => (
                      <span
                        key={mIdx}
                        className="px-3.5 py-1.5 rounded-full text-sm font-medium tracking-wide bg-[var(--surface)] dark:bg-[#1c1c1e] text-[var(--foreground)] dark:text-white border border-[var(--strong-border)]"
                      >
                        {m}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {fallbackExample?.ja && (
                <div className="pt-3 border-t border-[var(--strong-border)]/60 flex flex-col gap-1.5">
                  <span className="text-xs uppercase tracking-[0.18em] text-[var(--muted-text)] font-semibold">
                    {tLocal("Example")}
                  </span>
                  <p className="text-base text-[var(--theme-color,#F59E0B)] font-serif tracking-wide leading-relaxed">
                    {String(fallbackExample.ja).replace(/[{}]/g, '')}
                  </p>
                  {fallbackExample.en && (
                    <p className="text-sm text-[var(--foreground)]/85 dark:text-white/85 font-light italic leading-relaxed">
                      {String(fallbackExample.en).replace(/[{}]/g, '')}
                    </p>
                  )}
                </div>
              )}

              {allReadings.length === 0 && allMeanings.length === 0 && !fallbackExample?.ja && (
                <div className="text-center py-6 text-[var(--muted-text)] text-sm">
                  <BookOpen size={24} className="mx-auto mb-2 opacity-50" />
                  {tLocal("This card contains a single primary nuance.")}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3 sm:py-3.5 border-t border-[var(--background)]/20 dark:border-white/20 bg-transparent flex items-center justify-end sm:justify-between text-[11px] text-[var(--background)]/80 dark:text-white/80">
          <span className="hidden sm:inline">
            <kbd className="px-1.5 py-0.5 border border-[var(--strong-border)] rounded mx-1 font-mono text-[10px] bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white">
              E
            </kbd>
            /
            <kbd className="px-1.5 py-0.5 border border-[var(--strong-border)] rounded mx-1 font-mono text-[10px] bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white">
              Esc
            </kbd>
            {tLocal("to Close")}
          </span>
          <button
            onClick={onClose}
            className="px-6 py-2 rounded-full text-xs uppercase tracking-[0.1em] font-medium border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] transition-all shadow-sm cursor-pointer"
          >
            {tLocal("Done")}
          </button>
        </div>
      </div>
    </div>
  );
}
