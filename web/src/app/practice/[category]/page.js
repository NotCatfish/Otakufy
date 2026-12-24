import { Suspense } from 'react';
import QuizEngine from '@/features/practice/frontend/QuizEngine';
import Link from 'next/link';

export const revalidate = 86400;

const CATEGORY_SEO = {
  kana: {
    title: 'Free Hiragana & Katakana Practice Flashcards',
    description:
      'Master all 107 Hiragana and 138 Katakana characters—including basic gojuon, dakuten, yoon combinations, and extended katakana—with instant Kotoba-style quizzes and SRS, no login required.',
    heading: 'Japanese Kana Practice Guide (Hiragana & Katakana)',
    intro:
      'Build instant recognition and typing fluency across all 245 Hiragana and Katakana combinations, including dakuten, yoon digraphs, and extended loanword katakana. Practice completely free with no login required.',
    samples: [
      { prompt: 'あ 〜 ん (Hiragana)', detail: '107 cards · Basic 46 Gojuon, 25 Dakuten/Handakuten, and 36 Yoon combinations.' },
      { prompt: 'ア 〜 ン (Katakana)', detail: '138 cards · All standard Katakana plus extended loanword combinations (ファ, ティ, ヴァ).' },
    ],
  },
  kanji: {
    title: 'Free JLPT Kanji Practice & SRS Flashcards (N5–N1)',
    description:
      'Master 5,910+ Japanese kanji readings (onyomi & kunyomi), meanings, and JLPT N5–N1 compounds with Kotoba-style rapid flashcards and adaptive spaced repetition — 100% free, no login required.',
    heading: 'Japanese Kanji Practice Guide (JLPT N5–N1)',
    intro:
      'Build lasting kanji recall across 5,910 JLPT N5 through N1 cards using rapid-fire reading & meaning quizzes and adaptive spaced repetition (SRS). Free to use with no account required.',
    samples: [
      { prompt: '経済 (けいざい)', detail: 'N3 Kanji Compound · Economy, economics (経 + 済)' },
      { prompt: '経験 (けいけん)', detail: 'N4 Kanji Compound · Experience (経 + 験)' },
      { prompt: '環境 (かんきょう)', detail: 'N3 Kanji Compound · Environment, circumstance (環 + 境)' },
      { prompt: '影響 (えいきょう)', detail: 'N2 Kanji Compound · Influence, effect (影 + 響)' },
    ],
  },
  vocabulary: {
    title: 'Free JLPT Vocabulary Practice & SRS Quizzes (N5–N1)',
    description:
      'Practice 4,998+ high-frequency Japanese vocabulary questions across reading, writing, paraphrase, and usage for JLPT N5–N1 — free with no login required.',
    heading: 'Japanese Vocabulary Practice Guide (JLPT N5–N1)',
    intro:
      'Reinforce 4,998 core and advanced JLPT vocabulary items across Kanji Reading, Kanji Writing, Paraphrase, and Contextual Usage. Explore the public 50,000+ dictionary or drill any level above.',
    samples: [
      { prompt: '習慣 (しゅうかん)', detail: 'N4 Noun · Habit, custom' },
      { prompt: '解決 (かいけつ)', detail: 'N3 Noun / Suru Verb · Settlement, solution' },
      { prompt: '維持 (いじ)', detail: 'N2 Noun / Suru Verb · Maintenance, preservation' },
      { prompt: '把握 (はあく)', detail: 'N1 Noun / Suru Verb · Grasp, comprehension' },
    ],
  },
  grammar: {
    title: 'Free JLPT Grammar Practice & Sentence Quizzes (N5–N1)',
    description:
      'Drill 1,995+ Japanese grammar patterns, particles, sentence scrambles, and JLPT N5–N1 fill-in-the-blank quizzes with instant feedback — free with no login.',
    heading: 'Japanese Grammar Practice Guide (JLPT N5–N1)',
    intro:
      'Practice distinguishing similar JLPT grammar points across 1,995 fill-in-the-blank and star-scramble sentence questions for N5 through N1.',
    samples: [
      { prompt: '〜てみる', detail: 'N4 Grammar · To try doing something (見てみる — try looking)' },
      { prompt: '〜ようにする', detail: 'N4/N3 Grammar · To make an effort to / try to ensure' },
      { prompt: '〜わけではない', detail: 'N3 Grammar · It does not mean that / not necessarily' },
      { prompt: '〜にもかかわらず', detail: 'N2 Grammar · Despite, in spite of' },
    ],
  },
  comprehension: {
    title: 'Free JLPT Reading Comprehension Practice (N5–N1)',
    description:
      'Train Japanese reading speed and comprehension with 1,179+ JLPT N5–N1 passages, toggleable furigana, and multi-question drills — free with no login.',
    heading: 'Japanese Reading Comprehension Guide (JLPT N5–N1)',
    intro:
      'Develop fast scanning and inference skills across 1,179 JLPT short, medium, and long reading passages from N5 to N1, or test yourself under timed conditions in Mock Exam mode.',
    samples: [
      { prompt: 'Short Passages (短文)', detail: 'N5–N1 · Identifying main point, cause/effect, and implied tone in 100–250 character texts.' },
      { prompt: 'Information Retrieval (情報検索)', detail: 'N4–N1 · Scanning schedules, notices, and emails for exact conditions.' },
      { prompt: 'Comparison & Opinion (主張理解)', detail: 'N3–N1 · Contrasting two viewpoints and distinguishing author intent.' },
    ],
  },
  listening: {
    title: 'Free JLPT Listening Practice with Audio (N5–N1)',
    description:
      'Improve Japanese listening comprehension with 1,000+ pre-rendered native Japanese audio questions across JLPT N5–N1 — free with no login required.',
    heading: 'Japanese Listening Practice Guide (JLPT N5–N1)',
    intro:
      'Sharpen your ear across 1,000 JLPT N5–N1 listening drills (200 per level) covering Task Comprehension, Key Point, Outline, Utterance, Quick Response, and Integrated Listening.',
    samples: [
      { prompt: 'Task-Based Comprehension (課題理解)', detail: 'Listening for the specific next action a speaker must take.' },
      { prompt: 'Key Point Understanding (ポイント理解)', detail: 'Tracking reasons and shifting decisions mid-conversation.' },
      { prompt: 'Quick Response (即時応答)', detail: 'Instant natural replies to everyday and workplace prompts.' },
    ],
  },
  random: {
    title: 'Free Random JLPT Mixed Practice (15,000+ Questions)',
    description:
      'Drill a randomized mix of 15,082+ JLPT N5–N1 Kanji, Vocabulary, Grammar, Reading, and Listening questions in one continuous session — free with no login.',
    heading: 'Mixed JLPT Random Practice (All Categories)',
    intro:
      'Combine all 15,082 JLPT N5–N1 items — Kanji, Vocabulary, Grammar, Reading Comprehension, and Listening — into a single mixed drill or SRS review queue.',
    samples: [
      { prompt: 'N5–N1 Mixed Mode', detail: 'Switch between typing Kanji readings, multiple-choice grammar, passages, and audio.' },
      { prompt: 'Global Pool (15,082 items)', detail: 'Covers 5,910 Kanji, 4,998 Vocabulary, 1,995 Grammar, 1,179 Reading, and 1,000 Listening items.' },
    ],
  },
};
CATEGORY_SEO.reading = CATEGORY_SEO.comprehension;

