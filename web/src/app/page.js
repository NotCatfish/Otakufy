import DashboardClient from '../components/DashboardClient';

export const metadata = {
  title: {
    absolute: "Otakufy | Free JLPT N5–N1 Japanese Practice, Mock Exams & 50k Dictionary",
  },
  description:
    "100% free Japanese learning platform with no login required: 15,000+ JLPT N5–N1 Kanji, Vocabulary, Grammar, Reading & Listening questions, 10,000+ dynamic mock exams with audio, SRS flashcards, and a 50,000+ word dictionary.",
  alternates: {
    canonical: "/",
  },
};

export default function Home() {
  return <DashboardClient />;
}
