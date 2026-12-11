"use client";

import React from 'react';
import { useLanguage } from '@/context/LanguageContext';

const VALID_RANKS = new Set(['N5', 'N4', 'N3', 'N2', 'N1']);

export default function JlptRankBadge({ rank, size = 'md', className = '' }) {
  const { lang } = useLanguage();
  const normalized = typeof rank === 'string' ? rank.trim().toUpperCase() : '';
  const hasRank = VALID_RANKS.has(normalized);

  const sizeClasses =
    size === 'sm'
      ? 'px-2.5 py-0.5 text-[10px] tracking-[0.12em]'
      : 'px-3.5 py-1.5 text-[13px] tracking-[0.06em]';

  const label = hasRank
    ? `JLPT ${normalized}`
    : lang === 'ja'
      ? 'JLPT 未認定'
      : 'Unranked';

  return (
    <span
      className={`no-hover-invert inline-flex items-center rounded-full border font-medium whitespace-nowrap ${sizeClasses} ${
        hasRank
          ? 'bg-[var(--badge-streak-bg)] border-[var(--badge-streak-border)] text-[var(--badge-streak-text)] font-semibold uppercase'
          : 'bg-[var(--badge-xp-bg)] border-[var(--badge-xp-border)] text-[var(--badge-xp-text)]'
      } ${className}`}
      title={hasRank ? `Verified ${label} Badge` : 'Pass a JLPT Badge Exam to earn a rank'}
    >
      {label}
    </span>
  );
}
