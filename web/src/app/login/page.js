import LoginForm from '@/features/auth/frontend/LoginForm';
import PageContainer from '../../components/PageContainer';
import { PageAnimationGate } from '../../context/PageAnimationContext';
import SmoothFade from '../../components/SmoothFade';

export const metadata = {
  title: "Sign In",
  description: "Log in to Otakufy to sync your flashcards, track your streak, and compete on the leaderboard.",
};

export default function LoginPage() {
  return (
    <PageAnimationGate pageKey="login">
      <PageContainer maxWidth="max-w-md" className="flex flex-col items-center justify-center min-h-[70vh]">
        <SmoothFade delay={0.05} className="w-full">
          <LoginForm />
        </SmoothFade>
      </PageContainer>
    </PageAnimationGate>
  );
}
