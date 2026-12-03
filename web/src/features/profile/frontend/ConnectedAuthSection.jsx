"use client";

import { useState } from 'react';
import { supabase } from '../../auth/frontend/supabaseClient';
import { AlertError } from '../../auth/frontend/AuthUIHelpers';
import PasswordChecklist, { isPasswordValid } from '../../auth/frontend/PasswordChecklist';

function maskEmail(email) {
  if (!email || !email.includes('@')) return 'Not set';
  const [localPart = '', domainPart = ''] = email.split('@');
  return `${localPart.slice(0, 3)}****@${domainPart}`;
}

export default function ConnectedAuthSection({
  session,
  setSession,
  identities = [],
  hasPassword = false,
  hasGoogle = false,
  showEmailChangeForm,
  setShowEmailChangeForm,
  emailStatusMessage,
  setEmailStatusMessage,
  emailStatusType = 'idle',
  setEmailStatusType,
  restoredPendingEmail = '',
  oauthCallbackError = '',
  secondarySuccessMessage = '',
  onPasswordSet,
  t,
}) {
  const [showPrimaryEmail, setShowPrimaryEmail] = useState(false);
  const [showSecondaryEmail, setShowSecondaryEmail] = useState(false);

  const [newEmail, setNewEmail] = useState(restoredPendingEmail || '');
  const [prevRestoredEmail, setPrevRestoredEmail] = useState(restoredPendingEmail || '');
  const [emailCurrentPassword, setEmailCurrentPassword] = useState('');
  const [changingEmail, setChangingEmail] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordFieldError, setPasswordFieldError] = useState('');
  const [showChangePasswordForm, setShowChangePasswordForm] = useState(false);

  const [busyAction, setBusyAction] = useState('');
  const [oauthPwdModalAction, setOauthPwdModalAction] = useState(null); // 'connect' | 'change' | 'remove' | null
  const [oauthModalPassword, setOauthModalPassword] = useState('');
  const [oauthModalError, setOauthModalError] = useState('');
  const [statusMessage, setStatusMessage] = useState(oauthCallbackError || secondarySuccessMessage || '');
  const [statusType, setStatusType] = useState(
    oauthCallbackError ? 'error' : secondarySuccessMessage ? 'success' : 'idle'
  );
  const [prevOAuthError, setPrevOAuthError] = useState(oauthCallbackError || '');
  const [prevSecondarySuccess, setPrevSecondarySuccess] = useState(secondarySuccessMessage || '');

  const primaryEmail = session?.user?.email || '';
  const pendingNewEmail = session?.user?.new_email || '';
  const googleIdentity = identities.find((i) => i.provider === 'google') || null;
  const googleEmail = googleIdentity?.identity_data?.email || '';

  const hasSecondaryGoogle = Boolean(hasGoogle && googleIdentity);

  if (restoredPendingEmail && restoredPendingEmail !== prevRestoredEmail) {
    setPrevRestoredEmail(restoredPendingEmail);
    setNewEmail(restoredPendingEmail);
  }

  if (oauthCallbackError && oauthCallbackError !== prevOAuthError) {
    setPrevOAuthError(oauthCallbackError);
    setStatusMessage(oauthCallbackError);
    setStatusType('error');
  }

  if (secondarySuccessMessage && secondarySuccessMessage !== prevSecondarySuccess) {
    setPrevSecondarySuccess(secondarySuccessMessage);
    setStatusMessage(secondarySuccessMessage);
    setStatusType('success');
  }

  const setEmailStatus = (msg, type) => {
    setEmailStatusMessage(msg);
    if (setEmailStatusType) setEmailStatusType(type);
  };

  const refreshLatestSession = async () => {
    const { data: { session: freshSession } } = await supabase.auth.refreshSession();
    if (freshSession) {
      setSession(freshSession);
      return freshSession;
    }
    const { data: { session: currentSession } } = await supabase.auth.getSession();
    if (currentSession) setSession(currentSession);
    return currentSession;
  };

  // --- Primary Email Change (2FA Dual-Inbox, Email + Password Primary) ---
  const handleChangeEmail = async (e) => {
    e.preventDefault();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const trimmedEmail = newEmail.trim();
    if (!trimmedEmail || !emailRegex.test(trimmedEmail)) {
      setEmailStatus(
        'Please enter a validly formatted email address (must include @ and a domain like .com, .edu, .net, etc).',
        'error'
      );
      return;
    }
    if (trimmedEmail.toLowerCase() === primaryEmail.toLowerCase()) {
      setEmailStatus('Please enter an email different from your current account email.', 'error');
      return;
    }
    if (!emailCurrentPassword) {
      setEmailStatus('Please enter your primary account password to confirm.', 'error');
      return;
    }

    setChangingEmail(true);
    setEmailStatus('Verifying credentials & dispatching confirmation links...', 'loading');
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
          currentPassword: emailCurrentPassword,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to update email address.');
      }

      setEmailStatus(
        data.message ||
          `Verification Mail Sent! Confirmation links dispatched to both ${primaryEmail} and ${trimmedEmail}.`,
        'success'
      );
      setNewEmail('');
      setEmailCurrentPassword('');
      await refreshLatestSession();
    } catch (err) {
      setEmailStatus(
        err?.message || 'Could not update email right now. Please verify your credentials and retry.',
        'error'
      );
    } finally {
      setChangingEmail(false);
    }
  };

  const handleForgotPasswordRecovery = async () => {
    if (!primaryEmail) return;
    setBusyAction('recovery');
    setStatusMessage('Sending password recovery link to your current email...');
    setStatusType('success');
    try {
      await supabase.auth.resetPasswordForEmail(primaryEmail, {
        redirectTo: `${window.location.origin}/profile?reset=true`,
      });
      setStatusMessage('Recovery link sent! Check your current inbox to reset your password.');
      setStatusType('success');
    } catch {
      setStatusMessage('Recovery link sent! Check your current inbox to reset your password.');
      setStatusType('success');
    } finally {
      setBusyAction('');
    }
  };

  // --- Password Set (1-time fallback) or Change (requires currentPassword) ---
  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    setStatusMessage('');
    setStatusType('idle');
    setPasswordFieldError('');

    if (hasPassword && !currentPassword) {
      setPasswordFieldError('Please enter your current password.');
      return;
    }
    if (!newPassword) {
      setPasswordFieldError('Please enter a new password.');
      return;
    }
    if (!isPasswordValid(newPassword)) {
      setPasswordFieldError(
        'Password must be at least 8 characters and include uppercase, lowercase, a number, and a symbol.'
      );
      return;
    }
    if (!confirmPassword) {
      setPasswordFieldError('Please confirm your new password.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordFieldError('Passwords do not match.');
      return;
    }
    if (hasPassword && currentPassword === newPassword) {
      setPasswordFieldError('New password must be different from your current password.');
      return;
    }

    try {
      setBusyAction('password');
      const res = await fetch('/api/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          newPassword,
          ...(hasPassword ? { currentPassword } : {}),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not update password right now.');
      }

      await refreshLatestSession();
      if (!hasPassword && onPasswordSet) onPasswordSet();
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowChangePasswordForm(false);
      setStatusMessage(
        hasPassword
          ? 'Password updated! Use your new password for email changes and account deletion.'
          : 'Password saved!'
      );
      setStatusType('success');
    } catch (err) {
      setStatusMessage(err?.message || 'Could not update password right now.');
      setStatusType('error');
    } finally {
      setBusyAction('');
    }
  };

  // --- Secondary Google OAuth (Password-Protected Connect / Change / Remove) ---
  const openOAuthPasswordModal = (action) => {
    setOauthPwdModalAction(action);
    setOauthModalPassword('');
    setOauthModalError('');
  };

  const executeConnectSecondaryGoogle = async () => {
    setStatusMessage('');
    setStatusType('idle');
    try {
      setBusyAction('secondary_oauth');
      if (googleIdentity) {
        const { error: unlinkErr } = await supabase.auth.unlinkIdentity(googleIdentity);
        if (unlinkErr) throw unlinkErr;
      }

      const { error: linkErr } = await supabase.auth.linkIdentity({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/profile?linked=secondary`,
          queryParams: { prompt: 'select_account' },
        },
      });
      if (linkErr) {
        await refreshLatestSession();
        throw linkErr;
      }
    } catch (err) {
      setStatusMessage(err?.message || 'Could not connect Google account.');
      setStatusType('error');
      setBusyAction('');
    }
  };

  const executeRemoveSecondaryGoogle = async () => {
    if (!googleIdentity) return;
    setStatusMessage('');
    setStatusType('idle');
    try {
      setBusyAction('remove_secondary');
      const { error: unlinkErr } = await supabase.auth.unlinkIdentity(googleIdentity);
      if (unlinkErr) throw unlinkErr;
      await refreshLatestSession();
      setStatusMessage('Secondary Google OAuth disconnected. Your Primary email & password remain active.');
      setStatusType('success');
    } catch (err) {
      setStatusMessage(err?.message || 'Could not disconnect Google account right now.');
      setStatusType('error');
    } finally {
      setBusyAction('');
    }
  };

  const handleConfirmOAuthPassword = async (e) => {
    e.preventDefault();
    setOauthModalError('');
    if (!oauthModalPassword) {
      setOauthModalError('Please enter your primary account password.');
      return;
    }

    const action = oauthPwdModalAction;
    try {
      setBusyAction('verify_oauth_pwd');
      const { error: pwdErr } = await supabase.auth.signInWithPassword({
        email: primaryEmail,
        password: oauthModalPassword,
      });
      if (pwdErr) {
        throw new Error('Incorrect password. Please try again.');
      }

      setOauthPwdModalAction(null);
      setOauthModalPassword('');

      if (action === 'remove') {
        await executeRemoveSecondaryGoogle();
      } else {
        await executeConnectSecondaryGoogle();
      }
    } catch (err) {
      setOauthModalError(err?.message || 'Could not verify password.');
      setBusyAction('');
    }
  };

  return (
    <div className="bg-[var(--surface)] border border-[var(--strong-border)] rounded-2xl p-6 sm:p-8 shadow-xl space-y-6">
      {/* Header */}
      <div>
        <h2 className="text-lg font-semibold flex flex-wrap items-center gap-3 text-white mb-1">
          {t('Account Security & Login Methods')}
          <span className="text-[10px] bg-[var(--surface-hover)] text-white/75 border border-[var(--strong-border)] px-2.5 py-0.5 rounded-full font-semibold uppercase tracking-widest">
            {t('Private · Only visible to you')}
          </span>
        </h2>
        <p className="text-[13px] text-white/50">
          {t('Primary login uses your email and password. You can optionally connect a standalone Google account as a secondary login.')}
        </p>
      </div>

      {/* 1. Primary Email Row (Email + Password) */}
      <div className="p-4 rounded-xl bg-[var(--card-bg)] border border-[var(--card-border)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-semibold text-white">
              {showPrimaryEmail ? primaryEmail : maskEmail(primaryEmail)}
            </span>
            <span className="text-[10px] uppercase tracking-widest font-semibold px-2 py-0.5 rounded-full border border-[var(--strong-border)] bg-[var(--surface)] text-[var(--status-active-text)]">
              {t('Primary')}
            </span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setShowPrimaryEmail(!showPrimaryEmail)}
              className="text-[11px] uppercase tracking-widest font-semibold text-white/50 hover:text-white transition-colors cursor-pointer"
            >
              {showPrimaryEmail ? t('Hide') : t('Reveal')}
            </button>
            <span className="text-white/20">|</span>
            <button
              type="button"
              onClick={() => {
                setShowEmailChangeForm(!showEmailChangeForm);
                setEmailStatus('', 'idle');
              }}
              className="text-[11px] uppercase tracking-widest font-semibold text-white/75 hover:text-white transition-colors cursor-pointer"
            >
              {showEmailChangeForm ? t('Cancel') : t('Change Email')}
            </button>
          </div>
        </div>

        {pendingNewEmail && (
          <div className="p-3.5 rounded-xl border border-[var(--strong-border)] bg-[var(--surface)] text-xs space-y-1.5">
            <p className="font-semibold text-[var(--status-active-text)]">
              {t('Pending 2-Step Email Verification:')} <span className="font-mono">{maskEmail(pendingNewEmail)}</span>
            </p>
            <p className="text-white/70">
              {t('Click the confirmation links sent to BOTH your current inbox and your new inbox to complete the switch.')}
            </p>
          </div>
        )}

        {showEmailChangeForm && (
          <form onSubmit={handleChangeEmail} noValidate className="pt-4 border-t border-[var(--card-border)] space-y-4">
            <p className="text-xs text-white/55">
              {t('2-Factor Email Change sends confirmation links to BOTH your current and new email addresses. Your old email stays active until both are confirmed.')}
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-white/50 mb-1.5">
                  {t('New Email Address')}
                </label>
                <input
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="enter.new.email@domain.com"
                  disabled={changingEmail}
                  className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none placeholder:text-white/30"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-white/50 mb-1.5">
                  {t('Primary Account Password')}
                </label>
                <input
                  type="password"
                  value={emailCurrentPassword}
                  onChange={(e) => setEmailCurrentPassword(e.target.value)}
                  placeholder="••••••••••••••••"
                  autoComplete="current-password"
                  disabled={changingEmail}
                  className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none placeholder:text-white/30"
                />
              </div>
            </div>

            {changingEmail ? (
              <div className="flex items-center gap-3 p-3.5 rounded-xl border border-[var(--strong-border)] bg-[var(--surface)] text-white text-xs font-medium animate-pulse">
                <div className="w-4 h-4 border-2 border-[var(--theme-color)] border-t-transparent rounded-full animate-spin shrink-0"></div>
                <span>{emailStatusMessage || 'Dispatching confirmation links...'}</span>
              </div>
            ) : emailStatusMessage ? (
              emailStatusType === 'error' ? (
                <AlertError message={emailStatusMessage} />
              ) : (
                <div className="p-3.5 rounded-xl border border-[var(--strong-border)] bg-[var(--surface)] text-xs space-y-1.5">
                  <div className="font-semibold text-[var(--status-active-text)]">✓ {t('Verification Mail Dispatched!')}</div>
                  <p className="text-white/80">{emailStatusMessage}</p>
                </div>
              )
            ) : null}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={changingEmail}
                className="px-5 py-2.5 bg-white text-black font-semibold text-xs rounded-xl hover:bg-white/90 transition-all disabled:opacity-50 tracking-wider uppercase shadow-sm cursor-pointer"
              >
                {changingEmail ? t('Processing...') : t('Confirm New Email')}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* 2. Standalone Secondary Google OAuth Section (No password required) */}
      <div className="p-4 rounded-xl bg-[var(--card-bg)] border border-[var(--card-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm font-semibold text-white">
            {hasSecondaryGoogle
              ? showSecondaryEmail
                ? googleEmail
                : maskEmail(googleEmail)
              : t('No Secondary Google Linked')}
          </span>
          <span className="text-[10px] uppercase tracking-widest font-semibold px-2 py-0.5 rounded-full border border-[var(--strong-border)] bg-[var(--surface)] text-white/75">
            {t('Secondary · Google OAuth')}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {hasSecondaryGoogle ? (
            <>
              <button
                type="button"
                onClick={() => setShowSecondaryEmail(!showSecondaryEmail)}
                className="text-[11px] uppercase tracking-widest font-semibold text-white/50 hover:text-white transition-colors cursor-pointer mr-1"
              >
                {showSecondaryEmail ? t('Hide') : t('Reveal')}
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => openOAuthPasswordModal('change')}
                className="px-3.5 py-2 rounded-xl bg-white text-black text-xs font-semibold uppercase tracking-wider hover:bg-white/90 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {busyAction === 'secondary_oauth' ? t('Opening Google...') : t('Change')}
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => openOAuthPasswordModal('remove')}
                className="px-3.5 py-2 rounded-xl bg-[var(--danger-btn-bg)] hover:bg-[var(--danger-btn-bg-hover)] border border-[var(--danger-btn-border)] text-xs font-semibold uppercase tracking-wider text-[var(--danger-btn-text)] transition-colors disabled:opacity-50 cursor-pointer"
              >
                {busyAction === 'remove_secondary' ? t('Removing...') : t('Remove')}
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => openOAuthPasswordModal('connect')}
              className="px-4 py-2 rounded-xl bg-white text-black text-xs font-semibold uppercase tracking-wider hover:bg-white/90 transition-colors disabled:opacity-50 cursor-pointer"
            >
              {busyAction === 'secondary_oauth' ? t('Opening Google...') : t('Connect Google')}
            </button>
          )}
        </div>
      </div>

      {/* 3. Password Block (Below Secondary Google OAuth) */}
      <div className="p-4 rounded-xl bg-[var(--card-bg)] border border-[var(--card-border)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="text-sm font-semibold text-white">
              {hasPassword ? t('Account Password') : t('Set Password')}
            </span>
            <p className="text-xs text-white/50 mt-0.5">
              {hasPassword
                ? t('Password is set. Used for primary email login, changing your email, and deletion.')
                : t('Set a primary password for your account email.')}
            </p>
          </div>
          {hasPassword && (
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => {
                setShowChangePasswordForm(!showChangePasswordForm);
                setPasswordFieldError('');
              }}
              className="px-3.5 py-2 rounded-xl bg-white text-black text-xs font-semibold uppercase tracking-wider hover:bg-white/90 transition-colors disabled:opacity-50 cursor-pointer shrink-0"
            >
              {showChangePasswordForm ? t('Cancel') : t('Change Password')}
            </button>
          )}
        </div>

        {(!hasPassword || showChangePasswordForm) && (
          <form onSubmit={handlePasswordSubmit} noValidate className="space-y-3 pt-3 border-t border-[var(--card-border)]">
            {hasPassword && (
              <div className="flex items-center justify-between">
                <span className="text-xs text-white/60">{t('Enter your current password and choose a new password.')}</span>
                <button
                  type="button"
                  onClick={handleForgotPasswordRecovery}
                  disabled={Boolean(busyAction)}
                  className="text-[11px] text-white/60 hover:text-white transition-colors shrink-0 cursor-pointer"
                >
                  {t('Forgot Password?')}
                </button>
              </div>
            )}

            <div className={`grid grid-cols-1 ${hasPassword ? 'md:grid-cols-3' : 'sm:grid-cols-2'} gap-2.5`}>
              {hasPassword && (
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => {
                    setCurrentPassword(e.target.value);
                    if (passwordFieldError) setPasswordFieldError('');
                  }}
                  placeholder="Current password"
                  autoComplete="current-password"
                  disabled={Boolean(busyAction)}
                  className="bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-3 py-2 text-xs text-white focus:outline-none placeholder:text-white/30"
                />
              )}
              <input
                type="password"
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  if (passwordFieldError) setPasswordFieldError('');
                }}
                placeholder="New password (8+ chars)"
                autoComplete="new-password"
                disabled={Boolean(busyAction)}
                className="bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-3 py-2 text-xs text-white focus:outline-none placeholder:text-white/30"
              />
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (passwordFieldError) setPasswordFieldError('');
                }}
                placeholder="Confirm new password"
                autoComplete="new-password"
                disabled={Boolean(busyAction)}
                className="bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-3 py-2 text-xs text-white focus:outline-none placeholder:text-white/30"
              />
            </div>

            <PasswordChecklist password={newPassword} />

            {passwordFieldError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3 rounded-xl bg-[var(--danger-btn-bg)] border border-[var(--danger-btn-border)] text-[var(--danger-text)] text-xs font-medium shadow-sm animate-fade-in"
              >
                <svg className="w-4 h-4 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                <span>{passwordFieldError}</span>
              </div>
            )}

            <div>
              <button
                type="submit"
                disabled={Boolean(busyAction)}
                className="px-4 py-2 rounded-xl bg-white text-black text-xs font-semibold uppercase tracking-wider hover:bg-white/90 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {busyAction === 'password'
                  ? t('Saving...')
                  : hasPassword
                    ? t('Update Password')
                    : t('Set Password')}
              </button>
            </div>
          </form>
        )}
      </div>

      {statusMessage && (
        <p
          className={`text-xs font-medium ${
            statusType === 'success' ? 'text-[var(--status-active-text)]' : 'text-[var(--danger-text)]'
          }`}
        >
          {statusMessage}
        </p>
      )}

      {oauthPwdModalAction && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
        >
          <form
            onSubmit={handleConfirmOAuthPassword}
            noValidate
            className="w-full max-w-md rounded-2xl bg-[var(--surface)] border border-[var(--strong-border)] p-6 shadow-2xl space-y-4"
          >
            <h3 className="text-base font-bold text-white">
              {oauthPwdModalAction === 'remove'
                ? t('Disconnect Google OAuth')
                : oauthPwdModalAction === 'change'
                  ? t('Change Secondary Google OAuth')
                  : t('Connect Secondary Google OAuth')}
            </h3>
            <p className="text-xs text-white/70 leading-relaxed">
              {oauthPwdModalAction === 'remove'
                ? t('Enter your primary account password to disconnect your secondary Google login.')
                : t('Enter your primary account password to verify before opening Google OAuth.')}
            </p>
            <input
              type="password"
              value={oauthModalPassword}
              onChange={(e) => {
                setOauthModalPassword(e.target.value);
                if (oauthModalError) setOauthModalError('');
              }}
              placeholder="Primary account password"
              autoComplete="current-password"
              disabled={Boolean(busyAction)}
              className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none placeholder:text-white/30"
            />
            {oauthModalError && (
              <p className="text-xs font-medium text-[var(--danger-text)]">{oauthModalError}</p>
            )}
            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => {
                  setOauthPwdModalAction(null);
                  setOauthModalPassword('');
                  setOauthModalError('');
                }}
                className="px-4 py-2 rounded-xl border border-[var(--strong-border)] text-xs font-semibold text-white/80 hover:text-white transition-colors cursor-pointer"
              >
                {t('Cancel')}
              </button>
              <button
                type="submit"
                disabled={Boolean(busyAction)}
                className={`px-4 py-2 rounded-xl text-xs font-semibold uppercase tracking-wider transition-colors disabled:opacity-50 cursor-pointer ${
                  oauthPwdModalAction === 'remove'
                    ? 'bg-[var(--danger-btn-bg)] hover:bg-[var(--danger-btn-bg-hover)] border border-[var(--danger-btn-border)] text-[var(--danger-btn-text)]'
                    : 'bg-white text-black hover:bg-white/90'
                }`}
              >
                {busyAction === 'verify_oauth_pwd'
                  ? t('Verifying...')
                  : oauthPwdModalAction === 'remove'
                    ? t('Confirm Removal')
                    : t('Continue to Google')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
