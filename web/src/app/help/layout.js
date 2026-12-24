import { serializeJsonLd } from '@/lib/sanitize';

export const metadata = {
  title: 'Help & FAQ — JLPT SRS, Furigana & Mock Exams',
  description:
    'Answers to frequently asked questions about Otakufy: JLPT N5–N1 levels, adaptive Spaced Repetition (SRS), 10,000+ dynamic mock exams, furigana masking, and daily XP.',
  alternates: {
    canonical: '/help',
  },
};

export default function HelpLayout({ children }) {
  const faqJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      {
        '@type': 'Question',
        name: 'How does Spaced Repetition (SRS) work?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Otakufy uses a Mistakes Review Bucket for immediate weak-spot recovery. Missed practice questions enter your SRS queue and clear after you answer them correctly multiple times.',
        },
      },
      {
        '@type': 'Question',
        name: 'How do large practice sessions and Save Slots work?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Open/Free Mode lets you study any category and level with zero deck switch cooldowns. Sessions larger than 100 cards automatically roll in fresh cards as you progress, and you can store up to 2 mid-quiz save slots locally in your browser per mode.',
        },
      },
      {
        '@type': 'Question',
        name: 'How are typed answers graded?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'The grading engine strips punctuation such as parentheses, commas, and hyphens and ignores English filler words like to, a, and the.',
        },
      },
      {
        '@type': 'Question',
        name: 'What do the JLPT levels (N5 to N1) mean?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'The JLPT ranges from N5 (beginner, ~100 kanji) through N4 (~300 kanji), N3 (~650 kanji), N2 (~1,000 kanji), up to N1 (advanced, 2,000+ kanji). Otakufy supports all five levels plus Hiragana & Katakana across practice modes, study guides, and mock exams.',
        },
      },
      {
        '@type': 'Question',
        name: 'How do the JLPT Mock Exams work?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Otakufy dynamically assembles 10,000+ unique 2-part JLPT N5–N1 mock exams (Written + Listening with native Japanese audio) in both Practice and Strict timed modes, free with no login required.',
        },
      },
      {
        '@type': 'Question',
        name: 'What is the difference between Guest Mode and signing in?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Guest Mode gives full Open/Free access to all 15,082 JLPT + 245 Kana questions, dynamic Mock Exams, and browser-local XP/SRS/Save Slots, while signing in adds cross-device cloud sync, Leaderboard ranking, Friends, Daily Quests, and JLPT Badge Exams.',
        },
      },
      {
        '@type': 'Question',
        name: 'How is XP calculated?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'XP scales by JLPT level: Kana/N5 = 1 XP, N4 = 2 XP, N3 = 3 XP, N2 = 4 XP, and N1 = 5 XP per correct answer, with half XP for partially correct flashcards plus Daily Quest bonuses.',
        },
      },
      {
        '@type': 'Question',
        name: 'How do I turn off Furigana reading hints?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Open Settings from the navigation bar and toggle off Show Furigana anytime to practice reading raw Kanji.',
        },
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(faqJsonLd) }}
      />
      {children}
    </>
  );
}
