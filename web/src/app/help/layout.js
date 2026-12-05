export const metadata = {
  title: 'Help & FAQ — JLPT SRS, Furigana & Mock Exams',
  description:
    'Answers to frequently asked questions about Otakufy: JLPT N5–N1 levels, adaptive Spaced Repetition (SRS), 10,000+ dynamic mock exams, furigana masking, and daily XP.',
};

export default function HelpLayout({ children }) {
  const faqJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      {
        '@type': 'Question',
        name: 'How does the Spaced Repetition (SRS) work on Otakufy?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Otakufy uses a Mistakes Review Bucket for SRS. When you miss a question during practice, it enters your review queue until you answer it correctly multiple times.',
        },
      },
      {
        '@type': 'Question',
        name: 'What do the JLPT levels (N5 to N1) mean?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'The JLPT (Japanese-Language Proficiency Test) ranges from N5 (beginner) through N4, N3, N2, up to N1 (near-native fluency). Otakufy supports all five levels across Kanji, Vocabulary, Grammar, Reading, Listening, and Mock Exams.',
        },
      },
      {
        '@type': 'Question',
        name: 'How do the JLPT Mock Exams work?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Otakufy dynamically assembles 10,000+ unique 2-part JLPT N5–N1 mock exams (Written + Listening with native Japanese audio) so no two tests are the same.',
        },
      },
      {
        '@type': 'Question',
        name: 'How do I turn off Furigana reading hints?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'You can toggle Show Furigana anytime in the Settings page to practice reading raw Kanji.',
        },
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />
      {children}
    </>
  );
}
