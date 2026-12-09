"use client";

import { useState, useEffect, useRef } from 'react';
import Script from 'next/script';
import Link from 'next/link';
import { supabase } from './supabaseClient';
import PasswordChecklist, { isPasswordValid } from './PasswordChecklist';
import { useLanguage } from '@/context/LanguageContext';
import { EyeOpenIcon, EyeClosedIcon, GoogleIcon, AlertError, AlertSuccess } from './AuthUIHelpers';
import { isValidUsername } from '@/lib/sanitize';

export default function LoginForm() {
  const { t } = useLanguage();
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [regStatus, setRegStatus] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [authMode, setAuthMode] = useState('');
  const [gatewayTab, setGatewayTab] = useState('login'); // 'login' | 'register'
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [isRecoveryMode, setIsRecoveryMode] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileReady, setTurnstileReady] = useState(false);
  const turnstileContainerRef = useRef(null);
  const turnstileWidgetIdRef = useRef(null);
  const verifyingOAuthRef = useRef(false);
  const turnstileSiteKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim();

  useEffect(() => {
    if (!turnstileSiteKey || gatewayTab !== 'register' || isRecoveryMode || showForgotPassword) {
      return undefined;
    }
    if (!turnstileReady || typeof window === 'undefined' || !window.turnstile || !turnstileContainerRef.current) {
      return undefined;
    }
    if (turnstileWidgetIdRef.current !== null) {
      try {
        window.turnstile.remove(turnstileWidgetIdRef.current);
      } catch {}
      turnstileWidgetIdRef.current = null;
    }
    turnstileWidgetIdRef.current = window.turnstile.render(turnstileContainerRef.current, {
      sitekey: turnstileSiteKey,
      theme: 'dark',
      callback: (tok) => setTurnstileToken(tok || ''),
      'expired-callback': () => setTurnstileToken(''),
      'error-callback': () => setTurnstileToken(''),
    });
    return () => {
      if (turnstileWidgetIdRef.current !== null && window.turnstile) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current);
        } catch {}
        turnstileWidgetIdRef.current = null;
      }
    };
  }, [turnstileSiteKey, turnstileReady, gatewayTab, isRecoveryMode, showForgotPassword]);

  useEffect(() => {
    let cancelled = false;
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const hash = window.location.hash || '';
      if (params.get('reset') === 'true' || hash.includes('type=recovery')) {
        queueMicrotask(() => {
          if (!cancelled) {
            setIsRecoveryMode(true);
            setShowForgotPassword(false);
            setErrorMsg('');
            setMessage('');
          }
        });
      }
      let storedOAuthErr = '';
      try {
        storedOAuthErr = sessionStorage.getItem('otakufy_oauth_error') || '';
        if (storedOAuthErr) sessionStorage.removeItem('otakufy_oauth_error');
      } catch {}

      if (storedOAuthErr) {
        queueMicrotask(() => {
          if (!cancelled) {
            setErrorMsg(storedOAuthErr);
          }
        });
      }

      if (params.get('oauth_error') === 'unlinked') {
        const unlinkedMsg =
          storedOAuthErr ||
          'No Otakufy account is connected to this Google account. Please register with Email & Password first, then connect Google in your Profile.';
        queueMicrotask(() => {
          if (!cancelled) {
            setErrorMsg(unlinkedMsg);
          }
          if (window.history.replaceState) {
            window.history.replaceState({}, document.title, window.location.pathname);
          }
        });
      } else if (params.get('error_description') || params.get('error')) {
        const rawOAuthErr = params.get('error_description') || params.get('error') || '';
        const oauthProviderErr = rawOAuthErr.toLowerCase().includes('database error saving new user')
          ? 'No Otakufy account is connected to this Google account. Please register with Email & Password first, then connect Google in your Profile.'
          : rawOAuthErr;
        queueMicrotask(() => {
          if (!cancelled) {
            setErrorMsg(oauthProviderErr);
          }
          if (window.history.replaceState) {
            window.history.replaceState({}, document.title, window.location.pathname);
          }
        });
      }
      if (params.get('auth_error') === 'confirm_failed') {
        queueMicrotask(() => {
          if (!cancelled) {
            setErrorMsg('This verification link is invalid or has expired. Please request a new one.');
          }
          if (window.history.replaceState) {
            window.history.replaceState({}, document.title, window.location.pathname);
          }
        });
      }
    }

    const verifyOAuthLogin = async (sessionObj) => {
      if (cancelled || !sessionObj?.access_token) return;
      if (typeof window === 'undefined' || !window.location.search.includes('oauth_login=1')) return;
      if (verifyingOAuthRef.current) return;
      verifyingOAuthRef.current = true;

      setLoading(true);
      try {
        const res = await fetch('/api/auth/check-oauth-login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
            Authorization: `Bearer ${sessionObj.access_token}`,
          },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.allowed) {
          const msg =
            data?.error ||
            'No Otakufy account is connected to this Google account. Please register with Email & Password first, then connect Google in your Profile.';
          try {
            sessionStorage.setItem('otakufy_oauth_error', msg);
          } catch {}
          await supabase.auth.signOut();
          if (window.history.replaceState) {
            window.history.replaceState({}, document.title, window.location.pathname);
          }
          if (!cancelled) {
            setErrorMsg(msg);
            try {
              sessionStorage.removeItem('otakufy_oauth_error');
            } catch {}
          }
          return;
        }
        if (!cancelled) {
          setMessage('Login successful! Redirecting to your dashboard...');
          window.location.href = '/';
        }
      } catch {
        const fallbackMsg = 'Could not verify Google login right now. Please try again.';
        try {
          sessionStorage.setItem('otakufy_oauth_error', fallbackMsg);
        } catch {}
        await supabase.auth.signOut();
        if (!cancelled) {
          setErrorMsg(fallbackMsg);
          try {
            sessionStorage.removeItem('otakufy_oauth_error');
          } catch {}
        }
      } finally {
        verifyingOAuthRef.current = false;
        if (!cancelled) setLoading(false);
      }
    };

    const handleVerifiedSessionRedirect = (sessionObj) => {
      if (cancelled || !sessionObj?.user) return;
      if (typeof window === 'undefined') return;
      const search = window.location.search;
      const hash = window.location.hash || '';
      if (
        search.includes('oauth_login=1') ||
        search.includes('reset=true') ||
        search.includes('oauth_error=') ||
        search.includes('auth_error=') ||
        hash.includes('type=recovery')
      ) {
        return;
      }
      const hasEmailIdentity =
        Array.isArray(sessionObj.user.identities) &&
        sessionObj.user.identities.some((i) => i.provider === 'email');
      if (hasEmailIdentity) {
        setMessage('Verified & signed in! Redirecting to your dashboard...');
        window.location.href = '/';
      }
    };

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) {
        verifyOAuthLogin(session);
        handleVerifiedSessionRedirect(session);
      }
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'PASSWORD_RECOVERY') {
        if (!cancelled) {
          setIsRecoveryMode(true);
          setShowForgotPassword(false);
          setErrorMsg('');
          setMessage('');
        }
      } else if (event === 'SIGNED_IN' && nextSession) {
        verifyOAuthLogin(nextSession);
        handleVerifiedSessionRedirect(nextSession);
      } else if (event === 'INITIAL_SESSION' && nextSession) {
        verifyOAuthLogin(nextSession);
      }
    });
    return () => {
      cancelled = true;
      authListener?.subscription?.unsubscribe();
    };
  }, []);

  const handleAuth = async (isLogin) => {
    setAuthMode(isLogin ? 'login' : 'register');
    setLoading(true);
    setMessage('');
    setErrorMsg('');
    setRegStatus(null);
    try {
      if (supabase.supabaseUrl === 'YOUR_SUPABASE_URL') {
        console.warn("Auth Terminal Log: Supabase credentials not configured in .env yet.");
        setErrorMsg("Supabase configuration is missing or incomplete.");
        return;
      }

      const trimmedEmail = email.trim();
      if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        setErrorMsg("Please enter a valid email address.");
        return;
      }

      if (isLogin) {
        const { data, error } = await supabase.auth.signInWithPassword({ email: trimmedEmail, password });
        if (error) {
          console.warn("Auth Terminal Log [Login Error]:", error);
          setErrorMsg("Invalid email or password. Please double-check your credentials.");
          return;
        }
        setMessage("Login successful! Redirecting to your dashboard...");
        setTimeout(() => {
          const params = new URLSearchParams(window.location.search);
          const nextPath = params.get('redirect');
          let safeRedirect = '/';
          if (nextPath && !nextPath.includes('\\') && !/[\x00-\x1f\x7f]/.test(nextPath)) {
            try {
              const parsed = new URL(nextPath, window.location.origin);
              if (parsed.origin === window.location.origin && parsed.pathname.startsWith('/')) {
                safeRedirect = `${parsed.pathname}${parsed.search}${parsed.hash}`;
              }
            } catch {
              safeRedirect = '/';
            }
          }
          window.location.href = safeRedirect;
        }, 1000);
      } else {
        if (!acceptedTerms) {
          setErrorMsg("Please check the agreement box above to accept the Terms of Service and Privacy Policy before creating an account.");
          setLoading(false);
          return;
        }
        const trimmedUsername = username.trim();
        if (!isValidUsername(trimmedUsername)) {
          setErrorMsg("Please enter a valid unique username (3–20 characters: letters, numbers, underscores, or periods).");
          setLoading(false);
          return;
        }
        if (!isPasswordValid(password)) {
          setErrorMsg("Please satisfy all green password requirements shown below before registering.");
          setLoading(false);
          return;
        }
        if (turnstileSiteKey && !turnstileToken) {
          setErrorMsg("Please complete the human verification challenge below before registering.");
          setLoading(false);
          return;
        }
        const emailAvailRes = await fetch('/api/auth/check-register-email', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            email: trimmedEmail,
            username: trimmedUsername,
            turnstileToken,
          }),
        });
        if (turnstileWidgetIdRef.current !== null && typeof window !== 'undefined' && window.turnstile) {
          try {
            window.turnstile.reset(turnstileWidgetIdRef.current);
          } catch {}
          setTurnstileToken('');
        }
        const availData = await emailAvailRes.json().catch(() => ({}));
        if (!emailAvailRes.ok || availData?.available === false) {
          setErrorMsg(
            availData?.error ||
              "An account with this email already exists. Please login instead."
          );
          setLoading(false);
          return;
        }
        const { data, error } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/login?verified=1`,
            data: {
              username: trimmedUsername,
              terms_accepted_at: new Date().toISOString(),
              terms_version: '2026-12'
            }
          }
        });
        
        if (error) {
          console.warn("Auth Terminal Log [Registration Error]:", error);
          if (error.status === 429 || error.message?.toLowerCase().includes('rate limit')) {
            setErrorMsg("Security rate limit reached. Please wait a moment before trying again, or check your inbox if you recently requested a code.");
          } else if (error.message?.toLowerCase().includes('already registered') || error.message?.toLowerCase().includes('already exists')) {
            setErrorMsg("An account with this email already exists. Please login instead.");
          } else {
            setErrorMsg(error.message || "Could not complete registration right now.");
          }
          return;
        }

        if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          setErrorMsg("An account with this email already exists. Please login instead.");
          return;
        }

        if (data?.session) {
          setMessage("Registration successful! Redirecting to your dashboard...");
          setTimeout(() => {
            window.location.href = '/';
          }, 1000);
        } else {
          setRegStatus({ email: trimmedEmail });
        }
      }
    } catch (error) {
      console.warn("Auth Terminal Log [Exception]:", error);
      if (isLogin) {
        setErrorMsg("Invalid email or password. Please double-check your credentials.");
      } else {
        setErrorMsg("Could not process registration request right now.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMsg('');
    try {
      if (typeof window !== 'undefined') {
        const consentPayload = JSON.stringify({ version: '2026-12', acceptedAt: new Date().toISOString() });
        localStorage.setItem('otakufy_terms_accepted', consentPayload);
        try {
          sessionStorage.setItem('otakufy_terms_accepted', consentPayload);
        } catch {}
      }
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/login?oauth_login=1`,
          queryParams: {
            prompt: 'select_account',
          },
        }
      });
      if (error) console.warn("Auth Terminal Log [Google OAuth]:", error);
    } catch (err) {
      console.warn("Auth Terminal Log [Google OAuth Exception]:", err);
    }
  };

  const handleForgotPassword = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    if (!resetEmail || !resetEmail.includes('@')) {
      setErrorMsg('Please enter a valid account email address below.');
      return;
    }
    setLoading(true);
    setMessage('Sending recovery email...');
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(resetEmail.trim(), {
        redirectTo: `${window.location.origin}/login?reset=true`
      });
      if (error) {
        console.warn("Auth Terminal Log [Recovery Error]:", error);
        setMessage('');
        setErrorMsg(error.message || 'Could not send recovery email right now. Please try again.');
        return;
      }
      setMessage('Recovery email dispatched. Check your inbox and click the link to set your new password.');
      setShowForgotPassword(false);
    } catch (err) {
      console.warn("Auth Terminal Log [Recovery Exception]:", err);
      setMessage('');
      setErrorMsg('Could not send recovery email right now. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleCompletePasswordReset = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setMessage('');
    if (!isPasswordValid(newPassword)) {
      setErrorMsg('Password must satisfy all criteria shown below.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const { data: { session: activeSession } } = await supabase.auth.getSession();
      if (!activeSession) {
        setErrorMsg('Your recovery link has expired or is invalid. Please request a new recovery email.');
        return;
      }
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setMessage('Password updated successfully! Redirecting to your dashboard...');
      setNewPassword('');
      setConfirmPassword('');
      if (typeof window !== 'undefined' && window.history.replaceState) {
        window.history.replaceState({}, document.title, '/login');
      }
      setTimeout(() => {
        window.location.href = '/';
      }, 900);
    } catch (err) {
      console.warn("Auth Terminal Log [Complete Password Reset Error]:", err);
      setErrorMsg(err?.message || 'Could not update password. Please request a new recovery link.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-8 border border-[var(--strong-border)] bg-[var(--surface)] rounded-2xl max-w-sm w-full mx-auto space-y-6 text-white font-medium shadow-xl">
      <div className="text-center">
        <h2 className="text-2xl font-semibold tracking-tight text-white">
          {isRecoveryMode
            ? t('Reset Password')
            : gatewayTab === 'login'
              ? t('Login Gateway')
              : t('Register Gateway')}
        </h2>
        <p className="text-[12px] text-white/50 uppercase tracking-[0.2em] mt-1">
          {isRecoveryMode ? t('Choose A New Password') : t('Identify Yourself')}
        </p>
      </div>

      {isRecoveryMode ? (
        <form onSubmit={handleCompletePasswordReset} noValidate className="space-y-4 animate-fade-in">
          <div className="p-3 bg-[var(--card-bg)] border border-[var(--strong-border)] rounded-xl text-[13px] text-white/75">
            {t("Enter your new password below to regain access to your account.")}
          </div>

          <div>
            <label className="block text-[11px] font-medium uppercase tracking-wider text-white/50 mb-1">
              {t("New Password")}
            </label>
            <div className="relative">
              <input
                type={showNewPassword ? 'text' : 'password'}
                required
                placeholder="••••••••"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-3 text-sm pr-11 focus:outline-none focus:border-[var(--divider)] transition-colors placeholder:text-white/20"
              />
              <button
                type="button"
                onClick={() => setShowNewPassword(!showNewPassword)}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-white/40 hover:text-white transition-colors"
                aria-label={showNewPassword ? "Hide password" : "Show password"}
              >
                {showNewPassword ? <EyeClosedIcon /> : <EyeOpenIcon />}
              </button>
            </div>
          </div>

          <PasswordChecklist password={newPassword} />

          <div>
            <label className="block text-[11px] font-medium uppercase tracking-wider text-white/50 mb-1">
              {t("Confirm New Password")}
            </label>
            <div className="relative">
              <input
                type={showConfirmPassword ? 'text' : 'password'}
                required
                placeholder="••••••••"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-3 text-sm pr-11 focus:outline-none focus:border-[var(--divider)] transition-colors placeholder:text-white/20"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-white/40 hover:text-white transition-colors"
                aria-label={showConfirmPassword ? "Hide password" : "Show password"}
              >
                {showConfirmPassword ? <EyeClosedIcon /> : <EyeOpenIcon />}
              </button>
            </div>
          </div>

          {errorMsg && <AlertError message={errorMsg} />}
          {message && <AlertSuccess message={message} />}

          <button
            type="submit"
            disabled={loading || !isPasswordValid(newPassword) || newPassword !== confirmPassword}
            className="w-full bg-[var(--card-bg)] border border-[var(--strong-border)] text-white py-3 rounded-xl text-sm font-semibold hover:bg-white hover:text-black transition-all disabled:opacity-50 cursor-pointer"
          >
            {loading ? "..." : t("Update Password & Continue")}
          </button>
        </form>
      ) : (
        <>
      {!showForgotPassword && (
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => {
              setGatewayTab('login');
              setErrorMsg('');
              setMessage('');
              setRegStatus(null);
            }}
            className={`py-2.5 rounded-xl text-sm font-semibold tracking-wide bg-[var(--card-bg)] border text-white hover:bg-white hover:text-black transition-all cursor-pointer ${
              gatewayTab === 'login' ? 'border-white ring-1 ring-white/60' : 'border-[var(--strong-border)]'
            }`}
          >
            {t('Login')}
          </button>
          <button
            type="button"
            onClick={() => {
              setGatewayTab('register');
              setErrorMsg('');
              setMessage('');
              setRegStatus(null);
            }}
            className={`py-2.5 rounded-xl text-sm font-semibold tracking-wide bg-[var(--card-bg)] border text-white hover:bg-white hover:text-black transition-all cursor-pointer ${
              gatewayTab === 'register' ? 'border-white ring-1 ring-white/60' : 'border-[var(--strong-border)]'
            }`}
          >
            {t('Register')}
          </button>
        </div>
      )}

      {!showForgotPassword ? (
        <>
          <div className="space-y-4">
            {gatewayTab === 'register' && turnstileSiteKey && (
            <div className="flex flex-col items-center py-1">
              <Script
                src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
                strategy="afterInteractive"
                onLoad={() => setTurnstileReady(true)}
              />
              <div ref={turnstileContainerRef} />
            </div>
          )}

          {gatewayTab === 'register' && (
              <div>
                <label className="block text-[11px] font-medium uppercase tracking-wider text-white/50 mb-1">
                  {t("Username")} <span className="text-[var(--danger-text)]">*</span>
                </label>
                <input
                  type="text"
                  placeholder="your_unique_handle"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9_.]/g, '').slice(0, 20))}
                  autoComplete="username"
                  required
                  className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-[var(--divider)] transition-colors placeholder:text-white/20"
                />
                <p className="text-[11px] text-white/50 mt-1">
                  {t("3–20 characters (letters, numbers, _ or .). Must be unique.")}
                </p>
              </div>
            )}
            <div>
              <label className="block text-[11px] font-medium uppercase tracking-wider text-white/50 mb-1">{t("Email Address")}</label>
              <input 
                type="email" 
                placeholder="you@domain.com" 
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-[var(--divider)] transition-colors placeholder:text-white/20"
              />
            </div>
            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="block text-[11px] font-medium uppercase tracking-wider text-white/50">{t("Password")}</label>
                {gatewayTab === 'login' && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowForgotPassword(true);
                      setResetEmail(email);
                      setMessage('');
                    }}
                    className="text-[11px] text-white/50 hover:text-white transition-colors"
                  >
                    {t("Forgot Password?")}
                  </button>
                )}
              </div>
              <div className="relative">
                <input 
                  type={showPassword ? "text" : "password"} 
                  placeholder="••••••••••••••••" 
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-3 pr-11 text-sm focus:outline-none focus:border-[var(--divider)] transition-colors placeholder:text-white/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3.5 top-3.5 text-white/40 hover:text-white transition-colors focus:outline-none"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOpenIcon /> : <EyeClosedIcon />}
                </button>
              </div>
              {gatewayTab === 'register' && <PasswordChecklist password={password} />}
            </div>
          </div>

          {loading && authMode === 'register' && !regStatus ? (
            <div className="space-y-3 p-4 rounded-2xl border border-[var(--strong-border)] bg-[var(--card-bg)] text-white shadow-lg animate-pulse">
              <div className="flex items-center gap-3">
                <div className="w-4 h-4 border-2 border-[var(--theme-color)] border-t-transparent rounded-full animate-spin"></div>
                <div className="font-semibold text-sm tracking-wide text-white">{t("Generating Verification Mail...")}</div>
              </div>
              <p className="text-xs text-white/75 leading-relaxed">
                {t("Please hold on for just a second! We are communicating with Brevo's secure SMTP servers right now to generate and dispatch your confirmation link.")}
              </p>
            </div>
          ) : loading && authMode === 'login' ? (
            <div className="flex items-center gap-3 p-3.5 rounded-2xl border border-[var(--strong-border)] bg-[var(--card-bg)] text-white shadow-lg animate-pulse text-xs font-medium">
              <div className="w-4 h-4 border-2 border-[var(--theme-color)] border-t-transparent rounded-full animate-spin shrink-0"></div>
              <span>{t("Verifying account credentials & logging in...")}</span>
            </div>
          ) : regStatus ? (
            <div className="space-y-3.5 p-4 rounded-2xl border border-[var(--strong-border)] bg-[var(--card-bg)] text-white shadow-lg animate-fade-in">
              <div className="flex items-center gap-3">
                <div className="w-2.5 h-2.5 rounded-full bg-[var(--status-active-text)] animate-ping"></div>
                <div className="font-semibold text-sm tracking-wide text-[var(--status-active-text)]">{t("Email Dispatched Successfully!")}</div>
              </div>
              <div className="text-xs text-white/80 leading-relaxed space-y-2">
                <p>We&apos;ve successfully sent your verification link to <span className="font-semibold text-white">{regStatus.email}</span>.</p>
                <div className="p-3 bg-[var(--surface)] rounded-xl border border-[var(--card-border)] text-[11px] text-white/80 space-y-1.5">
                  <div className="flex items-center gap-1.5 font-medium text-[var(--status-active-text)]">
                    <span>✓</span> Account created in secure Supabase database
                  </div>
                  <div className="flex items-center gap-1.5 font-medium text-[var(--status-active-text)]">
                    <span>✓</span> Verification mail dispatched via Brevo mail server
                  </div>
                  <div className="flex items-center gap-1.5 text-white/70 font-medium pt-1 border-t border-[var(--card-border)]">
                    <span>•</span> Check your Spam / Promotions folder if not in Primary inbox.
                  </div>
                </div>
              </div>
            </div>
          ) : errorMsg ? (
            <AlertError message={errorMsg} />
          ) : message ? (
            <AlertSuccess message={message} />
          ) : null}

          {gatewayTab === 'register' && turnstileSiteKey && (
            <div className="flex flex-col items-center py-1">
              <Script
                src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
                strategy="afterInteractive"
                onLoad={() => setTurnstileReady(true)}
              />
              <div ref={turnstileContainerRef} />
            </div>
          )}

          {gatewayTab === 'register' && (
            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[var(--surface)] border border-[var(--strong-border)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={acceptedTerms}
                onChange={(e) => {
                  setAcceptedTerms(e.target.checked);
                  if (e.target.checked && errorMsg.includes('agreement box')) {
                    setErrorMsg('');
                  }
                }}
                className="mt-0.5 h-4 w-4 rounded border-[var(--strong-border)] accent-[var(--theme-color)] shrink-0 cursor-pointer"
              />
              <span className="text-[11px] leading-relaxed text-white/75 font-sans">
                {t("I have read and agree to the")}{" "}
                <Link href="/terms" target="_blank" className="text-[var(--theme-color)] hover:underline font-medium">
                  {t("Terms of Service")}
                </Link>{" "}
                {t("and")}{" "}
                <Link href="/privacy" target="_blank" className="text-[var(--theme-color)] hover:underline font-medium">
                  {t("Privacy Policy")}
                </Link>{" "}
                {t("(required for registration; includes AS-IS warranty disclaimer and limitation of liability).")}
              </span>
            </label>
          )}

          {gatewayTab === 'login' ? (
            <>
              <button 
                type="button"
                onClick={() => handleAuth(true)} 
                disabled={loading}
                className="w-full bg-[var(--card-bg)] border border-[var(--strong-border)] text-white py-3 rounded-xl text-sm font-semibold tracking-wide hover:bg-white hover:text-black transition-all disabled:opacity-50 cursor-pointer"
              >
                {loading && authMode === 'login' ? "..." : t("Login with Email")}
              </button>

              <div className="flex justify-center pt-1 text-xs">
                <span className="text-[var(--foreground)]/75 uppercase tracking-widest font-medium">{t("Or")}</span>
              </div>

              <button 
                type="button"
                onClick={handleGoogleLogin}
                disabled={loading}
                className="w-full flex items-center justify-center gap-3 bg-[var(--card-bg)] border border-[var(--strong-border)] py-3 rounded-xl text-sm font-semibold text-white hover:bg-white hover:text-black transition-all disabled:opacity-50 cursor-pointer"
              >
                <GoogleIcon />
                {t("Login with Google")}
              </button>
              <p className="text-[11px] text-center text-[var(--foreground)]/80 leading-relaxed font-sans">
                {t("Google login works only if you already connected Google in your Profile.")}
              </p>
            </>
          ) : (
            <>
              <button 
                type="button"
                onClick={() => handleAuth(false)} 
                disabled={loading}
                className="w-full bg-[var(--card-bg)] border border-[var(--strong-border)] text-white py-3 rounded-xl text-sm font-semibold tracking-wide hover:bg-white hover:text-black transition-all disabled:opacity-50 cursor-pointer"
              >
                {loading && authMode === 'register' ? "..." : t("Register with Email")}
              </button>
              <p className="text-[11px] text-center text-[var(--foreground)]/80 leading-relaxed font-sans">
                {t("Registration is strictly Email & Password only. You can connect a secondary Google login later in your Profile.")}
              </p>
            </>
          )}

          <p className="text-[11px] text-center text-[var(--foreground)]/80 pt-2 leading-relaxed font-sans">
            {t("By signing in, registering, or continuing, you agree to our")}{" "}
            <Link href="/terms" className="text-[var(--theme-color)] hover:underline font-medium">
              {t("Terms of Service")}
            </Link>{" "}
            {t("and")}{" "}
            <Link href="/privacy" className="text-[var(--theme-color)] hover:underline font-medium">
              {t("Privacy Policy")}
            </Link>.
          </p>
        </>
      ) : (
        <form onSubmit={handleForgotPassword} noValidate className="space-y-4 animate-fade-in">
          <div className="p-3 bg-[var(--surface)] border border-[var(--strong-border)] rounded-xl text-[13px] text-white/70">
            {t("Enter your account email below. We will send a secure recovery link so you can reset your password immediately.")}
          </div>
          <div>
            <label className="block text-[11px] font-medium uppercase tracking-wider text-white/50 mb-1">{t("Account Email")}</label>
            <input 
              type="email" 
              required
              placeholder="you@domain.com" 
              value={resetEmail}
              onChange={(e) => setResetEmail(e.target.value)}
              className="w-full bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-[var(--divider)] transition-colors placeholder:text-white/20"
            />
          </div>

          {errorMsg && <AlertError message={errorMsg} />}
          {message && <AlertSuccess message={message} />}

          <div className="flex gap-3 pt-2">
            <button
              type="submit"
              disabled={loading}
              className="flex-1 bg-white text-black py-3 rounded-xl text-sm font-semibold hover:bg-white/90 transition-all disabled:opacity-50"
            >
              {loading ? "..." : t("Send Recovery Link")}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowForgotPassword(false);
                setMessage('');
              }}
              className="px-5 border border-[var(--strong-border)] py-3 rounded-xl text-sm font-semibold text-white/70 hover:text-white hover:bg-white/5 transition-colors"
            >
              {t("Back")}
            </button>
          </div>
        </form>
      )}
        </>
      )}
    </div>
  );
}
