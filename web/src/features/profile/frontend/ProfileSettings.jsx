"use client";

import { useEffect, useState } from 'react';
import localforage from 'localforage';
import { supabase } from '../../auth/frontend/supabaseClient';
import ProfileRepository from '../repositories/ProfileRepository';
import DefaultAvatar from './DefaultAvatar';
import { calculateLevelStats } from '../utils/levelUtils';
import { useLanguage } from '@/context/LanguageContext';
import PasswordResetBanner from './PasswordResetBanner';
import ConnectedAuthSection from './ConnectedAuthSection';
import PrivacyVisibilityCard from './PrivacyVisibilityCard';
import { validateAndSanitizeAvatarFile } from '@/lib/avatarSecurity';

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
  const [emailStatusType, setEmailStatusType] = useState('idle');
  const [restoredPendingEmail, setRestoredPendingEmail] = useState('');
  const [isResetMode, setIsResetMode] = useState(false);
  const [exportingData, setExportingData] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [requestingDeleteEmail, setRequestingDeleteEmail] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [pendingDeleteToken, setPendingDeleteToken] = useState(null);
  const [showDeleteConfirmModal, setShowDeleteConfirmModal] = useState(false);
  const [gdprMessage, setGdprMessage] = useState('');
  const [gdprStatusType, setGdprStatusType] = useState('idle');
  const [hasActualPassword, setHasActualPassword] = useState(null);
  const [oauthCallbackError, setOauthCallbackError] = useState('');
  const [secondarySuccessMessage, setSecondarySuccessMessage] = useState('');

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
        const [{ data }, { data: pwdCheck, error: pwdErr }] = await Promise.all([
          ProfileRepository.getById(currentSession.user.id),
          supabase.rpc('current_user_has_password'),
        ]);
        if (data) {
          setProfile(data);
          setUsername(data.username || '');
          setPrivacySetting(data.privacy_setting || 'public');
        }
        if (!pwdErr && typeof pwdCheck === 'boolean') {
          setHasActualPassword(pwdCheck);
        }
      }

      if (typeof window !== 'undefined') {
        const urlParams = new URLSearchParams(window.location.search);

        if (urlParams.get('reauth_email') === 'true') {
          setShowEmailChangeForm(true);
          try {
            const savedEmail = sessionStorage.getItem('otakufy_pending_email_change') || '';
            if (savedEmail) {
              setRestoredPendingEmail(savedEmail);
              sessionStorage.removeItem('otakufy_pending_email_change');
            }
          } catch {}
          setEmailStatusMessage('Google re-authentication complete. Submit your email change below.');
          setEmailStatusType('success');
          if (window.history.replaceState) {
            window.history.replaceState({}, document.title, window.location.pathname);
          }
        }

        if (urlParams.get('email_change') === 'step') {
          setShowEmailChangeForm(true);
          if (currentSession?.user?.new_email) {
            setEmailStatusMessage(
              `Step 1 confirmed! Still awaiting confirmation for ${currentSession.user.new_email} — check your other inbox to finish.`
            );
            setEmailStatusType('success');
          } else {
            setEmailStatusMessage('Email change confirmed! Your primary account email has been updated.');
            setEmailStatusType('success');
          }
          if (window.history.replaceState) {
            window.history.replaceState({}, document.title, window.location.pathname);
          }
        }

        const linkedMode = urlParams.get('linked');
        if (linkedMode === 'secondary' && currentSession?.access_token) {
          try {
            const verifyRes = await fetch('/api/auth/verify-secondary-google', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
                Authorization: `Bearer ${currentSession.access_token}`,
              },
            });
            const verifyData = await verifyRes.json().catch(() => ({}));
            if (!verifyRes.ok || verifyData?.conflict) {
              const { data: { session: fresh } } = await supabase.auth.refreshSession();
              if (fresh) setSession(fresh);
              setOauthCallbackError(
                verifyData?.error ||
                  'This Google email cannot be linked because it is already used by another account.'
              );
            } else if (verifyData?.googleEmail) {
              setSecondarySuccessMessage(`Secondary Google OAuth connected (${verifyData.googleEmail})!`);
            }
          } catch {
            setOauthCallbackError('Could not verify secondary Google OAuth connection right now.');
          }
          if (window.history.replaceState) {
            window.history.replaceState({}, document.title, window.location.pathname);
          }
        }

      const confirmDeleteToken = urlParams.get('confirm_delete');
        if (confirmDeleteToken) {
          setPendingDeleteToken(confirmDeleteToken);
          setShowDeleteConfirmModal(true);
          if (window.history.replaceState) {
            window.history.replaceState({}, document.title, window.location.pathname);
          }
        }

        const oauthErrCode = urlParams.get('error_code') || urlParams.get('error');
        const oauthErrDesc = urlParams.get('error_description') || '';
        if (oauthErrCode || oauthErrDesc) {
          const lower = `${oauthErrCode || ''} ${oauthErrDesc}`.toLowerCase();
          if (lower.includes('already') || lower.includes('identity_already_exists')) {
            setOauthCallbackError(
              'That Google account is already linked to another Otakufy account. Please delete the other account or pick a different Gmail.'
            );
          } else {
            setOauthCallbackError(oauthErrDesc || 'Google authentication was cancelled or failed. Please retry.');
          }
          if (window.history.replaceState) {
            window.history.replaceState({}, document.title, window.location.pathname);
          }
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
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('profile_updated', { detail: { username: sanitizedUsername } }));
      }
      setProfile((prev) => ({ ...(prev || {}), username: sanitizedUsername }));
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
    const inputEl = event.target;
    try {
      setUploading(true);
      setMessage('');
      if (!inputEl.files || inputEl.files.length === 0) {
        throw new Error('You must select an image to upload.');
      }

      const file = inputEl.files[0];
      const { blob, contentType, extension } = await validateAndSanitizeAvatarFile(file);

      const filePath = `${session.user.id}/${Date.now()}.${extension}`;
      const previousAvatarUrl = profile?.avatar_url;
      const { error: uploadError } = await ProfileRepository.uploadAvatar(filePath, blob, contentType);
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
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('profile_updated', { detail: { avatar_url: publicUrl } }));
      }
      setProfile({ ...profile, avatar_url: publicUrl });
      setMessage('Avatar synchronized.');
      setTimeout(() => setMessage(''), 3000);
    } catch (error) {
      console.error('ProfileSettings Terminal Log [Avatar Upload]:', error);
      const msg = error?.message || '';
      setMessage(
        msg.startsWith('Security check:') || msg.startsWith('You must select')
          ? msg
          : 'Could not update avatar. Please ensure it is a valid JPG, PNG, or WEBP image under 2MB.'
      );
    } finally {
      if (inputEl) inputEl.value = '';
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
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('profile_updated', { detail: { avatar_url: null } }));
      }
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

  const identities = Array.isArray(session?.user?.identities) ? session.user.identities : [];
  const providers = Array.isArray(session?.user?.app_metadata?.providers) ? session.user.app_metadata.providers : [];
  const hasProviderEmail = identities.some((i) => i.provider === 'email') || providers.includes('email');
  const hasGoogle = identities.some((i) => i.provider === 'google') || providers.includes('google');
  const hasPassword = hasActualPassword !== null ? hasActualPassword : (!hasGoogle && hasProviderEmail);
  const isOAuthUser =
    session?.user?.app_metadata?.provider === 'google' ||
    hasGoogle;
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
                <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={uploadAvatar} disabled={uploading} />
              </label>

              {profile?.avatar_url && (
                <button
                  onClick={removeAvatar}
                  disabled={uploading}
                  className="mt-2 text-[10px] uppercase tracking-widest font-semibold text-[var(--muted-text)] hover:text-[var(--danger-text)] transition-colors disabled:opacity-50"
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
                  {t('Account Status:')} <strong className="text-[var(--status-active-text)]">{t('Active Member')}</strong>
                </span>
                {message && (
                  <span
                    className={`font-medium ${
                      typeof message === 'string' &&
                      (message.startsWith('Security check:') || message.startsWith('Could not') || message.startsWith('Display name must'))
                        ? 'text-[var(--danger-text)]'
                        : 'text-[var(--status-active-text)]'
                    }`}
                  >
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

      <ConnectedAuthSection
        session={session}
        setSession={setSession}
        identities={identities}
        hasPassword={hasPassword}
        hasGoogle={hasGoogle}
        showEmailChangeForm={showEmailChangeForm}
        setShowEmailChangeForm={setShowEmailChangeForm}
        emailStatusMessage={emailStatusMessage}
        setEmailStatusMessage={setEmailStatusMessage}
        emailStatusType={emailStatusType}
        setEmailStatusType={setEmailStatusType}
        restoredPendingEmail={restoredPendingEmail}
        oauthCallbackError={oauthCallbackError}
        secondarySuccessMessage={secondarySuccessMessage}
        onPasswordSet={() => setHasActualPassword(true)}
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
                setGdprStatusType('idle');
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
                setGdprStatusType('success');
              } catch {
                setGdprMessage('Could not export data right now.');
                setGdprStatusType('error');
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
          <p className="text-xs font-medium text-[var(--danger-text)]">
            {t('Permanent Account Deletion: Type DELETE below to receive a verification email. Clicking the link opens a final confirmation before permanent erasure.')}
          </p>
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
              disabled={requestingDeleteEmail || deleteConfirmText !== 'DELETE' || (hasPassword && !deletePassword)}
              onClick={async () => {
                try {
                  setRequestingDeleteEmail(true);
                  setGdprMessage('');
                  setGdprStatusType('idle');
                  const res = await fetch('/api/account/delete/request', {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      'X-Requested-With': 'XMLHttpRequest',
                      Authorization: `Bearer ${session.access_token}`,
                    },
                    body: JSON.stringify({
                      confirmText: deleteConfirmText,
                      ...(hasPassword ? { currentPassword: deletePassword } : {}),
                    }),
                  });
                  const data = await res.json().catch(() => ({}));
                  if (!res.ok || !data.success) {
                    throw new Error(data.error || 'Could not send deletion verification email.');
                  }
                  setDeleteConfirmText('');
                  setDeletePassword('');
                  setGdprMessage(
                    data.message ||
                      'Verification email sent! Click the link in your inbox to open the final deletion confirmation.'
                  );
                  setGdprStatusType('success');
                } catch (err) {
                  setGdprMessage(err.message || 'Could not initiate account deletion right now.');
                  setGdprStatusType('error');
                } finally {
                  setRequestingDeleteEmail(false);
                }
              }}
              className="px-4 py-2 rounded-xl bg-[var(--danger-btn-bg)] hover:bg-[var(--danger-btn-bg-hover)] border border-[var(--danger-btn-border)] text-xs font-semibold uppercase tracking-wider text-[var(--danger-btn-text)] transition-colors disabled:opacity-65 disabled:cursor-not-allowed cursor-pointer"
            >
              {requestingDeleteEmail ? t('Sending Verification...') : t('Send Deletion Email')}
            </button>
          </div>
          {gdprMessage && (
            <p
              className={`text-xs font-medium ${
                gdprStatusType === 'success' ? 'text-[var(--status-active-text)]' : 'text-[var(--danger-text)]'
              }`}
            >
              {gdprMessage}
            </p>
          )}
        </div>
      </div>

      {showDeleteConfirmModal && pendingDeleteToken && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-[var(--surface)] border border-[var(--danger-btn-border)] p-6 shadow-2xl space-y-5">
            <div className="space-y-2">
              <h2 id="confirm-delete-modal-title" className="text-lg font-bold text-white">
                {t('Confirm Permanent Account Deletion')}
              </h2>
              <div className="p-3.5 rounded-xl bg-[var(--danger-btn-bg)] border border-[var(--danger-btn-border)]">
                <p className="text-xs font-medium leading-relaxed text-[var(--danger-text)]">
                  {t(
                    'Deletion takes place immediately upon confirmation. Are you sure? Once confirmed, your profile, uploaded avatars, progression milestones, XP, friends list, and study data will be permanently erased and cannot be retrieved after this.'
                  )}
                </p>
              </div>
            </div>

            {gdprMessage && gdprStatusType === 'error' && (
              <p className="text-xs font-medium text-[var(--danger-text)]">{gdprMessage}</p>
            )}

            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="button"
                disabled={deletingAccount}
                onClick={() => {
                  setShowDeleteConfirmModal(false);
                  setPendingDeleteToken(null);
                  setGdprMessage('');
                  setGdprStatusType('idle');
                }}
                className="px-4 py-2 rounded-xl border border-[var(--strong-border)] text-xs font-semibold text-white/80 hover:text-white transition-colors disabled:opacity-50 cursor-pointer"
              >
                {t('Cancel')}
              </button>
              <button
                type="button"
                disabled={deletingAccount}
                onClick={async () => {
                  try {
                    setDeletingAccount(true);
                    setGdprMessage('');
                    setGdprStatusType('idle');
                    const res = await fetch('/api/account/delete', {
                      method: 'POST',
                      headers: {
                        'Content-Type': 'application/json',
                        'X-Requested-With': 'XMLHttpRequest',
                        Authorization: `Bearer ${session.access_token}`,
                      },
                      body: JSON.stringify({
                        deletionToken: pendingDeleteToken,
                        acknowledgedPermanentLoss: true,
                      }),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok || !data.success) {
                      throw new Error(data.error || 'Deletion failed.');
                    }
                    await supabase.auth.signOut().catch(() => {});
                    await localforage.clear().catch(() => {});
                    localStorage.clear();
                    sessionStorage.clear();
                    window.location.href = '/login';
                  } catch (err) {
                    setGdprMessage(err.message || 'Could not delete account right now.');
                    setGdprStatusType('error');
                  } finally {
                    setDeletingAccount(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-[var(--danger-btn-bg)] hover:bg-[var(--danger-btn-bg-hover)] border border-[var(--danger-btn-border)] text-xs font-semibold uppercase tracking-wider text-[var(--danger-btn-text)] transition-colors disabled:opacity-65 cursor-pointer"
              >
                {deletingAccount ? t('Deleting...') : t('Permanently Delete Account')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
