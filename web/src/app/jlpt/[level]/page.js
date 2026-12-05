import Link from 'next/link';
import { notFound } from 'next/navigation';
import PageContainer from '@/components/PageContainer';
import { getDictionaryEntriesByLevel } from '@/lib/dictionaryServer';

export const revalidate = 86400;
export const dynamicParams = false;

const JLPT_LEVELS = {
  n5: {
    code: 'N5',
    badge: 'Beginner',
    kanjiTarget: '~100 Kanji',
    vocabTarget: '~800 Words',
    summary:
      'Master foundational Japanese: hiragana, katakana, everyday greetings, basic sentence particles, and essential beginner kanji.',
    focus: [
      'Core polite verb conjugations (〜ます / 〜ません / 〜ました)',
      'Essential particles (は, が, を, に, で, へ, と, も)',
      'Numbers, dates, time, family, and daily-life vocabulary',
    ],
  },
  n4: {
    code: 'N4',
    badge: 'Elementary',
    kanjiTarget: '~300 Kanji',
    vocabTarget: '~1,500 Words',
    summary:
      'Build conversational fluency with plain-form conjugations, te-form patterns, potential/volitional expressions, and everyday kanji.',
    focus: [
      'て-form requests, permissions, and ongoing states (〜ている / 〜てみる)',
      'Plain-form clauses, quoting (〜と思う / 〜と言う), and comparisons',
      'Core transitive vs. intransitive verb pairs and keigo basics',
    ],
  },
  n3: {
    code: 'N3',
    badge: 'Intermediate',
    kanjiTarget: '~650 Kanji',
    vocabTarget: '~3,750 Words',
    summary:
      'Bridge the gap from textbook Japanese to natural media, news articles, passive/causative structures, and nuanced grammar.',
    focus: [
      'Passive, causative, and causative-passive verb forms',
      'Nuanced conjunctions, hearsay, and conjecture (〜そうだ / 〜ようだ / 〜らしい)',
      'Longer reading passages and natural-speed listening comprehension',
    ],
  },
  n2: {
    code: 'N2',
    badge: 'Upper-Intermediate',
    kanjiTarget: '~1,000 Kanji',
    vocabTarget: '~6,000 Words',
    summary:
      'Read newspapers, business emails, and essays with confidence while mastering formal written grammar and keigo.',
    focus: [
      'Formal written connectors and compound grammar patterns',
      'Business keigo (尊敬語 & 謙譲語) and workplace listening scenarios',
      'Fast skimming and inference across multi-paragraph passages',
    ],
  },
  n1: {
    code: 'N1',
    badge: 'Advanced',
    kanjiTarget: '~2,000+ Kanji',
    vocabTarget: '~10,000+ Words',
    summary:
      'Achieve near-native Japanese proficiency across abstract essays, literature, classical-rooted grammar, and nuanced idioms.',
    focus: [
      'Literary, legal, and classical-derived grammar expressions',
      'Low-frequency kanji compounds, yojijukugo, and subtle synonyms',
      'High-speed, inference-heavy academic and professional listening',
    ],
  },
};

export function generateStaticParams() {
  return Object.keys(JLPT_LEVELS).map((level) => ({ level }));
}

export async function generateMetadata({ params }) {
  const { level } = await params;
  const info = JLPT_LEVELS[String(level || '').toLowerCase()];
  if (!info) return {};

  return {
    title: `JLPT ${info.code} Study Guide, Vocabulary & Free Practice`,
    description: `Free JLPT ${info.code} (${info.badge}) Kanji, Vocabulary, Grammar, Reading & Listening practice plus 10,000+ dynamically generated mock exams on Otakufy.`,
    openGraph: {
      title: `JLPT ${info.code} Study Guide, Vocabulary & Free Practice | Otakufy`,
      description: `${info.summary} Practice ${info.kanjiTarget} and ${info.vocabTarget} with adaptive SRS and dynamic mock exams.`,
      url: `/jlpt/${level.toLowerCase()}`,
      type: 'website',
    },
  };
}

