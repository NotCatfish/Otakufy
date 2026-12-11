import { Suspense } from 'react';
import QuizEngine from '@/features/practice/frontend/QuizEngine';
import Link from 'next/link';

export const revalidate = 86400;

const CATEGORY_SEO = {
  kana: {
    title: 'Hiragana & Katakana Practice & Flashcards | Otakufy',
    description:
      'Master all Japanese Hiragana and Katakana characters—including basic gojuon, dakuten, yoon combinations, and extended katakana—with instant local checking and SRS.',
    heading: 'Japanese Kana Practice Guide (Hiragana & Katakana)',
    intro:
      'Build instant recognition and typing fluency across all Hiragana and Katakana combinations, including dakuten, yoon digraphs, and extended loanword katakana.',
    samples: [
      { prompt: 'あ 〜 ん (Hiragana)', detail: 'Basic 46 Gojuon, 25 Dakuten/Handakuten, and 36 Yoon combinations.' },
      { prompt: 'ア 〜 ン (Katakana)', detail: 'All standard Katakana plus extended loanword combinations (ファ, ティ, ヴァ).' },
    ],
  },
  kanji: {
    title: 'JLPT Kanji Practice & SRS Flashcards (N5–N1)',
    description:
      'Master Japanese kanji readings (onyomi & kunyomi), meanings, stroke context, and JLPT N5–N1 recognition with adaptive spaced repetition on Otakufy.',
    heading: 'Japanese Kanji Practice Guide (JLPT N5–N1)',
    intro:
      'Build lasting kanji recall across JLPT N5 through N1 using adaptive spaced repetition (SRS). Try the 30-question guest demo above or sign in to unlock all levels and track your retention curve.',
    samples: [
      { prompt: '経済 (けいざい)', detail: 'N3 Kanji Compound · Economy, economics (経 + 済)' },
      { prompt: '経験 (けいけん)', detail: 'N4 Kanji Compound · Experience (経 + 験)' },
      { prompt: '環境 (かんきょう)', detail: 'N3 Kanji Compound · Environment, circumstance (環 + 境)' },
      { prompt: '影響 (えいきょう)', detail: 'N2 Kanji Compound · Influence, effect (影 + 響)' },
    ],
  },
  vocabulary: {
    title: 'JLPT Vocabulary Practice & SRS Quizzes (N5–N1)',
    description:
      'Practice high-frequency Japanese vocabulary, readings, and contextual usage for JLPT N5–N1 with interactive flashcards and spaced repetition.',
    heading: 'Japanese Vocabulary Practice Guide (JLPT N5–N1)',
    intro:
      'Reinforce core and intermediate Japanese words with example context, kana readings, and SRS scheduling. Explore the public 50,000+ dictionary or run a 30-question demo session above.',
    samples: [
      { prompt: '習慣 (しゅうかん)', detail: 'N4 Noun · Habit, custom' },
      { prompt: '解決 (かいけつ)', detail: 'N3 Noun / Suru Verb · Settlement, solution' },
      { prompt: '維持 (いじ)', detail: 'N2 Noun / Suru Verb · Maintenance, preservation' },
      { prompt: '把握 (はあく)', detail: 'N1 Noun / Suru Verb · Grasp, comprehension' },
    ],
  },
  grammar: {
    title: 'JLPT Grammar Practice & Sentence Quizzes (N5–N1)',
    description:
      'Drill Japanese grammar patterns, particles, verb conjugations, and JLPT N5–N1 sentence structures with interactive feedback.',
    heading: 'Japanese Grammar Practice Guide (JLPT N5–N1)',
    intro:
      'Practice distinguishing similar JLPT grammar points in real sentence contexts. Start with the 30-question guest demo above or sign in to save your mastery progress across N5–N1.',
    samples: [
      { prompt: '〜てみる', detail: 'N4 Grammar · To try doing something (見てみる — try looking)' },
      { prompt: '〜ようにする', detail: 'N4/N3 Grammar · To make an effort to / try to ensure' },
      { prompt: '〜わけではない', detail: 'N3 Grammar · It does not mean that / not necessarily' },
      { prompt: '〜にもかかわらず', detail: 'N2 Grammar · Despite, in spite of' },
    ],
  },
  reading: {
    title: 'JLPT Reading Comprehension Practice (N5–N1)',
    description:
      'Train Japanese reading speed and comprehension with JLPT N5–N1 passages, furigana support, and timed question drills.',
    heading: 'Japanese Reading Comprehension Guide (JLPT N5–N1)',
    intro:
      'Develop fast scanning and inference skills for JLPT short, medium, and long reading passages. Practice interactively above or test yourself under timed conditions in Mock Exam mode.',
    samples: [
      { prompt: 'Short Passages (短文)', detail: 'N5–N1 · Identifying main point, cause/effect, and implied tone in 100–250 character texts.' },
      { prompt: 'Information Retrieval (情報検索)', detail: 'N4–N1 · Scanning schedules, notices, and emails for exact conditions.' },
      { prompt: 'Comparison & Opinion (主張理解)', detail: 'N3–N1 · Contrasting two viewpoints and distinguishing author intent.' },
    ],
  },
  listening: {
    title: 'JLPT Listening Practice with Audio (N5–N1)',
    description:
      'Improve Japanese listening comprehension with native-paced audio drills and JLPT N5–N1 style prompts on Otakufy.',
    heading: 'Japanese Listening Practice Guide (JLPT N5–N1)',
    intro:
      'Sharpen your ear for natural Japanese pitch, contractions, and conversational cues across all five JLPT tiers.',
    samples: [
      { prompt: 'Task-Based Comprehension (課題理解)', detail: 'Listening for the specific next action a speaker must take.' },
      { prompt: 'Key Point Understanding (ポイント理解)', detail: 'Tracking reasons and shifting decisions mid-conversation.' },
      { prompt: 'Quick Response (即時応答)', detail: 'Instant natural replies to everyday and workplace prompts.' },
    ],
  },
};

export async function generateMetadata({ params }) {
  const { category } = await params;
  const key = String(category || '').toLowerCase();
  const seo = CATEGORY_SEO[key];
  const capitalized = category ? (category.charAt(0).toUpperCase() + category.slice(1)) : 'Practice';

  return {
    title: seo ? seo.title : `${capitalized} Practice | Otakufy`,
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

  return (
    <div className="w-full">
      <Suspense fallback={null}>
        <QuizEngine category={category} />
      </Suspense>
    </div>
  );
}
