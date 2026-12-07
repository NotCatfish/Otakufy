import { createClient } from '@/features/auth/backend/supabaseServer';
import DashboardClient from '../components/DashboardClient';

export const metadata = {
  title: {
    absolute: "Otakufy | Master Japanese (JLPT N5–N1) with SRS & 50k Dictionary",
  },
  description:
    "Free gamified Japanese learning platform with JLPT N5–N1 Kanji, Vocabulary, Grammar, Reading & Listening practice, Mock Exams, SRS flashcards, and a 50,000+ word dictionary.",
};

export default function Home() {
  return <DashboardClient />;
}
