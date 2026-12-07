"use client";

import { useState } from 'react';
import { supabase } from '../../auth/frontend/supabaseClient';
import PasswordChecklist, { isPasswordValid } from '../../auth/frontend/PasswordChecklist';
import { EyeOpenIcon, EyeClosedIcon } from '../../auth/frontend/AuthUIHelpers';

export default function PasswordResetBanner({ isOAuthUser, onDismiss, onSuccessMessage }) {
  const [newPasswordValue, setNewPasswordValue] = useState('');
  const [confirmPasswordValue, setConfirmPasswordValue] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [localMsg, setLocalMsg] = useState('');

  const handleSetNewPassword = async (e) => {
    e.preventDefault();
    if (!isPasswordValid(newPasswordValue)) {
      setLocalMsg('Password must satisfy all green criteria shown below.');
      return;
    }
    if (newPasswordValue !== confirmPasswordValue) {
      setLocalMsg('Passwords do not match.');
      return;
    }

    setSaving(true);
    setLocalMsg('');
    try {
      const { error } = await supabase.auth.updateUser({ password: newPasswordValue });
      if (error) throw error;
      onSuccessMessage?.(
        'Success! Your password has been updated. You can now use this password across all security settings.'
      );
      onDismiss();
      setNewPasswordValue('');
      setConfirmPasswordValue('');
      if (typeof window !== 'undefined' && window.history.replaceState) {
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    } catch (err) {
      console.error('ProfileSettings Terminal Log [Password Update]:', err);
      setLocalMsg('Could not update password right now. Please retry shortly.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-8 border border-[var(--strong-border)] bg-[var(--surface)] rounded-2xl shadow-2xl animate-fade-in relative">
      <div className="flex items-start justify-between mb-4">
        <div>
          <span className="text-[10px] uppercase tracking-widest bg-[var(--surface-hover)] text-white border border-[var(--strong-border)] px-2.5 py-1 rounded font-semibold">
            Security Action Required
          </span>
          <h2 className="text-xl font-semibold text-white mt-3">Set or Reset Your Account Password</h2>
        </div>
        <button
          onClick={onDismiss}
          className="text-white/40 hover:text-white text-sm tracking-widest uppercase transition-colors"
        >
          Dismiss
        </button>
      </div>
      <p className="text-sm text-white/70 leading-relaxed mb-6">
        {isOAuthUser
          ? 'You signed in via Google OAuth. Assigning a permanent password allows you to log in with either Google or email/password and unlocks instant secure email modifications.'
          : 'Enter a new secure password below to complete your password recovery.'}
      </p>
      <form onSubmit={handleSetNewPassword} noValidate className="space-y-4 max-w-md">
        <div>
          <label className="block text-[11px] font-medium uppercase tracking-wider text-white/50 mb-1">
            New Password (6+ characters)
          </label>
          <div className="relative">
            <input
              type={showNewPassword ? 'text' : 'password'}
              required
              value={newPasswordValue}
              onChange={(e) => setNewPasswordValue(e.target.value)}
              placeholder="••••••••••••••••"
              disabled={saving}
              className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded px-4 py-2.5 pr-11 text-base sm:text-[14px] text-white focus:outline-none focus:border-[var(--divider)] transition-colors placeholder:text-white/20"
            />
            <button
              type="button"
              onClick={() => setShowNewPassword(!showNewPassword)}
              className="absolute right-3.5 top-3 text-white/40 hover:text-white transition-colors focus:outline-none"
              aria-label={showNewPassword ? 'Hide password' : 'Show password'}
            >
              {showNewPassword ? <EyeOpenIcon /> : <EyeClosedIcon />}
            </button>
          </div>
          <PasswordChecklist password={newPasswordValue} />
        </div>
        <div>
          <label className="block text-[11px] font-medium uppercase tracking-wider text-white/50 mb-1">
            Confirm New Password
          </label>
          <div className="relative">
            <input
              type={showConfirmPassword ? 'text' : 'password'}
              required
              value={confirmPasswordValue}
              onChange={(e) => setConfirmPasswordValue(e.target.value)}
              placeholder="••••••••••••••••"
              disabled={saving}
              className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded px-4 py-2.5 pr-11 text-base sm:text-[14px] text-white focus:outline-none focus:border-[var(--divider)] transition-colors placeholder:text-white/20"
            />
            <button
              type="button"
              onClick={() => setShowConfirmPassword(!showConfirmPassword)}
              className="absolute right-3.5 top-3 text-white/40 hover:text-white transition-colors focus:outline-none"
              aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
            >
              {showConfirmPassword ? <EyeOpenIcon /> : <EyeClosedIcon />}
            </button>
          </div>
        </div>
        <div className="pt-2 flex items-center gap-4">
          <button
            type="submit"
            disabled={saving}
            className="px-6 py-2.5 bg-white text-black font-semibold text-[12px] rounded hover:bg-white/90 transition-all uppercase tracking-wider disabled:opacity-50"
          >
            {saving ? 'Updating Password...' : 'Save New Password'}
          </button>
          {localMsg && <span className="text-[12px] text-white font-medium">{localMsg}</span>}
        </div>
      </form>
    </div>
  );
}
