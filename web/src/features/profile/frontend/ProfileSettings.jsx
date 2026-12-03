"use client";

import { useEffect, useState } from 'react';
import localforage from 'localforage';
import { supabase } from '../../auth/frontend/supabaseClient';
import ProfileRepository from '../repositories/ProfileRepository';
import DefaultAvatar from './DefaultAvatar';
import { calculateLevelStats } from '../utils/levelUtils';
import { useLanguage } from '@/context/LanguageContext';
import PasswordResetBanner from './PasswordResetBanner';
import AccountEmailSection from './AccountEmailSection';
import PrivacyVisibilityCard from './PrivacyVisibilityCard';

export default function ProfileSettings() {
  const { t } = useLanguage();
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [username, setUsername] = useState('');
  const [privacySetting, setPrivacySetting] = useState('public');
  const [message, setMessage] = useState('');
  const [showEmailChangeForm, setShowEmailChangeForm] = useState(false);
  const [emailStatusMessage, setEmailStatusMessage] = useState('');
  const [isResetMode, setIsResetMode] = useState(false);
  const [exportingData, setExportingData] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteNeedsOAuthReauth, setDeleteNeedsOAuthReauth] = useState(false);
  const [gdprMessage, setGdprMessage] = useState('');

  useEffect(() => {
    const fetchProfile = async () => {
      const { data: { session: localSession } } = await supabase.auth.getSession();
      let currentSession = localSession;
      if (localSession) {
        const { data: { session: freshSession } } = await supabase.auth.refreshSession();
        currentSession = freshSession || localSession;
      }

      setSession(currentSession);
      if (currentSession) {
        const { data } = await ProfileRepository.getById(currentSession.user.id);
        if (data) {
          setProfile(data);
          setUsername(data.username || '');
          setPrivacySetting(data.privacy_setting || 'public');
        }
      }
      setLoading(false);
    };

    fetchProfile();

    const { data: authListener } = supabase.auth.onAuthStateChange(async (event, nextSession) => {
      if (event === 'PASSWORD_RECOVERY' || (typeof window !== 'undefined' && window.location.search.includes('reset=true'))) {
        setIsResetMode(true);
      }
      if (nextSession) setSession(nextSession);
    });

    if (typeof window !== 'undefined' && window.location.search.includes('reset=true')) {
      setTimeout(() => setIsResetMode(true), 0);
    }

    if (typeof window !== 'undefined' && window.location.search.includes('linked=true')) {
      const handleLinkedGoogle = async () => {
        const { data: { session: latestSession } } = await supabase.auth.getSession();
        if (!latestSession) return;

        const googleIdentity = latestSession.user?.identities?.find((i) => i.provider === 'google');
        const googleEmail = googleIdentity?.identity_data?.email;
        if (googleEmail && googleEmail !== latestSession.user.email) {
          try {
            const res = await fetch('/api/change-email', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${latestSession.access_token}`,
              },
              body: JSON.stringify({ targetEmail: googleEmail, isOAuthVerified: true }),
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.error || 'Email update failed');
            const { data: { session: updatedSession } } = await supabase.auth.refreshSession();
            if (updatedSession) setSession(updatedSession);
            setEmailStatusMessage(
              data.message || `Google account linked (${googleEmail}). Check your email to confirm any email change.`
            );
            setShowEmailChangeForm(true);
          } catch (err) {
            setEmailStatusMessage(`Google account linked (${googleEmail}). Email update note: ${err.message}`);
            setShowEmailChangeForm(true);
          }
        } else if (googleEmail) {
          setEmailStatusMessage(`Success! Google verification complete (${googleEmail}).`);
          setShowEmailChangeForm(true);
        }

        if (window.history.replaceState) {
          window.history.replaceState({}, document.title, window.location.pathname);
        }
      };
      handleLinkedGoogle();
    }

    return () => {
      authListener?.subscription?.unsubscribe();
    };
  }, []);

  const handleSave = async () => {
    const sanitizedUsername = username.trim().replace(/[<>]/g, '');
    if (sanitizedUsername.length > 20) {
      setMessage('Display name must be 20 characters or less.');
      return;
    }

    setSaving(true);
    setMessage('');
    const { error } = await ProfileRepository.update(session?.user?.id, {
      username: sanitizedUsername,
      privacy_setting: privacySetting,
    });

    if (error) {
      console.error('ProfileSettings Terminal Log [Profile Save]:', error);
      setMessage('Could not sync right now, please check your connection.');
    } else {
      await supabase.auth.updateUser({ data: { username: sanitizedUsername } });
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('profile_updated'));
      setMessage('Settings synchronized.');
      setTimeout(() => setMessage(''), 3000);
    }
    setSaving(false);
  };

  const handlePrivacyChange = async (value) => {
    setPrivacySetting(value);
    setMessage('Saving privacy settings...');
    const { error } = await ProfileRepository.update(session?.user?.id, { privacy_setting: value });
    if (error) {
      console.error('ProfileSettings Terminal Log [Privacy Save]:', error);
      setMessage('Could not update privacy setting, please retry.');
    } else {
      setMessage('Privacy settings synchronized.');
      setTimeout(() => setMessage(''), 3000);
    }
  };

  const uploadAvatar = async (event) => {
    try {
      setUploading(true);
      setMessage('');
      if (!event.target.files || event.target.files.length === 0) {
        throw new Error('You must select an image to upload.');
      }

      const file = event.target.files[0];
      if (file.size > 2 * 1024 * 1024) {
        throw new Error('Security check: File size exceeds 2MB limit. Please compress your image.');
      }

      const allowedMimeTypes = ['image/jpeg', 'image/png', 'image/webp'];
      if (!allowedMimeTypes.includes(file.type)) {
        throw new Error(
          'Security check: Invalid image format. Only safe raster images (JPG, PNG, WEBP) are allowed. SVG and scripts are blocked.'
        );
      }

      const fileExt = file.name.split('.').pop().toLowerCase();
      if (!['jpg', 'jpeg', 'png', 'webp'].includes(fileExt)) {
        throw new Error('Security check: File extension not permitted.');
      }

      const filePath = `${session.user.id}/${Date.now()}.${fileExt}`;
      const previousAvatarUrl = profile?.avatar_url;
      const { error: uploadError } = await ProfileRepository.uploadAvatar(filePath, file);
      if (uploadError) throw uploadError;

      const publicUrl = ProfileRepository.getAvatarPublicUrl(filePath);
      const { error: updateError } = await ProfileRepository.update(session?.user?.id, {
        avatar_url: publicUrl,
      });
      if (updateError) throw updateError;

      await supabase.auth.updateUser({ data: { avatar_url: publicUrl } });
      if (previousAvatarUrl && previousAvatarUrl !== publicUrl) {
        await ProfileRepository.removeAvatarFile(previousAvatarUrl).catch(() => {});
      }
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('profile_updated'));
      setProfile({ ...profile, avatar_url: publicUrl });
      setMessage('Avatar synchronized.');
      setTimeout(() => setMessage(''), 3000);
    } catch (error) {
      console.error('ProfileSettings Terminal Log [Avatar Upload]:', error);
      setMessage('Could not update avatar. Please ensure it is a valid image under 2MB.');
    } finally {
      setUploading(false);
    }
  };

  const removeAvatar = async () => {
    try {
      setUploading(true);
      setMessage('');
      const oldAvatarUrl = profile?.avatar_url;
      const { error } = await ProfileRepository.update(session?.user?.id, { avatar_url: null });
      if (error) throw error;
      if (oldAvatarUrl) {
        await ProfileRepository.removeAvatarFile(oldAvatarUrl).catch(() => {});
      }
      await supabase.auth.updateUser({ data: { avatar_url: null } });
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('profile_updated'));
      setProfile({ ...profile, avatar_url: null });
      setMessage('Avatar removed. Default avatar restored.');
      setTimeout(() => setMessage(''), 3000);
    } catch (error) {
      console.error('ProfileSettings Terminal Log [Avatar Remove]:', error);
      setMessage('Could not remove avatar, please retry.');
    } finally {
      setUploading(false);
    }
  };

  if (loading) {
    return (
      <div className="h-[80vh] flex items-center justify-center">
        <div className="w-6 h-6 border border-[var(--strong-border)] border-t-white rounded-full animate-spin"></div>
      </div>
    );
  }

  if (!session) {
    return <div className="text-center py-20 text-sm tracking-widest text-white/50">403 | UNAUTHORIZED</div>;
  }

  const isOAuthUser =
    session?.user?.app_metadata?.provider === 'google' ||
    session?.user?.app_metadata?.providers?.includes('google');
  const { calculatedLevel, currentLevelXp, xpForNext, xpPercent, totalXp } = calculateLevelStats(profile?.xp || 0);

  return (
    <div className="font-medium text-white max-w-5xl mx-auto space-y-12 pb-16">
      {isResetMode && (
        <PasswordResetBanner
          isOAuthUser={isOAuthUser}
          onDismiss={() => setIsResetMode(false)}
          onSuccessMessage={setMessage}
        />
      )}

      <header className="pb-8 border-b border-[var(--strong-border)] flex flex-col sm:flex-row justify-between items-start sm:items-end gap-6">
        <div>
          <h1 className="text-4xl font-semibold tracking-tight text-white mb-2">{t('Identity & Settings')}</h1>
          <p className="text-[14px] text-white/50">
            {t('Manage your public identity, account credentials, and visibility preferences.')}
          </p>
        </div>

        <div className="flex items-center gap-8 bg-[var(--surface)] border border-[var(--strong-border)] px-6 py-3 rounded-2xl shadow-lg">
          <div className="flex flex-col text-right">
            <span className="text-[10px] uppercase tracking-widest text-white/40 font-semibold mb-0.5">{t('LEVEL')}</span>
            <span className="text-2xl text-white font-bold">{calculatedLevel}</span>
          </div>
          <div className="h-8 w-[1px] bg-white/10"></div>
          <div className="flex flex-col text-right">
            <span className="text-[10px] uppercase tracking-widest text-white/40 font-semibold mb-0.5">{t('Total XP')}</span>
            <span className="text-2xl font-mono font-bold text-white">{totalXp.toLocaleString()}</span>
          </div>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-7 bg-[var(--surface)] border border-[var(--strong-border)] rounded-2xl p-6 sm:p-8 shadow-xl flex flex-col justify-between space-y-8">
          <div>
            <h2 className="text-lg font-semibold text-white mb-1">{t('Public Profile & Avatar')}</h2>
            <p className="text-[13px] text-white/50">
              {t('Update your photo and display name across leaderboards and social hub.')}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-6 p-4 bg-[var(--card-bg)] border border-[var(--card-border)] rounded-2xl">
            <div className="flex flex-col items-center shrink-0">
              <label className="relative w-24 h-24 rounded-full overflow-hidden border border-white/15 cursor-pointer bg-[var(--input-bg)] flex items-center justify-center transition-all duration-300 hover:border-white/40 group shadow-md">
                <DefaultAvatar
                  src={profile?.avatar_url}
                  name={username || session?.user?.email}
                  seed={session?.user?.id}
                  size={96}
                />
                <div className="absolute inset-0 bg-black/70 opacity-0 group-hover:opacity-100 flex flex-col items-center justify-center transition-opacity text-white">
                  <span className="text-[10px] uppercase tracking-widest font-semibold">{t('Change')}</span>
                </div>
                <input type="file" accept="image/*" className="hidden" onChange={uploadAvatar} disabled={uploading} />
              </label>

              {profile?.avatar_url && (
                <button
                  onClick={removeAvatar}
                  disabled={uploading}
                  className="mt-2 text-[10px] uppercase tracking-widest font-semibold text-white/40 hover:text-red-400 transition-colors disabled:opacity-50"
                >
                  {t('Remove Photo')}
                </button>
              )}
            </div>

            <div className="flex-1 w-full space-y-4">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-widest text-white/40 mb-1.5">
                  {t('Display Name')}
                </label>
                <div className="flex items-center gap-3">
                  <div className="relative flex-1">
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Enter display name"
                      className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-2.5 text-sm sm:text-[15px] font-medium text-white focus:outline-none focus:border-[var(--divider)] transition-colors placeholder:text-white/30 pr-16"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-white/30 text-xs sm:text-sm font-mono font-medium pointer-events-none">
                      #{profile?.discriminator || '0000'}
                    </span>
                  </div>
                  <button
                    onClick={handleSave}
                    disabled={saving}
                    className="px-5 py-2.5 bg-white text-black font-semibold rounded-xl text-xs uppercase tracking-wider hover:bg-white/90 transition-all duration-300 disabled:opacity-50 shrink-0 shadow-sm"
                  >
                    {saving ? 'Saving...' : t('Update')}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs text-white/50 pt-1">
                <span>
                  {t('Account Status:')} <strong className="text-emerald-400">{t('Active Member')}</strong>
                </span>
                {message && (
                  <span className="font-medium text-emerald-400">
                    {typeof message === 'object' ? 'Check your email inbox for confirmation.' : message}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 bg-[var(--surface)] border border-[var(--strong-border)] rounded-2xl p-6 sm:p-8 shadow-xl flex flex-col justify-between space-y-6">
          <div>
            <h2 className="text-lg font-semibold text-white mb-1">{t('Current Progression')}</h2>
            <p className="text-[13px] text-white/50">{t('Your active XP milestones and level target.')}</p>
          </div>

          <div className="p-5 bg-[var(--card-bg)] border border-[var(--card-border)] rounded-2xl space-y-5">
            <div className="flex justify-between items-center">
              <span className="text-xs uppercase tracking-widest text-white/50 font-semibold">
                {t('LEVEL')} {calculatedLevel}
              </span>
              <span className="font-mono text-sm text-white font-bold">
                {currentLevelXp} / {xpForNext} XP
              </span>
            </div>

            <div className="w-full bg-[var(--surface-hover)] h-2 rounded-full relative overflow-hidden">
              <div
                className="absolute top-0 left-0 h-full bg-white rounded-full transition-all duration-1000 ease-out"
                style={{ width: `${xpPercent}%` }}
              ></div>
            </div>

            <div className="flex justify-between items-center text-[11px] text-white/40 pt-1">
              <span>{xpPercent}% {t('Completed')}</span>
              <span className="font-semibold text-white/60">
                {xpForNext - currentLevelXp} XP {t('to Level')} {calculatedLevel + 1}
              </span>
            </div>
          </div>
        </div>
      </div>

      <AccountEmailSection
        session={session}
        setSession={setSession}
        isOAuthUser={isOAuthUser}
        showEmailChangeForm={showEmailChangeForm}
        setShowEmailChangeForm={setShowEmailChangeForm}
        emailStatusMessage={emailStatusMessage}
        setEmailStatusMessage={setEmailStatusMessage}
        t={t}
      />

      <PrivacyVisibilityCard privacySetting={privacySetting} onChangePrivacy={handlePrivacyChange} t={t} />

      <div className="bg-[var(--surface)] border border-[var(--strong-border)] rounded-2xl p-6 sm:p-8 shadow-xl space-y-5">
        <div>
          <h2 className="text-lg font-semibold text-white">{t('Privacy & Data Rights (GDPR)')}</h2>
          <p className="text-[13px] text-white/50 mt-1">
            {t('Download a portable JSON copy of your profile and study telemetry, or permanently delete your account.')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={exportingData}
            onClick={async () => {
              try {
                setExportingData(true);
                setGdprMessage('');
                const res = await fetch('/api/account/export', {
                  headers: { Authorization: `Bearer ${session.access_token}` },
                });
                if (!res.ok) throw new Error('Export failed');
                const blob = await res.blob();
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'otakufy-data-export.json';
                a.click();
                URL.revokeObjectURL(url);
                setGdprMessage('Data export downloaded.');
              } catch {
                setGdprMessage('Could not export data right now.');
              } finally {
                setExportingData(false);
              }
            }}
            className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-[var(--strong-border)] text-xs font-semibold uppercase tracking-wider text-white transition-colors disabled:opacity-50"
          >
            {exportingData ? t('Exporting...') : t('Export My Data (JSON)')}
          </button>
        </div>

        <div className="pt-4 border-t border-[var(--strong-border)] space-y-3">
          <p className="text-xs text-red-300/90">
            {t('Permanent Account Deletion: Type DELETE below to permanently erase your account, avatars, and study data.')}
          </p>
          {(() => {
            const identities = Array.isArray(session?.user?.identities) ? session.user.identities : [];
            const providers = Array.isArray(session?.user?.app_metadata?.providers) ? session.user.app_metadata.providers : [];
            const hasPassword = identities.some((i) => i.provider === 'email') || providers.includes('email');
            return (
              <>
                <div className="flex flex-col sm:flex-row gap-3">
                  <input
                    type="text"
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder="Type DELETE to confirm"
                    className="flex-1 bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-2 text-sm text-white focus:outline-none"
                  />
                  {hasPassword && (
                    <input
                      type="password"
                      value={deletePassword}
                      onChange={(e) => setDeletePassword(e.target.value)}
                      placeholder="Current password"
                      autoComplete="current-password"
                      className="flex-1 bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-2 text-sm text-white focus:outline-none"
                    />
                  )}
                  <button
                    type="button"
                    disabled={deletingAccount || deleteConfirmText !== 'DELETE' || (hasPassword && !deletePassword)}
                    onClick={async () => {
                      try {
                        setDeletingAccount(true);
                        setGdprMessage('');
                        setDeleteNeedsOAuthReauth(false);
                        const res = await fetch('/api/account/delete', {
                          method: 'POST',
                          headers: {
                            'Content-Type': 'application/json',
                            'X-Requested-With': 'XMLHttpRequest',
                            Authorization: `Bearer ${session.access_token}`,
                          },
                          body: JSON.stringify(hasPassword ? { currentPassword: deletePassword } : {}),
                        });
                        const data = await res.json();
                        if (!res.ok || !data.success) {
                          if (data.requiresReauth) setDeleteNeedsOAuthReauth(true);
                          throw new Error(data.error || 'Deletion failed');
                        }
                        await supabase.auth.signOut().catch(() => {});
                        await localforage.clear().catch(() => {});
                        localStorage.clear();
                        sessionStorage.clear();
                        window.location.href = '/login';
                      } catch (err) {
                        setGdprMessage(err.message || 'Could not delete account right now.');
                      } finally {
                        setDeletingAccount(false);
                      }
                    }}
                    className="px-4 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-xs font-semibold uppercase tracking-wider text-red-200 transition-colors disabled:opacity-40"
                  >
                    {deletingAccount ? t('Deleting...') : t('Delete Account')}
                  </button>
                </div>
                {deleteNeedsOAuthReauth && (
                  <button
                    type="button"
                    onClick={() =>
                      supabase.auth.signInWithOAuth({
                        provider: 'google',
                        options: {
                          redirectTo: `${window.location.origin}/profile`,
                          queryParams: { prompt: 'login' },
                        },
                      })
                    }
                    className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-[var(--strong-border)] text-xs font-semibold text-white transition-colors"
                  >
                    {t('Re-authenticate with Google to Confirm Deletion')}
                  </button>
                )}
              </>
            );
          })()}
          {gdprMessage && <p className="text-xs text-white/70">{gdprMessage}</p>}
        </div>
      </div>
    </div>
  );
}
