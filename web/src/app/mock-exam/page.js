import MockExamClient from '@/features/mock-exam/components/MockExamClient';

export const metadata = {
  title: 'JLPT Mock Exam | Otakufy',
  description: 'Simulated 2-part JLPT N5-N1 mock exams with official timers and save slots.',
};

export default function MockExamPage() {
  return <MockExamClient />;
}