export async function generateMetadata({ params }) {
  const { category } = await params;
  const key = String(category || '').toLowerCase();
  const seo = CATEGORY_SEO[key];
  const capitalized = category ? (category.charAt(0).toUpperCase() + category.slice(1)) : 'Practice';

  return {
    title: seo ? seo.title : `${capitalized} Practice`,
    description: seo
      ? seo.description
      : `Interactive SRS flashcards and quiz practice for Japanese ${category} on Otakufy.`,
    alternates: {
      canonical: `/practice/${key || 'kanji'}`,
    },
  };
}

export default async function PracticePage({ params }) {
  const { category } = await params;
  const key = String(category || '').toLowerCase();
  const seo = CATEGORY_SEO[key];

  return (
    <div className="w-full">
      <Suspense fallback={null}>
        <QuizEngine category={category} />
      </Suspense>

      {seo && (
        <section
          aria-label={seo.heading}
          className="max-w-5xl mx-auto px-4 sm:px-6 pt-6 pb-16 relative z-10 border-t border-[var(--divider)]/60 mt-8"
        >
          <div className="mb-card mb-card-static rounded-2xl p-5 sm:p-8 space-y-5">
            <div>
              <h2 className="text-xl sm:text-2xl font-bold text-[var(--heading-color)] mb-2">
                {seo.heading}
              </h2>
              <p className="text-sm sm:text-[15px] text-[var(--muted-text)] leading-relaxed">
                {seo.intro}
              </p>
            </div>

            {Array.isArray(seo.samples) && seo.samples.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {seo.samples.map((sample) => (
                  <div
                    key={sample.prompt}
                    className="rounded-xl p-3.5 bg-[var(--surface)] border border-[var(--card-border)]"
                  >
                    <div className="text-sm font-semibold text-[var(--foreground)]">
                      {sample.prompt}
                    </div>
                    <div className="text-xs text-[var(--muted-text)] mt-1 leading-relaxed">
                      {sample.detail}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-2.5 pt-2 text-xs font-semibold">
              {['n5', 'n4', 'n3', 'n2', 'n1'].map((lvl) => (
                <Link
                  key={lvl}
                  href={`/jlpt/${lvl}`}
                  className="px-3 py-1.5 rounded-lg border border-[var(--strong-border)] bg-[var(--surface)] text-[var(--foreground)] hover:border-[var(--heading-color)] transition-colors"
                >
                  JLPT {lvl.toUpperCase()} Guide
                </Link>
              ))}
              <Link
                href="/mock-exam"
                className="px-3 py-1.5 rounded-lg border border-[var(--strong-border)] bg-[var(--surface)] text-[var(--heading-color)] hover:border-[var(--heading-color)] transition-colors"
              >
                Free JLPT Mock Exam →
              </Link>
              <Link
                href="/dictionary"
                className="px-3 py-1.5 rounded-lg border border-[var(--strong-border)] bg-[var(--surface)] text-[var(--foreground)] hover:border-[var(--heading-color)] transition-colors"
              >
                50k+ Dictionary
              </Link>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
