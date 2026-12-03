"use client";

import { useState } from 'react';
import { supabase } from '../../auth/frontend/supabaseClient';
import { AlertError } from '../../auth/frontend/AuthUIHelpers';

export default function AccountEmailSection({
  session,
  setSession,
  isOAuthUser,
  hasPassword,
  showEmailChangeForm,
  setShowEmailChangeForm,
  emailStatusMessage,
  setEmailStatusMessage,
  emailStatusType = 'idle',
  setEmailStatusType,
  restoredPendingEmail = '',
  t,
}) {
  const [showEmail, setShowEmail] = useState(false);
  const [newEmail, setNewEmail] = useState(restoredPendingEmail || '');
  const [prevRestoredEmail, setPrevRestoredEmail] = useState(restoredPendingEmail || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [changingEmail, setChangingEmail] = useState(false);

  const requiresPassword = hasPassword !== undefined ? hasPassword : !isOAuthUser;
  const pendingNewEmail = session?.user?.new_email || '';

  if (restoredPendingEmail && restoredPendingEmail !== prevRestoredEmail) {
    setPrevRestoredEmail(restoredPendingEmail);
    setNewEmail(restoredPendingEmail);
  }

  const setStatus = (msg, type) => {
    setEmailStatusMessage(msg);
    if (setEmailStatusType) setEmailStatusType(type);
  };

  const handleChangeEmail = async (e) => {
    e.preventDefault();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const trimmedEmail = newEmail.trim();
    if (!trimmedEmail || !emailRegex.test(trimmedEmail)) {
      setStatus(
        'Please enter a validly formatted email address (must include @ and a domain like .com, .edu, .net, etc).',
        'error'
      );
      return;
    }
    if (trimmedEmail.toLowerCase() === String(session?.user?.email || '').toLowerCase()) {
      setStatus('Please enter an email different from your current account email.', 'error');
      return;
    }
    if (requiresPassword && !currentPassword) {
      setStatus('Please enter your current password to confirm.', 'error');
      return;
    }

    setChangingEmail(true);
    setStatus('Verifying credentials & dispatching confirmation links...', 'loading');
    try {
      const res = await fetch('/api/change-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          targetEmail: trimmedEmail,
          ...(requiresPassword && currentPassword ? { currentPassword } : {}),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        if (data?.requiresReauth && !requiresPassword) {
          try {
            sessionStorage.setItem('otakufy_pending_email_change', trimmedEmail);
          } catch {}
          setStatus(
            'For security, please re-authenticate with Google (last interactive login was over 15 minutes ago) before changing your email.',
            'reauth_required'
          );
          return;
        }
        throw new Error(data.error || 'Failed to update email address.');
      }

      setStatus(
        data.message ||
          `Verification Mail Sent! Confirmation links dispatched to both ${session?.user?.email} and ${trimmedEmail}.`,
        'success'
      );
      setNewEmail('');
      setCurrentPassword('');

      const { data: { session: updatedSession } } = await supabase.auth.refreshSession();
      if (updatedSession) {
        setSession(updatedSession);
      } else {
        const { data: { session: latestSession } } = await supabase.auth.getSession();
        if (latestSession) setSession(latestSession);
      }
    } catch (err) {
      console.log('ProfileSettings [Change Email Error]:', err.message);
      setStatus(
        err.message || 'Could not update email right now. Please verify your credentials and retry.',
        'error'
      );
    } finally {
      setChangingEmail(false);
    }
  };

  const handleGoogleReauthForEmail = async () => {
    try {
      if (newEmail.trim()) {
        sessionStorage.setItem('otakufy_pending_email_change', newEmail.trim());
      }
    } catch {}
    await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/profile?reauth_email=true`,
        queryParams: { prompt: 'login' },
      },
    });
  };

  const handleForgotPasswordRecovery = async () => {
    if (!session?.user?.email) return;
    setChangingEmail(true);
    setStatus('Sending password recovery link to your current email...', 'loading');
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(session.user.email, {
        redirectTo: `${window.location.origin}/profile?reset=true`,
      });
      if (error) throw error;
      setStatus('Recovery link sent! Check your current inbox to reset your password.', 'success');
    } catch (err) {
      console.error('ProfileSettings Terminal Log [Password Recovery]:', err);
      setStatus('Recovery link sent! Check your current inbox to reset your password.', 'success');
    } finally {
      setChangingEmail(false);
    }
  };

  const emailString = session?.user?.email || '';
  const [localPart = '', domainPart = ''] = emailString.split('@');
  const maskedEmail = `${localPart.slice(0, 3)}****@${domainPart}`;

  return (
    <div className="bg-[var(--surface)] border border-[var(--strong-border)] rounded-2xl p-6 sm:p-8 shadow-xl space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-3 text-white mb-1">
            {t('Account Email')}
            <span className="text-[10px] bg-[var(--surface-hover)] text-white/70 border border-[var(--strong-border)] px-2.5 py-0.5 rounded-full font-semibold uppercase tracking-widest">
              {t('Private')}
            </span>
          </h2>
          <p className="text-[13px] text-white/50">{t('The primary email associated with your authentication.')}</p>
        </div>

        <div className="flex items-center gap-4 bg-[var(--card-bg)] border border-[var(--card-border)] px-5 py-2.5 rounded-xl w-full sm:w-auto justify-between sm:justify-start">
          <span className="font-mono font-medium text-sm text-white">{showEmail ? emailString : maskedEmail}</span>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setShowEmail(!showEmail)}
              className="text-[11px] uppercase tracking-widest font-semibold text-white/50 hover:text-white transition-colors"
            >
              {showEmail ? t('Hide') : t('Reveal')}
            </button>
            <span className="text-white/20">|</span>
            <button
              type="button"
              onClick={() => {
                setShowEmailChangeForm(!showEmailChangeForm);
                setStatus('', 'idle');
              }}
              className="text-[11px] uppercase tracking-widest font-semibold text-white/70 hover:text-white transition-colors"
            >
              {showEmailChangeForm ? t('Cancel') : t('Change Email')}
            </button>
          </div>
        </div>
      </div>

      {pendingNewEmail && (
        <div className="p-4 rounded-xl border border-[var(--strong-border)] bg-[var(--card-bg)] text-xs space-y-2">
          <p className="font-semibold text-[var(--status-active-text)]">
            {t('Pending 2-Step Email Verification:')} <span className="font-mono">{pendingNewEmail}</span>
          </p>
          <p className="text-white/70">
            {t('To complete this change, click the confirmation links sent to BOTH your current inbox and your new inbox.')}
          </p>
        </div>
      )}

      {showEmailChangeForm && (
        <form
          onSubmit={handleChangeEmail}
          noValidate
          className="p-6 border border-[var(--strong-border)] rounded-2xl bg-[var(--card-bg)] space-y-5 animate-fade-in"
        >
          <div>
            <h3 className="text-sm font-semibold text-white mb-1">{t('Secure Email Modification')}</h3>
            <p className="text-xs text-white/50">
              {t('For 2-factor security, we verify your identity and send confirmation links to both your current and new email addresses.')}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-white/50 mb-1.5">
                {t('New Email Address')}
              </label>
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="enter.new.email@domain.com"
                disabled={changingEmail}
                className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-[var(--divider)] transition-colors placeholder:text-white/30"
              />
            </div>

            {!requiresPassword ? (
              <div className="p-4 bg-[var(--surface)] border border-[var(--strong-border)] rounded-xl flex items-start gap-3">
                <svg className="w-5 h-5 text-white/60 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
                <p className="text-xs text-white/75 leading-relaxed">
                  You signed in via <strong className="text-white">Google OAuth</strong>. Enter your new email and
                  confirm links sent to both your current and new inboxes. (Your linked Google login stays tied to your
                  Google account.)
                </p>
              </div>
            ) : (
              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-white/50">
                    {t('Current Password')}
                  </label>
                  <button
                    type="button"
                    onClick={handleForgotPasswordRecovery}
                    disabled={changingEmail}
                    className="text-[11px] text-white/50 hover:text-white transition-colors"
                  >
                    {t('Forgot Password?')}
                  </button>
                </div>
                <input
                  type="password"
                  required={requiresPassword}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="••••••••••••••••"
                  disabled={changingEmail}
                  className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-[var(--divider)] transition-colors placeholder:text-white/30"
                />
              </div>
            )}
          </div>

          <div className="pt-2 space-y-3">
            {changingEmail ? (
              <div className="flex items-center gap-3 p-3.5 rounded-xl border border-[var(--strong-border)] bg-[var(--surface)] text-white text-xs font-medium animate-pulse">
                <div className="w-4 h-4 border-2 border-[var(--theme-color)] border-t-transparent rounded-full animate-spin shrink-0"></div>
                <span>{emailStatusMessage || 'Generating & dispatching verification links...'}</span>
              </div>
            ) : emailStatusMessage ? (
              emailStatusType === 'error' ? (
                <AlertError message={emailStatusMessage} />
              ) : emailStatusType === 'reauth_required' ? (
                <div className="space-y-3 p-4 rounded-xl border border-[var(--danger-btn-border)] bg-[var(--danger-btn-bg)] text-xs">
                  <p className="font-medium text-[var(--danger-text)]">{emailStatusMessage}</p>
                  <button
                    type="button"
                    onClick={handleGoogleReauthForEmail}
                    className="px-4 py-2 rounded-xl bg-white text-black font-semibold text-xs uppercase tracking-wider hover:bg-white/90 transition-colors cursor-pointer"
                  >
                    {t('Re-authenticate with Google')}
                  </button>
                </div>
              ) : (
                <div className="space-y-2 p-3.5 rounded-xl border border-[var(--strong-border)] bg-[var(--surface)] shadow-sm animate-fade-in text-xs leading-relaxed">
                  <div className="flex items-center gap-2 font-semibold text-[var(--status-active-text)]">
                    <span>✓</span>{' '}
                    {emailStatusMessage.includes('Sent!') ? 'Verification Mail Dispatched!' : 'Status Updated'}
                  </div>
                  {emailStatusMessage.includes('BOTH') || emailStatusMessage.includes('Check your') ? (
                    <div className="text-white/80 space-y-2 mt-2 bg-[var(--card-bg)] p-3 rounded-lg border border-[var(--card-border)]">
                      <p className="font-medium text-white">
                        To securely complete this 2-factor change, follow these exact steps:
                      </p>
                      <ol className="list-decimal list-inside space-y-1.5 ml-1">
                        <li>
                          Click the confirmation link sent to your <strong className="text-white">current</strong> email.
                        </li>
                        <li>
                          Click the confirmation link sent to your <strong className="text-white">new</strong> email.
                        </li>
                        <li>Your primary email updates only after both inboxes are confirmed.</li>
                      </ol>
                    </div>
                  ) : (
                    <p className="text-white/80">{emailStatusMessage}</p>
                  )}
                </div>
              )
            ) : null}
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={changingEmail}
              className="px-6 py-2.5 bg-white text-black font-semibold text-xs rounded-xl hover:bg-white/90 transition-all disabled:opacity-50 tracking-wider uppercase ml-auto shadow-sm cursor-pointer"
            >
              {changingEmail ? 'Processing...' : 'Confirm New Email'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
