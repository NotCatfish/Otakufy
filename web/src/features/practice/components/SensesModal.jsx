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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--background)]/75 dark:bg-black/85 backdrop-blur-md animate-fade-in"
      onClick={onClose}
      data-modal="true"
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-xl bg-[var(--background)] dark:bg-[#121212] border border-[var(--strong-border)] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh] backdrop-blur-xl animate-scale-up"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--strong-border)] bg-[var(--surface)]/50">
          <div className="flex items-center gap-2">
            <span className="text-2xl font-light text-[var(--foreground)] font-serif tracking-wide">
              {card.kanji}
            </span>
            {primaryReading && (
              <span className="text-sm text-[var(--muted-text)] font-light">
                ({primaryReading})
              </span>
            )}
            {card.jlpt_level && (
              <span className="text-[10px] uppercase font-bold tracking-widest px-2.5 py-0.5 rounded-full border border-[var(--strong-border)] bg-[var(--surface)] text-[var(--foreground)]">
                {card.jlpt_level}
              </span>
            )}
          </div>

          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--muted-text)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
            title={tLocal("Close (Esc or E)")}
          >
            <X size={18} />
          </button>
        </div>

        {/* Content */}
        <div ref={contentRef} className="p-6 overflow-y-auto space-y-4 custom-scrollbar overscroll-contain">
          {senses.length > 0 ? (
            senses.map((s, idx) => {
              const exJa = s.example?.ja || (idx === 0 && card.example?.ja ? card.example.ja : null);
              const exEn = s.example?.en || (idx === 0 && card.example?.en ? card.example.en : null);
              const cleanJa = typeof exJa === 'string' ? exJa.replace(/[{}]/g, '') : exJa;
              const cleanEn = typeof exEn === 'string' ? exEn.replace(/[{}]/g, '') : exEn;

              return (
                <div
                  key={idx}
                  className="p-4 rounded-xl border border-[var(--strong-border)] bg-[var(--background)] hover:border-[var(--foreground)]/40 transition-all duration-300 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold uppercase tracking-[0.2em] text-[var(--foreground)]">
                      {tLocal("Sense")} {s.sense_index || idx + 1}
                    </span>
                  </div>

                  {/* Synonym & Definition Badges */}
                  <div className="flex flex-wrap gap-2">
                    {(s.meanings || []).map((m, mIdx) => (
                      <span
                        key={mIdx}
                        className="px-3.5 py-1.5 rounded-full text-sm font-medium tracking-wide bg-[var(--surface)] text-[var(--foreground)] border border-[var(--strong-border)] shadow-xs"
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
                          <p className="text-sm text-[var(--foreground)]/85 font-light italic leading-relaxed">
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
            <div className="text-center py-8 text-[var(--muted-text)] text-sm">
              <BookOpen size={24} className="mx-auto mb-2 opacity-50" />
              {tLocal("This card contains a single primary nuance.")}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-[var(--strong-border)] bg-[var(--surface)]/50 flex items-center justify-between text-[11px] text-[var(--muted-text)]">
          <span>
            <kbd className="px-1.5 py-0.5 border border-[var(--strong-border)] rounded mx-1 font-mono text-[10px] bg-[var(--background)] text-[var(--foreground)]">
              E
            </kbd>
            /
            <kbd className="px-1.5 py-0.5 border border-[var(--strong-border)] rounded mx-1 font-mono text-[10px] bg-[var(--background)] text-[var(--foreground)]">
              Esc
            </kbd>
            {tLocal("to Close")}
          </span>
          <button
            onClick={onClose}
            className="px-6 py-2 rounded-full text-xs uppercase tracking-[0.1em] font-medium bg-[var(--foreground)] text-[var(--background)] hover:opacity-90 transition-all shadow-sm cursor-pointer"
          >
            {tLocal("Done")}
          </button>
        </div>
      </div>
    </div>
  );
}
