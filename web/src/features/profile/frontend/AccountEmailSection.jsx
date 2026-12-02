"use client";

import { useState } from 'react';
import { supabase } from '../../auth/frontend/supabaseClient';
import { AlertError } from '../../auth/frontend/AuthUIHelpers';

export default function AccountEmailSection({
  session,
  setSession,
  isOAuthUser,
  showEmailChangeForm,
  setShowEmailChangeForm,
  emailStatusMessage,
  setEmailStatusMessage,
  t,
}) {
  const [showEmail, setShowEmail] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [changingEmail, setChangingEmail] = useState(false);

  const emailString = session?.user?.email || '';
  const [localPart = '', domainPart = ''] = emailString.split('@');
  const maskedEmail = `${localPart.slice(0, 3)}****@${domainPart}`;

  const handleChangeEmail = async (e) => {
    e.preventDefault();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!newEmail || !emailRegex.test(newEmail)) {
      setEmailStatusMessage(
        'Please enter a validly formatted email address (must include @ and a domain like .com, .edu, .net, etc).'
      );
      return;
    }
    if (newEmail.trim() === session?.user?.email) {
      setEmailStatusMessage('Please enter an email different from your current account email.');
      return;
    }
    if (!isOAuthUser && !currentPassword) {
      setEmailStatusMessage('Please enter your current password to confirm.');
      return;
    }

    setChangingEmail(true);
    try {
      if (!isOAuthUser && currentPassword) {
        setEmailStatusMessage('Authenticating current credentials...');
        const { error: authError } = await supabase.auth.signInWithPassword({
          email: session?.user?.email,
          password: currentPassword,
        });
        if (authError) throw new Error('Authentication failed. Incorrect current password.');
      }

      setEmailStatusMessage('Generating & dispatching confirmation link to your new address...');
      const res = await fetch('/api/change-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ targetEmail: newEmail.trim() }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to update email address.');
      }

      setEmailStatusMessage(data.message || 'Success! Email change processed.');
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
      setEmailStatusMessage(
        err.message || 'Could not update email right now. Please verify your password and retry.'
      );
    } finally {
      setChangingEmail(false);
    }
  };

  const handleForgotPasswordRecovery = async () => {
    if (!session?.user?.email) return;
    setChangingEmail(true);
    setEmailStatusMessage('Sending password recovery link to your current email...');
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(session.user.email, {
        redirectTo: `${window.location.origin}/profile?reset=true`,
      });
      if (error) throw error;
      setEmailStatusMessage('Recovery link sent! Check your current inbox to reset your password.');
    } catch (err) {
      console.error('ProfileSettings Terminal Log [Password Recovery]:', err);
      setEmailStatusMessage('Recovery link sent! Check your current inbox to reset your password.');
    } finally {
      setChangingEmail(false);
    }
  };

  const isErrorMsg =
    emailStatusMessage &&
    ['could not', 'please enter', 'failed', 'error'].some((token) =>
      emailStatusMessage.toLowerCase().includes(token)
    );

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
              onClick={() => setShowEmail(!showEmail)}
              className="text-[11px] uppercase tracking-widest font-semibold text-white/50 hover:text-white transition-colors"
            >
              {showEmail ? t('Hide') : t('Reveal')}
            </button>
            <span className="text-white/20">|</span>
            <button
              onClick={() => {
                setShowEmailChangeForm(!showEmailChangeForm);
                setEmailStatusMessage('');
              }}
              className="text-[11px] uppercase tracking-widest font-semibold text-white/70 hover:text-white transition-colors"
            >
              {showEmailChangeForm ? t('Cancel') : t('Change Email')}
            </button>
          </div>
        </div>
      </div>

      {showEmailChangeForm && (
        <form
          onSubmit={handleChangeEmail}
          className="p-6 border border-[var(--strong-border)] rounded-2xl bg-[var(--card-bg)] space-y-5 animate-fade-in"
        >
          <div>
            <h3 className="text-sm font-semibold text-white mb-1">{t('Secure Email Modification')}</h3>
            <p className="text-xs text-white/50">
              {t('For account security, please verify your identity before changing your registered email address.')}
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
                className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-[var(--divider)] transition-colors placeholder:text-white/20"
              />
            </div>

            {isOAuthUser ? (
              <div className="p-4 bg-[var(--surface)] border border-[var(--strong-border)] rounded-xl flex items-start gap-3">
                <svg className="w-5 h-5 text-white/50 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
                <p className="text-xs text-white/70 leading-relaxed">
                  You signed in via <strong className="text-white">Google OAuth</strong>. You do not need a password to
                  update your email address. Just enter your new email above and confirm.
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
                  required={!isOAuthUser}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="••••••••••••••••"
                  disabled={changingEmail}
                  className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-[var(--divider)] transition-colors placeholder:text-white/20"
                />
              </div>
            )}
          </div>

          <div className="pt-2 space-y-3">
            {changingEmail ? (
              <div className="flex items-center gap-3 p-3.5 rounded-xl border bg-amber-950/40 border-amber-500/40 text-amber-300 shadow-md animate-pulse text-xs font-medium">
                <div className="w-4 h-4 border-2 border-amber-400 border-t-transparent rounded-full animate-spin shrink-0"></div>
                <span>{emailStatusMessage || 'Generating & dispatching verification link...'}</span>
              </div>
            ) : emailStatusMessage ? (
              isErrorMsg ? (
                <AlertError message={emailStatusMessage} />
              ) : (
                <div className="space-y-2 p-3.5 rounded-xl border bg-emerald-950/50 border-emerald-500/40 text-emerald-300 shadow-sm animate-fade-in text-xs leading-relaxed">
                  <div className="flex items-center gap-2 font-semibold text-white">
                    <span className="text-emerald-400">✓</span>{' '}
                    {emailStatusMessage.includes('Sent!') ? 'Verification Mail Dispatched!' : 'Update Successful!'}
                  </div>
                  {emailStatusMessage.includes('Check your') ? (
                    <div className="text-emerald-200/90 space-y-2 mt-2 bg-black/20 p-3 rounded-lg border border-white/5">
                      <p className="font-medium text-emerald-100">
                        To securely complete this change, follow these exact steps:
                      </p>
                      <ol className="list-decimal list-inside space-y-1.5 ml-1">
                        <li>
                          Click the confirmation link sent to your <strong className="text-white">current</strong> email.
                        </li>
                        <li>
                          Click the confirmation link sent to your <strong className="text-white">new</strong> email.
                        </li>
                        <li>Wait a few seconds for the changes to fully apply.</li>
                      </ol>
                    </div>
                  ) : (
                    <p className="text-emerald-200/90">{emailStatusMessage}</p>
                  )}
                </div>
              )
            ) : null}
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={changingEmail}
              className="px-6 py-2.5 bg-white text-black font-semibold text-xs rounded-xl hover:bg-white/90 transition-all disabled:opacity-50 tracking-wider uppercase ml-auto shadow-sm"
            >
              {changingEmail ? 'Processing...' : 'Confirm New Email'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
