import Link from 'next/link';
import PageContainer from '@/components/PageContainer';

export const revalidate = 86400;

export const metadata = {
  title: 'JLPT N5–N1 Study Guide & Platform Overview | Otakufy',
  description:
    'Learn how each Otakufy section works (Kanji, Vocabulary, Grammar, Reading, Listening, Mock Exam, and 50k+ Dictionary) and explore JLPT N5–N1 level guides.',
  alternates: {
    canonical: '/guide',
  },
  openGraph: {
    title: 'JLPT N5–N1 Study Guide & Platform Overview | Otakufy',
    description:
      'How each Otakufy study mode works plus dedicated JLPT N5–N1 level guides, study methods, and reading checks.',
    url: '/guide',
    type: 'website',
  },
};

const PLATFORM_SECTIONS = [
  {
    name: 'Kana (Hiragana & Katakana)',
    desc: 'Start here: master all 107 Hiragana and 138 Katakana characters (gojuon, dakuten, yoon, and extended loanwords) before JLPT.',
  },
  {
    name: 'Kanji',
    desc: 'Drill kanji meanings, onyomi/kunyomi readings, and compounds with spaced repetition.',
  },
  {
    name: 'Vocabulary',
    desc: 'Practice words by kanji, kana, or English meaning with example sentences.',
  },
  {
    name: 'Grammar',
    desc: 'Master particles, verb conjugations, and JLPT sentence patterns in context.',
  },
  {
    name: 'Reading',
    desc: 'Build speed and comprehension on short and long passages with optional furigana.',
  },
  {
    name: 'Listening',
    desc: 'Train your ear with native-paced Japanese audio questions for every JLPT tier.',
  },
  {
    name: 'Random / SRS Review',
    desc: 'Automatically reviews your due flashcards first, or mixes questions across topics.',
  },
  {
    name: 'JLPT Mock Exam',
    desc: 'Take 10,000+ dynamic 2-part tests (Written + Listening) in Flexible or Strict timed mode.',
  },
  {
    name: '50k+ Dictionary',
    desc: 'Search 50,000+ words with JLPT tags, kanji breakdowns, and example sentences.',
  },
];

const JLPT_LEVELS = [
  { level: 'N5', slug: 'n5', label: 'Beginner', desc: 'Foundational kana, ~100 basic kanji, core particles, and everyday survival phrases.' },
  { level: 'N4', slug: 'n4', label: 'Elementary', desc: 'Daily conversation grammar, ~300 kanji, verb conjugations, and essential expressions.' },
  { level: 'N3', slug: 'n3', label: 'Intermediate', desc: 'Bridge to native Japanese, ~650 kanji, nuanced grammar, and real-world reading.' },
  { level: 'N2', slug: 'n2', label: 'Upper Intermediate', desc: 'News, workplace Japanese, ~1,000 kanji, and complex multi-clause passages.' },
  { level: 'N1', slug: 'n1', label: 'Advanced Mastery', desc: 'Academic, literary, and abstract Japanese across 2,000+ kanji and high-level nuance.' },
];

export default function GuidePage() {
  return (
    <PageContainer className="py-6 sm:py-12 px-4 sm:px-6 max-w-6xl mx-auto">
      <header className="mb-6 sm:mb-10 border-b border-[var(--card-border)] pb-4 sm:pb-6">
        <h1 className="text-2xl sm:text-4xl font-bold text-[var(--heading-color)] tracking-tight mb-1.5 sm:mb-2">
          Otakufy Study Guide
        </h1>
        <p className="text-sm sm:text-[15px] text-[var(--muted-text)] leading-relaxed max-w-3xl">
          How each study mode on Otakufy works, plus dedicated study plans and reading checks for JLPT N5 through N1.
        </p>
      </header>

      <section aria-label="What Each Section Does" className="mb-8 sm:mb-12">
        <h2 className="text-lg sm:text-xl font-bold text-[var(--heading-color)] mb-3 sm:mb-4">
          What Each Section Does
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {PLATFORM_SECTIONS.map((sec) => (
            <div
              key={sec.name}
              className="mb-card mb-card-static rounded-xl p-4 border border-[var(--card-border)] flex flex-col gap-1.5"
            >
              <div className="text-base font-bold text-[var(--foreground)]">{sec.name}</div>
              <p className="text-xs text-[var(--muted-text)] leading-relaxed">{sec.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <section aria-label="Recommended Learning Order" className="mb-8 sm:mb-12">
        <div className="mb-card mb-card-static rounded-xl p-5 border border-[var(--card-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="text-xs uppercase tracking-[0.18em] text-[var(--heading-color)] font-semibold mb-1">
              Recommended Learning Order
            </div>
            <h2 className="text-lg font-bold text-[var(--foreground)]">
              1. Learn Hiragana &amp; Katakana First → 2. Progress Through JLPT N5–N1
            </h2>
            <p className="text-xs sm:text-sm text-[var(--muted-text)] leading-relaxed mt-1 max-w-2xl">
              If you are new to Japanese, start in the Kana module to lock in all Hiragana and Katakana combinations first, then move on to JLPT N5 Vocabulary, Grammar, and Kanji.
            </p>
          </div>
          <Link
            href="/practice/kana"
            className="shrink-0 px-4 py-2.5 rounded-lg border border-[var(--strong-border)] bg-[var(--card-bg)] text-xs font-bold uppercase tracking-wider text-[var(--foreground)] hover:bg-[var(--foreground)] hover:text-[var(--background)] transition-colors text-center"
          >
            Start Kana Practice →
          </Link>
        </div>
      </section>

      <section aria-label="JLPT Level Guides N5 to N1">
        <h2 className="text-xl font-bold text-[var(--heading-color)] mb-4">
          JLPT Level Guides (N5 to N1)
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {JLPT_LEVELS.map((item) => (
            <Link
              key={item.level}
              href={`/jlpt/${item.slug}`}
              className="mb-module mb-module-themed rounded-xl p-5 flex flex-col justify-between gap-3 border border-[var(--card-border)] transition-colors"
            >
              <div>
                <div className="text-2xl font-bold text-[var(--foreground)]">{item.level}</div>
                <div className="text-[11px] uppercase tracking-[0.15em] text-[var(--heading-color)] font-semibold mt-0.5">
                  {item.label}
                </div>
                <p className="text-xs text-[var(--muted-text)] leading-relaxed mt-2">
                  {item.desc}
                </p>
              </div>
              <span className="text-xs font-semibold text-[var(--foreground)]">
                Open {item.level} Guide →
              </span>
            </Link>
          ))}
        </div>
      </section>
    </PageContainer>
  );
}
