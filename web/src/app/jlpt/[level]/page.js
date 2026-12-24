import Link from 'next/link';
import { notFound } from 'next/navigation';
import PageContainer from '@/components/PageContainer';
import { BookA, BookOpenText, Headphones, Shuffle } from 'lucide-react';
import { serializeJsonLd } from '@/lib/sanitize';
import { getFeaturedDictionaryLinksByLevel } from '@/lib/dictionaryServer';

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
    canDo:
      'A person at JLPT N5 can read hiragana, katakana, and basic everyday kanji signs, understand slow classroom or survival conversations, and write simple sentences about daily routines, time, and family.',
    howToStudy:
      'Start by locking in hiragana and katakana, then memorize each solo kanji’s core meaning and common daily-use standalone words. Focus on polite 〜ます verb forms and core particles before worrying about complex compounds.',
    csvWords: '水, ご飯, 米, 食べる, 飲む, 行く, 来る, 見る, 聞く, 書く, 読む, 学校, 先生, 時間',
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
    canDo:
      'A person at JLPT N4 can hold everyday conversations about travel, hobbies, and plans, read short emails or simple diary entries, and follow clear speech at a slightly slower-than-natural pace.',
    howToStudy:
      'Memorize multiple readings (onyomi and kunyomi) of each single kanji along with each of its meanings. Pair kanji study with plain-form conjugations, て-form patterns, and transitive/intransitive verb pairs.',
    csvWords: '経験, 習慣, 約束, 準備, 説明, 相談, 連絡, 続ける, 決める, 調べる, 届ける, 特別, 便利, 丁寧',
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
    canDo:
      'A person at JLPT N3 can read everyday newspaper headlines, manga, and short articles with context, understand natural-speed conversations on familiar topics, and express reasons, hearsay, and passive/causative ideas.',
    howToStudy:
      'Practice guessing the meaning of unfamiliar compound words on first sight by combining the individual kanji meanings and radicals you already know. Read short native paragraphs daily without relying on full furigana.',
    csvWords: '経済, 環境, 解決, 意識, 比較, 影響, 状況, 表現, 確認, 参加, 期待, 批判, 増加, 責任',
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
    canDo:
      'A person at JLPT N2 can read full newspaper articles, opinion columns, and workplace emails, follow natural-speed TV broadcasts or meetings, and communicate appropriately using business keigo.',
    howToStudy:
      'Shift from isolated word memorization to reading multi-paragraph articles under timed conditions. Drill formal written connectors, compound kanji nuances, and honorific/humble keigo patterns used in professional Japanese.',
    csvWords: '維持, 把握, 検討, 傾向, 普及, 充実, 克服, 徹底, 妥協, 促進, 蓄積, 柔軟, 顕著, 迅速',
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
    canDo:
      'A person at JLPT N1 can read abstract philosophical essays, literary works, and complex critiques, detect subtle tone and irony in native-speed lectures, and distinguish near-synonym idioms accurately.',
    howToStudy:
      'Focus on low-frequency kanji compounds, yojijukugo, subtle near-synonym distinctions, and classical-rooted grammar expressions. Train high-speed inference reading on dense editorials and unscripted native audio.',
    csvWords: '網羅, 示唆, 遂行, 瓦解, 翻弄, 凌駕, 齟齬, 刹那, 黎明, 曖昧, 顕在, 屈指, 頓挫, 懐疑',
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
    alternates: {
      canonical: `/jlpt/${level.toLowerCase()}`,
    },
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

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://otakufy.vercel.app';
  const featuredWords = await getFeaturedDictionaryLinksByLevel(info.code, 12);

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
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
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

        <h1 className="text-2xl sm:text-3xl md:text-5xl font-bold text-[var(--heading-color)] tracking-tight mb-3 sm:mb-4">
          JLPT {info.code} Japanese Study & Practice
        </h1>
        <p className="text-sm sm:text-[16px] text-[var(--foreground)]/85 leading-relaxed max-w-3xl">
          {info.summary}
        </p>
      </div>

      {/* Level Benchmark, Study Method & Self-Check */}
      <section className="mb-card mb-card-static rounded-2xl p-4 sm:p-6 md:p-8 mb-8 sm:mb-12 flex flex-col gap-5 sm:gap-6">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-[var(--heading-color)] mb-2">
            JLPT {info.code} Target & What You Can Do
          </h2>
          <p className="text-sm font-semibold text-[var(--foreground)] mb-2">
            Recommended Target: {info.kanjiTarget} &amp; {info.vocabTarget}
          </p>
          <p className="text-[15px] text-[var(--foreground)]/90 leading-relaxed">
            {info.canDo}
          </p>
        </div>

        <div className="pt-5 border-t border-[var(--card-border)]">
          <h2 className="text-xl font-bold text-[var(--heading-color)] mb-2">
            How to Study Specifically for JLPT {info.code}
          </h2>
          <p className="text-[15px] text-[var(--foreground)]/90 leading-relaxed mb-4">
            {info.howToStudy}
          </p>
          <ul className="space-y-2 text-[14.5px] text-[var(--muted-text)] list-disc pl-5">
            {info.focus.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>

        <div className="pt-5 border-t border-[var(--card-border)]">
          <h2 className="text-xl font-bold text-[var(--heading-color)] mb-2">
            Quick {info.code} Reading Check
          </h2>
          <p className="font-mono text-sm md:text-base text-[var(--foreground)] bg-[var(--surface)] border border-[var(--card-border)] rounded-xl px-4 py-3 mb-3 leading-relaxed">
            {info.csvWords}
          </p>
          <p className="text-sm text-[var(--muted-text)] mb-4">
            If you can read the majority of these words without furigana, you might already be at JLPT {info.code} level.
          </p>
          <Link
            href={`/mock-exam?level=${info.code}`}
            className="inline-flex items-center justify-center px-5 py-2.5 rounded-lg border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] text-xs sm:text-sm font-semibold transition-all"
          >
            Try taking a test to see if you are {info.code} level →
          </Link>
        </div>
      </section>

      {/* Start Learning (Dashboard Study Modules) */}
      <section className="mb-12">
        <h2 className="text-2xl font-bold text-[var(--heading-color)] mb-6">
          Start Learning
        </h2>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4 md:gap-6">
          {[
            { text: 'Kanji', path: 'kanji', glyph: '漢', targetState: 'setup' },
            { text: 'Vocabulary', path: 'vocabulary', Icon: BookA, targetState: 'select_vocab_type' },
            { text: 'Grammar', path: 'grammar', glyph: '文', targetState: 'select_vocab_type' },
            { text: 'Reading', path: 'comprehension', Icon: BookOpenText, targetState: 'setup' },
            { text: 'Listening', path: 'listening', Icon: Headphones, targetState: 'setup' },
            { text: 'Random', path: 'random', Icon: Shuffle, targetState: 'setup' },
          ].map((item) => {
            const ModuleIcon = item.Icon;
            return (
              <Link
                key={item.path}
                href={`/practice/${item.path}?state=${item.targetState}&level=${info.code}&returnTo=/jlpt/${key}`}
                className="mb-module rounded-2xl py-8 md:py-12 flex flex-col items-center justify-center gap-2.5 md:gap-3 cursor-pointer group transition-all px-3 text-center"
              >
                <div className="w-12 h-12 rounded-2xl bg-[var(--surface-hover)] border border-[var(--strong-border)] text-[var(--theme-text)] flex items-center justify-center group-hover:scale-105 transition-transform">
                  {ModuleIcon ? (
                    <ModuleIcon className="w-6 h-6" strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <span className="font-serif text-xl font-bold leading-none select-none" aria-hidden="true">
                      {item.glyph}
                    </span>
                  )}
                </div>
                <span className="text-[19px] font-bold text-[var(--heading-color)] group-hover:text-[var(--muted-text)] transition-colors">
                  {item.text}
                </span>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Featured Dictionary Entries (internal links into /dictionary/[id]) */}
      {featuredWords.length > 0 && (
        <section className="mb-12">
          <div className="flex items-center justify-between gap-3 mb-4">
            <h2 className="text-xl sm:text-2xl font-bold text-[var(--heading-color)]">
              Featured JLPT {info.code} Dictionary Words
            </h2>
            <Link
              href={`/dictionary?level=${info.code}`}
              className="text-xs sm:text-sm font-semibold text-[var(--heading-color)] hover:underline shrink-0"
            >
              Browse all {info.code} →
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {featuredWords.map((w) => (
              <Link
                key={w.id}
                href={`/dictionary/${w.id}`}
                className="rounded-xl p-3.5 bg-[var(--surface)] border border-[var(--card-border)] hover:border-[var(--heading-color)] transition-colors flex flex-col gap-0.5"
              >
                <span className="text-lg font-bold text-[var(--foreground)] leading-snug">
                  {w.headword}
                </span>
                {w.reading && (
                  <span className="text-xs text-[var(--muted-text)]">{w.reading}</span>
                )}
              </Link>
            ))}
          </div>
        </section>
      )}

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
