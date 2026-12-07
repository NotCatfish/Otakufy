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
    <div className="bg-[var(--surface)] border border-[var(--strong-border)] rounded-2xl p-6 sm:p-8 shadow-xl space-y-6">
      <div>
        <h2 className="text-[22px] font-bold text-white mb-1">{t('Privacy & Visibility')}</h2>
        <p className="text-[16px] text-white/50">
          {t('Control who can view your XP, streak, and progression milestones.')}
        </p>
      </div>

      <div className="bg-[var(--surface)] p-1.5 rounded-2xl border border-[var(--strong-border)] grid grid-cols-1 sm:grid-cols-3 gap-1">
        {PRIVACY_OPTIONS.map((opt) => {
          const isSelected = privacySetting === opt.value;
          return (
            <label
              key={opt.value}
              className={`p-4 rounded-xl flex flex-col justify-between cursor-pointer transition-all duration-200 ${
                isSelected
                  ? 'bg-[var(--surface-hover)] text-[var(--heading-color)]'
                  : 'bg-transparent hover:bg-[var(--background)]/60 text-white/70'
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
                  <span className={`text-[16px] font-semibold ${isSelected ? 'text-[var(--heading-color)]' : 'text-white/75'}`}>
                    {t(opt.label)}
                  </span>
                  {isSelected && (
                    <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)] shrink-0"></span>
                  )}
                </div>
                <p className="text-[14.5px] text-white/50 leading-relaxed font-normal">{t(opt.desc)}</p>
              </div>
            </label>
          );
        })}
      </div>
    </div>
  );
}
