import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useLanguage } from '@/context/LanguageContext';

export default function AccessGateModal({
  isOpen,
  variant = 'guest_limit',
  requestedAmount = 40,
  demoLimit = 30,
  remainingSeconds = 0,
  onUseDemo,
  onConfirm,
  onCancel,
}) {
  const router = useRouter();
  const { t } = useLanguage();

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && onCancel) {
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  const handleSignIn = () => {
    if (onCancel) onCancel();
    router.push('/login');
  };

  const minsLeft = Math.max(1, Math.ceil((remainingSeconds || 0) / 60));

  const copyByVariant = {
    guest_limit: {
      badge: t('Guest Demo Limit'),
      title: t(`Demo capped at ${demoLimit} cards`),
      body: t(
        `You requested ${requestedAmount} cards. Unauthenticated guests can practice up to ${demoLimit} fixed demo cards per module and level. Sign in for free to unlock the full question bank and rolling 100-card cloud sync.`
      ),
    },
    demo_complete: {
      badge: t('Demo Complete'),
      title: t('Unlock the Full Question Bank'),
      body: t(
        `You finished the ${demoLimit}-card guest demo for this module. Sign in to continue with new unseen questions and cross-device progress tracking.`
      ),
    },
    rolling_wave: {
      badge: t('Rolling Wave Mode'),
      title: t('100-Card Active Window'),
      body: t(
        'Your active cloud batch holds up to 100 cards at a time. As you master cards, new unseen questions roll in automatically.'
      ),
    },
    switch_cooldown: {
      badge: t('Switch Pass Cooldown'),
      title: t(`Free switch available in ~${minsLeft} min`),
      body: t(
        'You get 1 free deck switch pass every 30 minutes. Complete your current active batch to roll in new cards immediately, or wait for the cooldown.'
      ),
    },
  };

  const copy = copyByVariant[variant] || copyByVariant.guest_limit;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center"
      data-modal="true"
      role="dialog"
      aria-modal="true"
    >
      <div
        className="absolute inset-0 bg-[var(--background)]/70 backdrop-blur-sm"
        onClick={onCancel}
      />
      <div className="relative bg-[var(--card-bg)] border border-[var(--strong-border)] rounded-2xl p-8 max-w-md w-full mx-4 shadow-2xl animate-fade-in-up">
        <div className="flex flex-col items-center text-center mb-6">
          <span className="text-[11px] uppercase tracking-[0.2em] text-sakura-dark border border-sakura-dark/30 bg-sakura-dark/10 px-3 py-1 rounded-full mb-3">
            {copy.badge}
          </span>
          <h3 className="text-xl font-light text-[var(--foreground)] tracking-wide mb-2">
            {copy.title}
          </h3>
          <p className="text-sm font-light text-[var(--muted-text)] leading-relaxed">
            {copy.body}
          </p>
        </div>

        <div className="flex flex-col gap-3">
          {(variant === 'guest_limit' || variant === 'demo_complete') && (
            <button
              type="button"
              onClick={handleSignIn}
              className="w-full py-3 border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] rounded-lg transition-all duration-300 font-medium tracking-wide"
            >
              {t('Sign In to Unlock Full Bank')}
            </button>
          )}

          {variant === 'guest_limit' && onUseDemo && (
            <button
              type="button"
              onClick={onUseDemo}
              className="w-full py-3 bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-hover)] border border-[var(--strong-border)] rounded-lg transition-all duration-300 font-medium tracking-wide"
            >
              {t(`Start ${demoLimit}-Card Demo`)}
            </button>
          )}

          {variant === 'rolling_wave' && onConfirm && (
            <button
              type="button"
              onClick={onConfirm}
              className="w-full py-3 border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] rounded-lg transition-all duration-300 font-medium tracking-wide"
            >
              {t('Continue with Rolling Batch')}
            </button>
          )}

          <button
            type="button"
            onClick={onCancel}
            className="w-full py-3 bg-transparent text-[var(--muted-text)] hover:text-[var(--foreground)] border border-[var(--strong-border)] rounded-lg transition-all duration-300 font-light tracking-wide"
          >
            {variant === 'switch_cooldown' ? t('Got it') : t('Cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}
