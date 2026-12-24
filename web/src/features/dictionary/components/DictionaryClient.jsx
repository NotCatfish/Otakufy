"use client";

import { useState, useEffect, useCallback, useRef, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { toRomaji } from 'wanakana';
import {
  getCachedDictionaryChunk,
  getPreloadedDictionary,
  preloadNextDictionaryChunk,
} from '@/lib/routePreload';
import PageContainer from '@/components/PageContainer';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import SmoothFade from '@/components/SmoothFade';
import RevealText from '@/components/RevealText';
import { SETTINGS_KEYS, getSetting } from '@/features/profile/utils/settingsUtils';
import { useLanguage } from '@/context/LanguageContext';
import { PageAnimationGate } from '@/context/PageAnimationContext';
import { PAGE_KEYS } from '@/config/pageKeys';
import { queryDictionaryRpc, sortDictionaryResults } from '@/features/practice/utils/dictionarySearch';

function subscribeStorage(callback) {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('storage', callback);
  return () => window.removeEventListener('storage', callback);
}

export default function DictionaryClient({ initialItems = [] }) {
  const { t } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const [jlptLevel, setJlptLevel] = useState('All');

  const hasInitial = Array.isArray(initialItems) && initialItems.length > 0;
  const [results, setResults] = useState(() => (hasInitial ? initialItems : []));
  const [loading, setLoading] = useState(!hasInitial);
  const usedInitialCacheRef = useRef(hasInitial);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [selectedItem, setSelectedItem] = useState(null);
  const showRomaji = useSyncExternalStore(
    subscribeStorage,
    () => getSetting(SETTINGS_KEYS.SHOW_ROMAJI, false),
    () => false
  );
  const ITEMS_PER_PAGE = 24;

  useEffect(() => {
    queueMicrotask(() => {
      let paramLevel = null;
      let paramQuery = '';
      if (typeof window !== 'undefined') {
        const sp = new URLSearchParams(window.location.search);
        const rawLevel = sp.get('level');
        if (rawLevel && ['All', 'Unrated', 'N5', 'N4', 'N3', 'N2', 'N1'].includes(rawLevel)) {
          paramLevel = rawLevel;
          setJlptLevel(rawLevel);
        }
        const rawQ = (sp.get('q') || '').trim().slice(0, 64);
        if (rawQ) {
          paramQuery = rawQ;
          setSearchQuery(rawQ);
        }
      }
      if (!paramLevel && !paramQuery && !hasInitial) {
        const preloaded = getPreloadedDictionary();
        if (preloaded && preloaded.length > 0) {
          usedInitialCacheRef.current = true;
          setResults(preloaded);
          setLoading(false);
        }
      }
    });
  }, [hasInitial]);

  const fetchDictionary = useCallback(async (reset = false, targetPage = null) => {
    const currentPage = reset ? 0 : (targetPage ?? page);
    const cachedChunk = getCachedDictionaryChunk({
      q: searchQuery,
      level: jlptLevel,
      page: currentPage,
    });
    if (!cachedChunk) {
      setLoading(true);
    }

    const { data, error } = cachedChunk
      ? { data: cachedChunk, error: null }
      : await queryDictionaryRpc({
          searchQuery,
          jlptLevel,
          page: currentPage,
        });

    if (error) {
      console.error('Dictionary fetch error:', error);
    } else {
      const trimmed = searchQuery.trim();
      const processedData = trimmed ? sortDictionaryResults(data, searchQuery) : data;
      if (reset) {
        setResults(processedData);
      } else {
        setResults((prev) => {
          const combined = [...prev, ...processedData];
          return trimmed ? sortDictionaryResults(combined, searchQuery) : combined;
        });
      }
      const more = data.length === ITEMS_PER_PAGE;
      setHasMore(more);
      if (more) {
        preloadNextDictionaryChunk({
          q: searchQuery,
          level: jlptLevel,
          page: currentPage + 1,
        });
      }
    }
    setLoading(false);
  }, [searchQuery, jlptLevel, page]);

  useEffect(() => {
    if (usedInitialCacheRef.current && searchQuery === '' && jlptLevel === 'All') {
      usedInitialCacheRef.current = false;
      preloadNextDictionaryChunk({ q: '', level: 'All', page: 1 });
      return;
    }
    const timeoutId = setTimeout(() => {
      fetchDictionary(true, 0);
    }, 350);
    return () => clearTimeout(timeoutId);
  }, [searchQuery, jlptLevel]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && selectedItem) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setSelectedItem(null);
      }
    };

    if (selectedItem) {
      document.documentElement.style.overflow = 'hidden';
      document.body.style.overflow = 'hidden';
      window.addEventListener('keydown', handleKeyDown);
    } else {
      document.documentElement.style.overflow = '';
      document.body.style.overflow = '';
    }

    return () => {
      document.documentElement.style.overflow = '';
      document.body.style.overflow = '';
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [selectedItem]);

  return (
    <PageAnimationGate pageKey={PAGE_KEYS.DICTIONARY}>
      <PageContainer maxWidth="max-w-[1440px]" className="font-medium text-[var(--foreground)]">
        <SmoothFade as="header" delay={0.1} className="mb-5 md:mb-12 border-b border-[var(--strong-border)] pb-5 md:pb-8 flex flex-col items-center md:items-start text-center md:text-left">
          <h1 className="text-2xl sm:text-3xl md:text-4xl font-semibold tracking-tight text-[var(--foreground)] mb-1.5 sm:mb-2">
            <RevealText text={t("Dictionary")} baseDelay={0.2} />
          </h1>
          <p className="text-sm sm:text-[16.5px] text-[var(--muted-text)]">
            {t("Search through over 50,000 Japanese words, readings, and examples.")}
          </p>
        </SmoothFade>

        {/* Controls: Search + Level Selection Only */}
        <SmoothFade delay={0.2} className="flex flex-col md:flex-row gap-3 sm:gap-4 mb-6 md:mb-12">
          <div className="flex-1 min-w-[200px] relative">
            <Input
              type="text"
              placeholder={t("Search Japanese or English...")}
              value={searchQuery}
              onChange={(e) => {
                setPage(0);
                setSearchQuery(e.target.value);
              }}
              className="pr-12"
            />
            <svg className="w-4 h-4 absolute right-4 top-1/2 -translate-y-1/2 text-[var(--label-text)] pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"></path></svg>
          </div>

          <div className="flex bg-[var(--card-bg)] p-1 rounded-xl border border-[var(--strong-border)] w-full md:w-auto md:shrink-0 overflow-x-auto overflow-y-hidden min-h-[46px] items-center gap-1 hide-scrollbar">
            {['All', 'Unrated', 'N5', 'N4', 'N3', 'N2', 'N1'].map((level) => (
              <Button
                key={level}
                variant="ghost"
                active={jlptLevel === level}
                onClick={() => {
                  setPage(0);
                  setJlptLevel(level);
                }}
                className="min-w-[44px] whitespace-nowrap"
              >
                {level === 'All' ? t("All") : level === 'Unrated' ? t("Unrated") : level}
              </Button>
            ))}
          </div>
        </SmoothFade>

        {/* Results Grid (real crawlable <Link> anchors with progressive modal UX) */}
        <SmoothFade delay={0.3} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {results.map((item, idx) => {
            const firstGlosses = item.senses?.[0]?.glosses?.slice(0, 3)?.join(', ') || '';
            return (
              <Link
                key={`${item.id}-${idx}`}
                href={`/dictionary/${item.id}`}
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
                    e.preventDefault();
                    setSelectedItem(item);
                  }
                }}
                className="mb-module mb-module-themed rounded-2xl p-4 sm:p-6 group flex flex-col justify-between cursor-pointer relative overflow-hidden"
              >
                <div>
                  <div className="flex justify-between items-start gap-2 mb-3 sm:mb-4">
                    <div className="flex flex-wrap gap-1.5">
                      {item.jlpt_level && (
                        <span className="no-hover-invert text-[10px] uppercase tracking-widest px-2 py-1 bg-[var(--card-bg)] border border-[var(--strong-border)] rounded font-medium text-[var(--foreground)]">
                          {item.jlpt_level}
                        </span>
                      )}
                      {item.is_common && (
                        <span className="no-hover-invert text-[10px] uppercase tracking-widest px-2 py-1 bg-[var(--card-bg)] border border-[var(--strong-border)] rounded font-medium text-[var(--foreground)]">
                          {t("Common")}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="text-2xl sm:text-3xl md:text-4xl mb-1.5 sm:mb-2 font-semibold tracking-tight text-[var(--foreground)] group-hover:text-[var(--muted-text)] transition-colors leading-snug">
                    {item.headword}
                  </div>

                  <div className="text-[13px] text-[var(--label-text)] font-medium mb-2">
                    {item.reading}
                    {showRomaji && item.reading ? ` · ${toRomaji(item.reading)}` : ''}
                  </div>

                  {firstGlosses && (
                    <div className="text-[12.5px] text-[var(--muted-text)] line-clamp-2">
                      {firstGlosses}
                    </div>
                  )}
                </div>
              </Link>
            );
          })}
        </SmoothFade>

        {/* Loading State */}
        {loading && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-fade-in py-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="p-6 rounded-2xl border border-white/5 bg-[var(--error-surface)] flex flex-col gap-4">
                <div className="flex justify-between items-center">
                  <div className="h-8 w-24 skeleton-shimmer rounded"></div>
                  <div className="h-4 w-12 skeleton-shimmer rounded-full"></div>
                </div>
                <div className="h-4 w-48 skeleton-shimmer rounded"></div>
                <div className="h-10 w-full skeleton-shimmer rounded-xl mt-2"></div>
              </div>
            ))}
          </div>
        )}

        {/* Empty State */}
        {!loading && results.length === 0 && (
          <div className="py-24 text-center text-[var(--muted-text)] uppercase tracking-widest text-[12px]">
            {t("No results found matching your search.")}
          </div>
        )}

        {/* Load More */}
        {!loading && hasMore && results.length > 0 && (
          <div className="mt-12 text-center">
            <Button
              variant="outline"
              disabled={false}
              onClick={() => {
                const nextPage = page + 1;
                setPage(nextPage);
                fetchDictionary(false, nextPage);
              }}
            >
              {t("Load More")}
            </Button>
          </div>
        )}

        {/* Modal Overlay (portaled to body so always centered in viewport, fixed height + internal scroll) */}
        {selectedItem && typeof document !== 'undefined' && createPortal(
          <div
            data-modal="true"
            role="dialog"
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 animate-fade-in overscroll-none"
            onWheel={(e) => {
              if (e.target === e.currentTarget) e.preventDefault();
            }}
          >
            <div
              className="absolute inset-0 bg-[#000000]/80 backdrop-blur-sm transition-opacity duration-300"
              onClick={() => setSelectedItem(null)}
            ></div>

            <div className="relative bg-[var(--background)] border border-[var(--strong-border)] rounded-2xl p-5 sm:p-8 md:p-10 w-full max-w-2xl h-[82dvh] sm:h-[76vh] max-h-[660px] min-h-0 shadow-2xl animate-scale-up-fast flex flex-col gap-5 sm:gap-6 overflow-y-auto overscroll-contain hide-scrollbar z-10">
              <button
                onClick={() => setSelectedItem(null)}
                className="absolute top-4 right-4 sm:top-6 sm:right-6 w-8 h-8 text-white/30 hover:text-white rounded-full flex items-center justify-center transition-colors focus:outline-none cursor-pointer"
                aria-label="Close"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>

              <div className="flex flex-col gap-4">
                <div className="flex gap-2 items-center flex-wrap pr-8">
                  {selectedItem.jlpt_level && (
                    <span className="text-[10px] uppercase tracking-widest px-2 py-1 bg-[var(--surface-hover)] text-[var(--label-text)] rounded font-medium">
                      {selectedItem.jlpt_level}
                    </span>
                  )}
                  {selectedItem.is_common && (
                    <span className="text-[10px] uppercase tracking-widest px-2 py-1 border border-[var(--strong-border)] text-[var(--label-text)] rounded font-medium">
                      {t("Common")}
                    </span>
                  )}
                  <Link
                    href={`/dictionary/${selectedItem.id}`}
                    className="text-[11px] font-semibold text-[var(--heading-color)] hover:underline ml-auto"
                  >
                    Full Page →
                  </Link>
                </div>

                <h2 className="text-3xl sm:text-4xl md:text-5xl font-semibold tracking-tight mt-1 sm:mt-2 text-[var(--heading-color)] break-words">
                  {selectedItem.headword}
                </h2>

                <div className="flex flex-col gap-1">
                  <div className="text-lg sm:text-xl text-[var(--foreground)]/80 font-medium">
                    {selectedItem.reading}
                    {selectedItem.alt_readings?.length > 0 ? ` (${selectedItem.alt_readings.join(', ')})` : ''}
                  </div>
                  {showRomaji && selectedItem.reading && (
                    <div className="text-[12px] text-[var(--muted-text)] mb-mono uppercase">
                      {toRomaji(selectedItem.reading)}
                    </div>
                  )}
                  {selectedItem.alt_forms?.length > 0 && (
                    <div className="text-[13px] text-[var(--muted-text)]">
                      {t("Other forms")}: {selectedItem.alt_forms.join(', ')}
                    </div>
                  )}
                </div>

                <div className="h-px w-full bg-[var(--card-border)] my-2"></div>

                <div className="flex flex-col gap-6">
                  {Array.isArray(selectedItem.senses) && selectedItem.senses.length > 0 && (
                    <div>
                      <h3 className="mb-label mb-3 text-sm">{t("meanings")}</h3>
                      <ol className="space-y-2.5 text-[14.5px] text-[var(--foreground)]">
                        {selectedItem.senses.map((s) => (
                          <li key={s.order} className="leading-relaxed">
                            <span className="font-mono text-xs text-[var(--muted-text)] mr-2">{s.order}.</span>
                            <span>{Array.isArray(s.glosses) ? s.glosses.join('; ') : ''}</span>
                            {Array.isArray(s.pos) && s.pos.length > 0 && (
                              <span className="ml-2 text-[12px] italic text-[var(--muted-text)]">
                                [{s.pos.join(', ')}]
                              </span>
                            )}
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}

                  {Array.isArray(selectedItem.examples) && selectedItem.examples.length > 0 && (
                    <div className="bg-[var(--surface)] rounded-xl p-6 border border-[var(--strong-border)] space-y-4">
                      <h3 className="mb-label text-sm">{t("example_sentence")}</h3>
                      {selectedItem.examples.map((ex, idx) => {
                        const cleanJp = (ex.jp_text || '').replace(/[{}]/g, '');
                        const cleanEn = (ex.en_text || '').replace(/[{}]/g, '');
                        return (
                        <div key={ex.id || idx} className="space-y-1">
                          <p className="text-[14.5px] font-medium text-[var(--foreground)]">{cleanJp}</p>
                          {showRomaji && cleanJp && (
                            <p className="text-[12.5px] text-[var(--muted-text)] italic">{toRomaji(cleanJp)}</p>
                          )}
                          <p className="text-[13px] text-[var(--muted-text)]">{cleanEn}</p>
                        </div>
                        );
                      })}
                    </div>
                  )}

                  {Array.isArray(selectedItem.kanji_breakdown) && selectedItem.kanji_breakdown.length > 0 && (
                    <div>
                      <h3 className="mb-label mb-3 text-sm">{t("Kanji Breakdown")}</h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {selectedItem.kanji_breakdown.map((kb) => (
                          <div key={kb.kanji} className="p-3 rounded-xl bg-[var(--surface)] border border-[var(--strong-border)] flex items-start gap-3">
                            <span className="text-2xl font-bold text-[var(--heading-color)] leading-none">{kb.kanji}</span>
                            <div className="text-[12.5px] leading-snug">
                              <div className="text-[var(--foreground)] font-medium">
                                {Array.isArray(kb.meanings) ? kb.meanings.slice(0, 3).join(', ') : ''}
                              </div>
                              <div className="text-[var(--muted-text)] text-[11.5px] mt-0.5">
                                {[...(kb.on_readings || []), ...(kb.kun_readings || [])].slice(0, 4).join(' / ')}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
      </PageContainer>
    </PageAnimationGate>
  );
}