export default async function JlptLevelPage({ params }) {
  const { level } = await params;
  const key = String(level || '').toLowerCase();
  const info = JLPT_LEVELS[key];
  if (!info) notFound();

  const sampleWords = await getDictionaryEntriesByLevel(info.code, 24);
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://otakufy.vercel.app';

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Otakufy', item: siteUrl },
      { '@type': 'ListItem', position: 2, name: `JLPT ${info.code}`, item: `${siteUrl}/jlpt/${key}` },
    ],
  };

  return (
    <PageContainer className="py-10 md:py-16">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      <div className="mb-10">
        <div className="flex flex-wrap items-center gap-2.5 mb-4">
          <span className="px-3 py-1 rounded-full text-xs font-bold uppercase tracking-widest bg-[var(--surface)] border border-[var(--strong-border)] text-[var(--heading-color)]">
            JLPT {info.code} · {info.badge}
          </span>
          <span className="px-3 py-1 rounded-full text-xs font-mono bg-[var(--surface)] border border-[var(--card-border)] text-[var(--muted-text)]">
            {info.kanjiTarget}
          </span>
          <span className="px-3 py-1 rounded-full text-xs font-mono bg-[var(--surface)] border border-[var(--card-border)] text-[var(--muted-text)]">
            {info.vocabTarget}
          </span>
        </div>

        <h1 className="text-3xl md:text-5xl font-bold text-[var(--heading-color)] tracking-tight mb-4">
          JLPT {info.code} Japanese Study & Practice
        </h1>
        <p className="text-[16px] text-[var(--foreground)]/85 leading-relaxed max-w-3xl">
          {info.summary}
        </p>
      </div>

      {/* Action CTAs */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-12">
        <Link
          href="/practice/kanji"
          className="mb-card rounded-xl p-5 flex flex-col justify-between gap-2 hover:border-[var(--heading-color)] transition-colors"
        >
          <span className="text-lg font-bold text-[var(--heading-color)]">Kanji Practice →</span>
          <span className="text-sm text-[var(--muted-text)]">Readings, meanings & SRS</span>
        </Link>
        <Link
          href="/practice/vocabulary"
          className="mb-card rounded-xl p-5 flex flex-col justify-between gap-2 hover:border-[var(--heading-color)] transition-colors"
        >
          <span className="text-lg font-bold text-[var(--heading-color)]">Vocabulary Practice →</span>
          <span className="text-sm text-[var(--muted-text)]">Flashcards & multiple choice</span>
        </Link>
        <Link
          href="/practice/grammar"
          className="mb-card rounded-xl p-5 flex flex-col justify-between gap-2 hover:border-[var(--heading-color)] transition-colors"
        >
          <span className="text-lg font-bold text-[var(--heading-color)]">Grammar & Reading →</span>
          <span className="text-sm text-[var(--muted-text)]">Sentence structure & passages</span>
        </Link>
        <Link
          href="/mock-exam"
          className="mb-card rounded-xl p-5 flex flex-col justify-between gap-2 hover:border-[var(--heading-color)] transition-colors"
        >
          <span className="text-lg font-bold text-[var(--heading-color)]">JLPT Mock Exam →</span>
          <span className="text-sm text-[var(--muted-text)]">10,000+ dynamic 2-part tests</span>
        </Link>
      </div>

      {/* Core Focus */}
      <section className="mb-card rounded-2xl p-6 md:p-8 mb-12">
        <h2 className="text-xl font-bold text-[var(--heading-color)] mb-4">
          What You Need to Master for JLPT {info.code}
        </h2>
        <ul className="space-y-2.5 text-[15px] text-[var(--foreground)]/90 list-disc pl-5">
          {info.focus.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>

      {/* Public Sample Dictionary Words */}
      <section className="mb-12">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
          <h2 className="text-2xl font-bold text-[var(--heading-color)]">
            Sample JLPT {info.code} Dictionary Words
          </h2>
          <Link
            href={`/dictionary?level=${info.code}`}
            className="text-sm font-semibold text-[var(--heading-color)] hover:underline"
          >
            Browse all JLPT {info.code} in Dictionary →
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {sampleWords.map((item) => {
            const firstGloss = Array.isArray(item.senses?.[0]?.glosses)
              ? item.senses[0].glosses.slice(0, 3).join(', ')
              : '';
            return (
              <Link
                key={item.id}
                href={`/dictionary/${item.id}`}
                className="mb-card rounded-xl p-5 flex flex-col gap-1.5 hover:border-[var(--heading-color)] transition-colors"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-2xl font-bold text-[var(--foreground)]">{item.headword}</span>
                  <span className="text-xs font-mono text-[var(--muted-text)]">{info.code}</span>
                </div>
                <span className="text-sm text-[var(--foreground)]/75">{item.reading}</span>
                {firstGloss && (
                  <span className="text-sm text-[var(--muted-text)] line-clamp-2">{firstGloss}</span>
                )}
              </Link>
            );
          })}
        </div>
      </section>

      {/* Other Levels Navigation */}
      <nav aria-label="All JLPT Levels" className="flex flex-wrap items-center gap-2.5 pt-4 border-t border-[var(--card-border)]">
        <span className="text-sm text-[var(--muted-text)] mr-2">Explore other levels:</span>
        {Object.entries(JLPT_LEVELS).map(([slug, lvl]) => (
          <Link
            key={slug}
            href={`/jlpt/${slug}`}
            className={`px-3.5 py-1.5 rounded-full text-sm font-semibold border transition-colors ${
              slug === key
                ? 'bg-[var(--foreground)] text-[var(--background)] border-[var(--foreground)]'
                : 'bg-[var(--surface)] text-[var(--foreground)] border-[var(--card-border)] hover:border-[var(--heading-color)]'
            }`}
          >
            JLPT {lvl.code}
          </Link>
        ))}
      </nav>
    </PageContainer>
  );
}
