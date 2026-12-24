import MockExamClient from '@/features/mock-exam/components/MockExamClient';
import { serializeJsonLd } from '@/lib/sanitize';

export const metadata = {
  title: 'Free JLPT Mock Exam Online (N5–N1) — 10,000+ Dynamic Tests',
  description:
    'Take 10,000+ dynamically generated JLPT N5–N1 mock exams with no login required. Official 2-part Written & Listening simulation with timers, pre-rendered Japanese audio, and instant review.',
  alternates: {
    canonical: '/mock-exam',
  },
  keywords: [
    'JLPT mock exam',
    'free JLPT practice test',
    'JLPT N5 mock test',
    'JLPT N4 mock test',
    'JLPT N3 mock test',
    'JLPT N2 mock test',
    'JLPT N1 mock test',
    'dynamic Japanese test',
    'Otakufy',
  ],
  openGraph: {
    title: 'Free JLPT Mock Exam Online (N5–N1) | 10,000+ Dynamic Tests',
    description:
      '10,000+ dynamically generated JLPT N5–N1 mock exams — no two tests are ever the same. Written + Listening simulation with official timing.',
    url: '/mock-exam',
    type: 'website',
  },
};

export default function MockExamPage() {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://otakufy.vercel.app';
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'LearningResource',
    name: 'Otakufy JLPT Mock Exam Simulator (N5–N1)',
    description:
      '10,000+ dynamically generated 2-part JLPT N5–N1 mock exams with official timers and Japanese listening audio.',
    educationalLevel: 'JLPT N5, N4, N3, N2, N1',
    learningResourceType: 'Practice Test',
    isAccessibleForFree: true,
    url: `${siteUrl}/mock-exam`,
    provider: {
      '@type': 'Organization',
      name: 'Otakufy',
      url: siteUrl,
    },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />
      <MockExamClient />
    </>
  );
}
