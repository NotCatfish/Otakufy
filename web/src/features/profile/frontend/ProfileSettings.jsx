"use client";

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { supabase } from '../../auth/frontend/supabaseClient';
import ProfileRepository from '../repositories/ProfileRepository';
import DefaultAvatar from './DefaultAvatar';
import { calculateLevelStats } from '../utils/levelUtils';
import { useLanguage } from '@/context/LanguageContext';
import JlptRankBadge from '@/components/JlptRankBadge';
import PasswordResetBanner from './PasswordResetBanner';
import ConnectedAuthSection from './ConnectedAuthSection';
import PrivacyVisibilityCard from './PrivacyVisibilityCard';
import GdprAccountSection from './GdprAccountSection';
import { validateAndSanitizeAvatarFile } from '@/lib/avatarSecurity';
import { maskEmail } from '@/lib/sanitize';
import {
  getGuestProfile,
  getGuestProgress,
  getGuestStudyStats,
  removeGuestAvatar,
  saveGuestAvatarFile,
  saveGuestProfile,
} from '@/features/guest/guestStore';

export default function ProfileSettings() {
  const { t } = useLanguage();
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [badgeStatus, setBadgeStatus] = useState(null);
  const [studyStats, setStudyStats] = useState({});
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
  const [pendingDeleteToken, setPendingDeleteToken] = useState(null);
  const [showDeleteConfirmModal, setShowDeleteConfirmModal] = useState(false);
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
        fetch('/api/mock-exam/badge/status', {
          headers: { Authorization: `Bearer ${currentSession.access_token}` },
          cache: 'no-store',
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d) setBadgeStatus(d);
          })
          .catch(() => {});

        supabase
          .from('user_study_stats')
          .select('category, jlpt_level, attempts, correct')
          .eq('user_id', currentSession.user.id)
          .then(({ data: statRows }) => {
            if (!Array.isArray(statRows)) return;
            const grouped = {};
            statRows.forEach((row) => {
              const cat = row.category;
              const lvl = row.jlpt_level;
              const attempts = Number(row.attempts || 0);
              const correct = Number(row.correct || 0);
              const accuracy = attempts > 0 ? Math.round((correct * 1000) / attempts) / 10 : 0;
              if (!grouped[cat]) grouped[cat] = {};
              grouped[cat][lvl] = { attempts, correct, accuracy };
            });
            setStudyStats(grouped);
          })
          .catch(() => {});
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
              body: JSON.stringify({ targetEmail: googleEmail }),
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.error || 'Email update failed');
            const { data: { session: updatedSession } } = await supabase.auth.refreshSession();
            if (updatedSession) setSession(updatedSession);
            setEmailStatusMessage(
              data.message || `Google account linked (${maskEmail(googleEmail)}). Check your email to confirm any email change.`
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
    if (!session?.user?.id) {
      setMessage('Please sign in to save settings.');
      return;
    }
    const sanitizedUsername = username.trim().replace(/[<>]/g, '');
    if (!/^[A-Za-z0-9_.]{3,20}$/.test(sanitizedUsername)) {
      setMessage('Username must be 3–20 characters (letters, numbers, _ or .).');
      return;
    }

    setSaving(true);
    setMessage('');
    const { error } = await ProfileRepository.update(session.user.id, {
      username: sanitizedUsername,
      privacy_setting: privacySetting,
    });

    if (error) {
      console.warn('ProfileSettings [Profile Save]:', error?.message || error?.code || error);
      if (error.code === '23505' || String(error.message || '').toLowerCase().includes('unique')) {
        setMessage('That username is already taken. Please choose another.');
      } else {
        setMessage(error?.message || 'Could not sync right now, please check your connection.');
      }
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
    const gp = getGuestProfile();
    const gProg = getGuestProgress();
    const gStats = getGuestStudyStats();
    const gLevel = calculateLevelStats(gProg.xp || 0);
    const displayGuestName = username || gp.username;

    const handleGuestSaveName = () => {
      const saved = saveGuestProfile({ username: username || 'Guest Learner' });
      setUsername(saved.username);
      setProfile((prev) => ({ ...(prev || {}), username: saved.username, avatar_url: saved.avatar_url }));
      setMessage('Saved locally in this browser.');
      setTimeout(() => setMessage(''), 3000);
    };

    const handleGuestAvatarUpload = async (event) => {
      const inputEl = event.target;
      try {
        setUploading(true);
        setMessage('');
        const file = inputEl.files?.[0];
        if (!file) throw new Error('You must select an image to upload.');
        const saved = await saveGuestAvatarFile(file);
        setProfile((prev) => ({ ...(prev || {}), username: saved.username, avatar_url: saved.avatar_url }));
        setMessage('Avatar saved locally in this browser.');
        setTimeout(() => setMessage(''), 3000);
      } catch (err) {
        setMessage(err?.message || 'Could not process image locally.');
      } finally {
        if (inputEl) inputEl.value = '';
        setUploading(false);
      }
    };

    const handleGuestAvatarRemove = () => {
      const saved = removeGuestAvatar();
      setProfile((prev) => ({ ...(prev || {}), username: saved.username, avatar_url: null }));
      setMessage('Local avatar removed.');
      setTimeout(() => setMessage(''), 3000);
    };

    const guestAvatarUrl = profile?.avatar_url !== undefined ? profile.avatar_url : gp.avatar_url;

    return (
      <div className="font-medium text-white max-w-5xl mx-auto space-y-10 pb-16">
        <header className="pb-6 sm:pb-8 border-b border-[var(--strong-border)] flex flex-col sm:flex-row justify-between items-start sm:items-end gap-5 sm:gap-6">
          <div>
            <h1 className="text-2xl sm:text-4xl font-semibold tracking-tight text-white mb-2">{t('Local Guest Profile')}</h1>
            <p className="text-[15px] text-white/60 max-w-2xl">
              {t('Saved only in this browser — never uploaded to our servers, never shown on global leaderboards, and never merged if you later sign in or create an account.')}
            </p>
          </div>
          <Link
            href="/login"
            className="px-6 py-2.5 rounded-xl bg-white text-black font-semibold text-xs uppercase tracking-wider hover:bg-white/90 transition-all shrink-0"
          >
            {t('Sign In for Cloud & Badges')}
          </Link>
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-7 bg-[var(--surface)] border border-[var(--strong-border)] rounded-2xl p-6 sm:p-8 shadow-xl flex flex-col justify-between space-y-8">
            <div>
              <h2 className="text-[22px] font-bold text-white mb-1">{t('Display Name & Local Avatar')}</h2>
              <p className="text-[14px] text-white/50">{t('Customize how your browser-local profile looks on this device.')}</p>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-6">
              <div className="flex flex-col items-center shrink-0">
                <label className="relative w-24 h-24 rounded-full overflow-hidden border border-white/15 cursor-pointer bg-[var(--input-bg)] flex items-center justify-center transition-all duration-300 hover:border-white/40 group shadow-md">
                  <DefaultAvatar
                    src={guestAvatarUrl}
                    name={displayGuestName}
                    seed="guest-local"
                    size={96}
                    allowLocalDataUrl
                  />
                  <div className="absolute inset-0 bg-black/70 opacity-0 group-hover:opacity-100 flex flex-col items-center justify-center transition-opacity text-white">
                    <span className="text-[10px] uppercase tracking-widest font-semibold">{t('Change')}</span>
                  </div>
                  <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handleGuestAvatarUpload} disabled={uploading} />
                </label>
                {guestAvatarUrl && (
                  <button
                    type="button"
                    onClick={handleGuestAvatarRemove}
                    disabled={uploading}
                    className="mt-2 text-[10px] uppercase tracking-widest font-semibold text-[var(--muted-text)] hover:text-[var(--danger-text)] transition-colors"
                  >
                    {t('Remove Photo')}
                  </button>
                )}
              </div>

              <div className="flex-1 w-full space-y-4">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-widest text-white/40 mb-1.5">
                    {t('Local Display Name')}
                  </label>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3">
                    <input
                      type="text"
                      value={username || gp.username}
                      onChange={(e) => setUsername(e.target.value.slice(0, 20))}
                      placeholder="Guest Learner"
                      className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-2.5 text-sm font-medium text-white focus:outline-none focus:border-[var(--divider)]"
                    />
                    <button
                      type="button"
                      onClick={handleGuestSaveName}
                      className="px-5 py-2.5 bg-white text-black font-semibold rounded-xl text-xs uppercase tracking-wider hover:bg-white/90 transition-all shrink-0 cursor-pointer"
                    >
                      {t('Save')}
                    </button>
                  </div>
                </div>
                {message && <p className="text-xs text-[var(--foreground)]/80">{message}</p>}
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 bg-[var(--surface)] border border-[var(--strong-border)] rounded-2xl p-6 sm:p-8 shadow-xl flex flex-col justify-between space-y-6">
            <div>
              <h2 className="text-[22px] font-bold text-white mb-1">{t('Local Progression')}</h2>
              <p className="text-[14px] text-white/50">{t('Tracked locally on this device only.')}</p>
            </div>
            <div className="space-y-4">
              <div className="flex justify-between items-center">
                <span className="text-xs uppercase tracking-widest text-white/50 font-semibold">{t('LEVEL')} {gLevel.calculatedLevel}</span>
                <span className="font-mono text-sm text-white font-bold">{gLevel.currentLevelXp} / {gLevel.xpForNext} XP</span>
              </div>
              <div className="w-full bg-[var(--surface-hover)] h-2 rounded-full relative overflow-hidden">
                <div className="absolute top-0 left-0 h-full bg-white rounded-full transition-all duration-1000" style={{ width: `${gLevel.xpPercent}%` }} />
              </div>
              <div className="flex justify-between text-xs text-white/60">
                <span>{t('Total Local XP')}: <strong className="text-white font-mono">{gProg.xp.toLocaleString()}</strong></span>
                <span>{t('Streak')}: <strong className="text-white font-mono">{gProg.streak}d</strong></span>
              </div>
            </div>
          </div>
        </div>

        <div className="bg-[var(--surface)] border border-[var(--strong-border)] rounded-2xl p-6 sm:p-8 shadow-xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xl font-bold text-[var(--foreground)] dark:text-white">{t('Local Study Breakdown')}</h2>
              <p className="text-xs text-[var(--muted-text)]">{t('Stored only in this browser. Clearing site data resets these stats.')}</p>
            </div>
            {(() => {
              let totA = 0;
              let totC = 0;
              Object.values(gStats).forEach((lvls) =>
                Object.values(lvls || {}).forEach((v) => {
                  totA += v.attempts || 0;
                  totC += v.correct || 0;
                })
              );
              const overall = totA > 0 ? Math.round((totC * 1000) / totA) / 10 : null;
              return (
                <span className="px-3 py-1 rounded-full border border-[var(--strong-border)] bg-[var(--card-bg)] dark:bg-[#262626] text-xs font-mono font-semibold text-[var(--foreground)] dark:text-white">
                  {overall !== null ? `Overall: ${overall}% (${totC}/${totA})` : 'No cards logged yet'}
                </span>
              );
            })()}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[
              { key: 'kana', label: 'Kana', levels: ['Hiragana', 'Katakana'] },
              { key: 'kanji', label: 'Kanji', levels: ['N5', 'N4', 'N3', 'N2', 'N1'] },
              { key: 'vocabulary', label: 'Vocabulary', levels: ['N5', 'N4', 'N3', 'N2', 'N1'] },
              { key: 'grammar', label: 'Grammar', levels: ['N5', 'N4', 'N3', 'N2', 'N1'] },
              { key: 'comprehension', label: 'Reading', levels: ['N5', 'N4', 'N3', 'N2', 'N1'] },
              { key: 'listening', label: 'Listening', levels: ['N5', 'N4', 'N3', 'N2', 'N1'] },
            ].map((sec) => {
              const catMap = gStats[sec.key] || {};
              const secTotal = sec.levels.reduce((acc, l) => acc + (catMap[l]?.attempts || 0), 0);
              return (
                <div key={sec.key} className="rounded-xl border border-[var(--strong-border)] bg-[var(--card-bg)] dark:bg-[#262626] p-4 space-y-2.5">
                  <div className="flex items-center justify-between border-b border-[var(--strong-border)]/60 pb-2">
                    <span className="text-sm font-bold text-[var(--foreground)] dark:text-white">{sec.label}</span>
                    <span className="text-[11px] font-mono text-[var(--muted-text)]">{secTotal} {secTotal === 1 ? 'card' : 'cards'}</span>
                  </div>
                  <div className="space-y-1">
                    {sec.levels.map((lvl) => {
                      const row = catMap[lvl];
                      return (
                        <div key={lvl} className="flex items-center justify-between text-xs font-mono">
                          <span className="text-[var(--muted-text)]">{lvl}</span>
                          {row && row.attempts > 0 ? (
                            <span className="text-[var(--foreground)] dark:text-white">{row.correct}/{row.attempts} ({row.accuracy}%)</span>
                          ) : (
                            <span className="text-[var(--muted-text)] opacity-60">0/0 (—)</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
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

      <header className="pb-6 sm:pb-8 border-b border-[var(--strong-border)] flex flex-col sm:flex-row justify-between items-start sm:items-end gap-5 sm:gap-6">
        <div>
          <h1 className="text-2xl sm:text-4xl font-semibold tracking-tight text-white mb-2">{t('Identity & Settings')}</h1>
          <p className="text-sm sm:text-[16.5px] text-white/50">
            {t('Manage your public identity, account credentials, and visibility preferences.')}
          </p>
        </div>

        <div className="w-full sm:w-auto flex items-center justify-around sm:justify-end gap-6 sm:gap-8 bg-[var(--surface)] border border-[var(--strong-border)] px-4 sm:px-6 py-3 rounded-2xl shadow-lg">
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
            <h2 className="text-[22px] font-bold text-white mb-1">{t('Public Profile & Avatar')}</h2>
            <p className="text-[16px] text-white/50">
              {t('Update your photo and display name across leaderboards and social hub.')}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-6">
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
                  {t('Username')}
                </label>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3">
                  <div className="relative flex-1">
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9_.]/g, '').slice(0, 20))}
                      placeholder="Enter unique username"
                      className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-2.5 text-sm sm:text-[15px] font-medium text-white focus:outline-none focus:border-[var(--divider)] transition-colors placeholder:text-white/30"
                    />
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
                  {t('Account Status:')} <strong className="text-[var(--foreground)]">{t('Active Member')}</strong>
                </span>
                {message && (
                  <span
                    className={`font-medium ${
                      typeof message === 'string' &&
                      (message.startsWith('Security check:') || message.startsWith('Could not') || message.startsWith('Display name must'))
                        ? 'text-[var(--danger-text)]'
                        : 'text-[var(--foreground)]'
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
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[22px] font-bold text-white mb-1">{t('Current Progression')}</h2>
              <p className="text-[16px] text-white/50">{t('Your active XP milestones and level target.')}</p>
            </div>
            <JlptRankBadge rank={profile?.jlpt_rank} />
          </div>

          <div className="space-y-5">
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

            {badgeStatus?.progress && (
              <div className="pt-4 border-t border-[var(--strong-border)] space-y-2">
                <div className="text-[11px] uppercase tracking-widest text-white/50 font-semibold">
                  JLPT Badge Progress
                </div>
                <div className="flex flex-wrap gap-2">
                  {['N5', 'N4', 'N3', 'N2', 'N1'].map((lvl) => {
                    const p = badgeStatus.progress[lvl] || {};
                    return (
                      <span
                        key={lvl}
                        className="px-2.5 py-1 rounded-lg border border-[var(--strong-border)] bg-[var(--card-bg)] dark:bg-[#262626] text-[11px] font-mono text-[var(--foreground)] dark:text-white"
                      >
                        {lvl}:{' '}
                        {p.badge_earned
                          ? p.badge_serial
                            ? `#${p.badge_serial}/${p.total_earners || p.badge_serial}`
                            : 'EARNED'
                          : `${p.consecutive_passes || 0}/${p.required_passes || (lvl === 'N1' ? 3 : 2)}`}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Private Owner-Only Study Breakdown */}
      <div className="mb-8 bg-[var(--surface)] border border-[var(--strong-border)] rounded-2xl p-6 sm:p-8 shadow-xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold text-[var(--foreground)] dark:text-white">
              Study Breakdown
            </h2>
            <p className="text-xs text-[var(--muted-text)]">
              Private — only visible to you. Shows cards attempted, correct, and accuracy by section and level.
            </p>
          </div>
          {(() => {
            let totA = 0;
            let totC = 0;
            Object.values(studyStats).forEach((lvls) =>
              Object.values(lvls || {}).forEach((v) => {
                totA += v.attempts || 0;
                totC += v.correct || 0;
              })
            );
            const overall = totA > 0 ? Math.round((totC * 1000) / totA) / 10 : null;
            return (
              <span className="px-3 py-1 rounded-full border border-[var(--strong-border)] bg-[var(--card-bg)] dark:bg-[#262626] text-xs font-mono font-semibold text-[var(--foreground)] dark:text-white">
                {overall !== null ? `Overall: ${overall}% (${totC}/${totA})` : 'No cards logged yet'}
              </span>
            );
          })()}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[
            { key: 'kana', label: 'Kana', levels: ['Hiragana', 'Katakana'] },
            { key: 'kanji', label: 'Kanji', levels: ['N5', 'N4', 'N3', 'N2', 'N1'] },
            { key: 'vocabulary', label: 'Vocabulary', levels: ['N5', 'N4', 'N3', 'N2', 'N1'] },
            { key: 'grammar', label: 'Grammar', levels: ['N5', 'N4', 'N3', 'N2', 'N1'] },
            { key: 'comprehension', label: 'Reading', levels: ['N5', 'N4', 'N3', 'N2', 'N1'] },
            { key: 'listening', label: 'Listening', levels: ['N5', 'N4', 'N3', 'N2', 'N1'] },
          ].map((sec) => {
            const catMap = studyStats[sec.key] || {};
            const secTotal = sec.levels.reduce((acc, l) => acc + (catMap[l]?.attempts || 0), 0);
            return (
              <div
                key={sec.key}
                className="rounded-xl border border-[var(--strong-border)] bg-[var(--card-bg)] dark:bg-[#262626] p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between border-b border-[var(--strong-border)]/60 pb-2">
                  <span className="text-sm font-bold text-[var(--foreground)] dark:text-white">{sec.label}</span>
                  <span className="text-[11px] font-mono text-[var(--muted-text)]">
                    {secTotal} {secTotal === 1 ? 'card' : 'cards'}
                  </span>
                </div>
                <div className="space-y-1">
                  {sec.levels.map((lvl) => {
                    const row = catMap[lvl];
                    return (
                      <div key={lvl} className="flex items-center justify-between text-xs font-mono">
                        <span className="text-[var(--muted-text)]">{lvl}</span>
                        {row && row.attempts > 0 ? (
                          <span className="text-[var(--foreground)] dark:text-white">
                            {row.correct}/{row.attempts} ({row.accuracy}%)
                          </span>
                        ) : (
                          <span className="text-[var(--muted-text)] opacity-60">0/0 (—)</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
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

      <GdprAccountSection
        session={session}
        hasPassword={hasPassword}
        pendingDeleteToken={pendingDeleteToken}
        setPendingDeleteToken={setPendingDeleteToken}
        showDeleteConfirmModal={showDeleteConfirmModal}
        setShowDeleteConfirmModal={setShowDeleteConfirmModal}
        t={t}
      />
    </div>
  );
}
