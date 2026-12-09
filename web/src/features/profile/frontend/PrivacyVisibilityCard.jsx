"use client";

const PRIVACY_OPTIONS = [
  {
    value: 'public',
    label: 'Public (Recommended)',
    desc: 'Fully visible on the global leaderboard and public profile searches.',
  },
  {
    value: 'friends_only',
    label: 'Friends Only',
    desc: 'Hidden from leaderboards. Only added friends can see your stats.',
  },
  {
    value: 'private',
    label: 'Private',
    desc: 'Your stats and progression are completely hidden from everyone.',
  },
];

export default function PrivacyVisibilityCard({ privacySetting, onChangePrivacy, t }) {
  return (
    <div className="bg-[var(--card-bg)] dark:bg-[#262626] border border-[var(--strong-border)] rounded-2xl p-6 sm:p-8 shadow-xl space-y-6">
      <div>
        <h2 className="text-[22px] font-bold text-[var(--heading-color)] dark:text-white mb-1">{t('Privacy & Visibility')}</h2>
        <p className="text-[16px] text-[var(--foreground)]/75 dark:text-white/60">
          {t('Control who can view your XP, streak, and progression milestones.')}
        </p>
      </div>

      <div className="bg-[var(--card-bg)] dark:bg-[#1a1a1d] p-1.5 rounded-2xl border border-[var(--strong-border)] grid grid-cols-1 sm:grid-cols-3 gap-1.5">
        {PRIVACY_OPTIONS.map((opt) => {
          const isSelected = privacySetting === opt.value;
          return (
            <label
              key={opt.value}
              className={`group p-4 rounded-xl border flex flex-col justify-between cursor-pointer transition-all duration-200 ${
                isSelected
                  ? 'bg-[var(--foreground)] text-[var(--background)] border-[var(--foreground)] dark:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:text-white dark:border-[var(--heading-color)]'
                  : 'bg-transparent border-transparent text-[var(--foreground)] dark:text-white/80 hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)]'
              }`}
            >
              <input
                type="radio"
                name="privacy"
                value={opt.value}
                checked={isSelected}
                onChange={(e) => onChangePrivacy(e.target.value)}
                className="hidden"
              />
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className={`text-[16px] font-semibold transition-colors ${
                    isSelected
                      ? 'text-[var(--background)] dark:text-white'
                      : 'text-[var(--foreground)] dark:text-white/90 group-hover:text-[var(--background)] dark:group-hover:text-white'
                  }`}>
                    {t(opt.label)}
                  </span>
                  {isSelected && (
                    <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)] shrink-0"></span>
                  )}
                </div>
                <p className={`text-[14.5px] leading-relaxed font-normal transition-colors ${
                  isSelected
                    ? 'text-[var(--background)]/85 dark:text-white/85'
                    : 'text-[var(--foreground)]/75 dark:text-white/60 group-hover:text-[var(--background)]/85 dark:group-hover:text-white/85'
                }`}>{t(opt.desc)}</p>
              </div>
            </label>
          );
        })}
      </div>
    </div>
  );
}
