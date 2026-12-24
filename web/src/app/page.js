import DashboardClient from '../components/DashboardClient';

export const metadata = {
  title: {
    absolute: "Otakufy | Free JLPT N5–N1 Japanese Practice, Mock Exams & 50k Dictionary",
  },
  description:
    "Free JLPT N5–N1 Japanese practice with no login: 15,000+ Kanji, Vocab, Grammar, Reading & Listening drills, 10,000+ audio mock exams & 50k dictionary.",
  alternates: {
    canonical: "/",
  },
};

export default function Home() {
  return <DashboardClient />;
}
