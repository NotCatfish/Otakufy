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
        <h2 className="text-lg font-semibold text-white mb-1">{t('Privacy & Visibility')}</h2>
        <p className="text-[13px] text-white/50">
          {t('Control who can view your XP, streak, and progression milestones.')}
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {PRIVACY_OPTIONS.map((opt) => {
          const isSelected = privacySetting === opt.value;
          return (
            <label
              key={opt.value}
              className={`p-5 rounded-2xl border flex flex-col justify-between cursor-pointer transition-all duration-300 ${
                isSelected
                  ? 'border-white/50 bg-white/[0.08] shadow-md'
                  : 'border-white/10 hover:border-white/25 bg-black/40'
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
                <div className="flex items-center justify-between mb-2">
                  <span className={`text-sm font-semibold ${isSelected ? 'text-white' : 'text-white/70'}`}>
                    {t(opt.label)}
                  </span>
                  {isSelected && (
                    <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]"></span>
                  )}
                </div>
                <p className="text-xs text-white/50 leading-relaxed font-normal">{t(opt.desc)}</p>
              </div>
            </label>
          );
        })}
      </div>
    </div>
  );
}
