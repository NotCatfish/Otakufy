"use client";

import { useEffect, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import { supabase } from './supabaseClient';
import DefaultAvatar from '../../profile/frontend/DefaultAvatar';
import { useLanguage } from '@/context/LanguageContext';
import { getGuestProfile } from '@/features/guest/guestStore';

const PRESERVED_TELEMETRY_KEYS = new Set(['otakufy_analytics_consent', 'otakufy_analytics_opt_out']);

export default function UserMenu() {
  const { t } = useLanguage();
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [imgError, setImgError] = useState(false);
  const [needsConsentModal, setNeedsConsentModal] = useState(false);
  const [savingConsent, setSavingConsent] = useState(false);
  const [guestProfile, setGuestProfile] = useState({ username: 'Guest Learner', avatar_url: null });
  const checkedOAuthUidsRef = useRef(new Set());
  const activeUserIdRef = useRef(null);
  const profileFetchInFlightRef = useRef(new Map());
  const profileLastFetchedRef = useRef({ userId: null, at: 0 });

  useEffect(() => {
    const syncGuest = () => setGuestProfile(getGuestProfile());
    syncGuest();
    window.addEventListener('otakufy_guest_updated', syncGuest);
    return () => window.removeEventListener('otakufy_guest_updated', syncGuest);
  }, []);

  const fetchProfileData = useCallback(async (userId, { force = false } = {}) => {
    if (!userId) return;
    const now = Date.now();
    if (!force && profileLastFetchedRef.current.userId === userId && now - profileLastFetchedRef.current.at < 10_000) {
      return;
    }
    const inFlight = profileFetchInFlightRef.current.get(userId);
    if (inFlight && !force) return inFlight;

    const reqPromise = (async () => {
      try {
        const { data } = await supabase
          .from('profiles')
          .select('username, avatar_url, level')
          .eq('id', userId)
          .single();
        if (data) {
          setProfile(data);
          setImgError(false);
          profileLastFetchedRef.current = { userId, at: Date.now() };
        }
      } catch (e) {
        console.error('Error loading profile in UserMenu:', e);
      } finally {
        profileFetchInFlightRef.current.delete(userId);
      }
    })();

    profileFetchInFlightRef.current.set(userId, reqPromise);
    return reqPromise;
  }, []);

  useEffect(() => {
    const verifyOAuthOrAccept = (currentUser, session) => {
      if (currentUser?.id && session?.access_token) {
        const hasEmailIdentity =
          Array.isArray(currentUser.identities) &&
          currentUser.identities.some((i) => i.provider === 'email');
        if (!hasEmailIdentity) {
          if (typeof window !== 'undefined' && window.location.pathname === '/login') {
            return false;
          }
          if (!checkedOAuthUidsRef.current.has(currentUser.id)) {
            checkedOAuthUidsRef.current.add(currentUser.id);
            fetch('/api/auth/check-oauth-login', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
                Authorization: `Bearer ${session.access_token}`,
              },
            })
              .then((r) => r.json().then((d) => ({ ok: r.ok, d })).catch(() => ({ ok: false, d: {} })))
              .then(async ({ ok, d }) => {
                if (!ok || !d?.allowed) {
                  try {
                    sessionStorage.setItem(
                      'otakufy_oauth_error',
                      d?.error ||
                        'No Otakufy account is connected to this Google account. Please register with Email & Password first, then connect Google in your Profile.'
                    );
                  } catch {}
                  await supabase.auth.signOut();
                  setUser(null);
                  setProfile(null);
                  if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
                    window.location.href = '/login?oauth_error=unlinked';
                  }
                } else {
                  setUser(currentUser);
                  fetchProfileData(currentUser.id);
                }
              })
              .catch(() => {
                setUser(null);
                setProfile(null);
              });
          }
          return false;
        }
      }
      return true;
    };

    if (typeof window !== 'undefined') {
      const hash = window.location.hash || '';
      const path = window.location.pathname;
      if (hash.includes('type=recovery') && path !== '/login' && path !== '/profile') {
        window.location.href = `/login?reset=true${hash}`;
        return;
      }
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      const currentUser = session?.user ?? null;
      if (!verifyOAuthOrAccept(currentUser, session)) return;
      activeUserIdRef.current = currentUser?.id ?? null;
      setUser(currentUser);
      if (currentUser?.id) {
        fetchProfileData(currentUser.id);
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (
        event === 'PASSWORD_RECOVERY' &&
        typeof window !== 'undefined' &&
        window.location.pathname !== '/login' &&
        window.location.pathname !== '/profile'
      ) {
        window.location.href = '/login?reset=true';
        return;
      }
      const currentUser = session?.user ?? null;
      if (!verifyOAuthOrAccept(currentUser, session)) return;
      activeUserIdRef.current = currentUser?.id ?? null;
      setUser(currentUser);
      if (typeof window !== 'undefined') {
        try {
          if (currentUser?.id) {
            localStorage.setItem('otakufy_active_uid', currentUser.id);
            const pendingConsentRaw =
              localStorage.getItem('otakufy_terms_accepted') ||
              sessionStorage.getItem('otakufy_terms_accepted');
            if (!currentUser.user_metadata?.terms_accepted_at) {
              if (pendingConsentRaw) {
                const parsed = JSON.parse(pendingConsentRaw);
                supabase.auth.updateUser({
                  data: {
                    terms_accepted_at: parsed?.acceptedAt || new Date().toISOString(),
                    terms_version: parsed?.version || '2026-12',
                  },
                }).then(({ error }) => {
                  if (!error) {
                    localStorage.removeItem('otakufy_terms_accepted');
                    try { sessionStorage.removeItem('otakufy_terms_accepted'); } catch {}
                    setNeedsConsentModal(false);
                  }
                });
              } else {
                setNeedsConsentModal(true);
              }
            } else {
              setNeedsConsentModal(false);
            }
          } else {
            localStorage.removeItem('otakufy_active_uid');
            setNeedsConsentModal(false);
          }
        } catch {}
      }
      if (currentUser?.id) {
        fetchProfileData(currentUser.id);
      } else {
        setProfile(null);
      }
      setImgError(false);
    });

    const handleProfileUpdate = (event) => {
      if (event?.detail && typeof event.detail === 'object') {
        setProfile((prev) => ({ ...(prev || {}), ...event.detail }));
        setImgError(false);
      }
      if (activeUserIdRef.current) fetchProfileData(activeUserIdRef.current, { force: true });
    };
    window.addEventListener('profile_updated', handleProfileUpdate);

    return () => {
      subscription.unsubscribe();
      window.removeEventListener('profile_updated', handleProfileUpdate);
    };
  }, [fetchProfileData]);

  useEffect(() => {
    if (!dropdownOpen) return;
    
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setDropdownOpen(false);
      }
    };

    const handleClickOutside = (e) => {
      if (!e.target.closest('[data-dropdown="true"]') && !e.target.closest('[data-trigger="true"]')) {
        setDropdownOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handleClickOutside);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handleClickOutside);
    };
  }, [dropdownOpen]);

  const handleLogout = async () => {
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.warn("Supabase signOut error (likely network or expired session), clearing locally anyway:", err);
    } finally {
      if (typeof window !== 'undefined') {
        const keysToRemove = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && !PRESERVED_TELEMETRY_KEYS.has(key) && !key.startsWith('otakufy_guest_') && (key.startsWith('sb-') || key.startsWith('otakufy_'))) {
            keysToRemove.push(key);
          }
        }
        keysToRemove.forEach((k) => localStorage.removeItem(k));
        try {
          sessionStorage.clear();
        } catch {}

        document.cookie.split(";").forEach(function(c) {
          document.cookie = c.replace(/^ +/, "").replace(/=.*/, "=;expires=" + new Date().toUTCString() + ";path=/");
        });
      }
    }

    window.location.href = '/login';
  };

  if (!user) {
    return (
      <div className="relative flex items-center gap-1.5 sm:gap-2 shrink-0">
        <Link 
          href="/login"
          className="min-h-[36px] sm:min-h-[40px] px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl bg-sakura/10 hover:bg-sakura/20 text-sakura border border-sakura/30 dark:bg-white/10 dark:hover:bg-white/20 dark:text-white dark:border-white/20 flex items-center justify-center text-[12px] sm:text-[13px] font-medium tracking-wide transition-all shadow-sm hover:shadow-sakura/10 dark:hover:shadow-none whitespace-nowrap"
        >
          {t("Sign In")}
        </Link>
        <button
          type="button"
          data-trigger="true"
          onClick={() => setDropdownOpen(!dropdownOpen)}
          className="min-w-[36px] sm:min-w-[40px] min-h-[36px] sm:min-h-[40px] flex items-center justify-center cursor-pointer group focus:outline-none shrink-0"
          aria-label="Guest profile menu"
          aria-expanded={dropdownOpen}
        >
          <div className={`rounded-full flex items-center justify-center ring-2 transition-all overflow-hidden w-8 h-8 sm:w-9 sm:h-9 ${
            dropdownOpen
              ? 'ring-[var(--theme-color)] ring-offset-2 ring-offset-[var(--background)]'
              : 'ring-[var(--strong-border)] hover:ring-[var(--theme-color)]'
          }`}>
            <DefaultAvatar src={guestProfile.avatar_url} name={guestProfile.username} seed="guest-local" size={36} allowLocalDataUrl />
          </div>
        </button>

        {dropdownOpen && (
          <div
            data-dropdown="true"
            className="absolute top-full right-0 mt-3 w-64 max-w-[calc(100vw-2rem)] bg-[var(--surface)] border border-[var(--strong-border)] rounded-2xl shadow-2xl overflow-hidden z-[100] animate-slide-up font-serif divide-y divide-[var(--divider)]"
          >
            <div className="p-4 bg-[var(--surface)] flex items-center gap-3">
              <div className="w-10 h-10 rounded-full shrink-0 overflow-hidden ring-1 ring-[var(--strong-border)]">
                <DefaultAvatar src={guestProfile.avatar_url} name={guestProfile.username} seed="guest-local" size={40} allowLocalDataUrl />
              </div>
              <div className="min-w-0 flex-1 flex flex-col items-start gap-1.5">
                <div className="text-[14px] font-bold text-[var(--foreground)] truncate font-sans w-full">
                  {guestProfile.username}
                </div>
                <span className="inline-block text-[9px] uppercase font-mono tracking-wider text-[var(--muted-text)] bg-[var(--card-bg)] border border-[var(--strong-border)] px-2 py-0.5 rounded-full shrink-0">
                  {t("Local Guest")}
                </span>
              </div>
            </div>
            <div className="p-2 flex flex-col gap-1 font-sans">
              <Link
                href="/profile"
                onClick={() => setDropdownOpen(false)}
                className="group w-full px-4 py-3 rounded-xl flex items-center justify-start gap-4 text-[14px] font-medium text-[var(--muted-text)] hover:text-[var(--foreground)] hover:bg-[var(--background)] transition-all"
              >
                <span className="flex-1 text-left">{t("Local Profile")}</span>
              </Link>
              <Link
                href="/help"
                onClick={() => setDropdownOpen(false)}
                className="group w-full px-4 py-3 rounded-xl flex items-center justify-start gap-4 text-[14px] font-medium text-[var(--muted-text)] hover:text-[var(--foreground)] hover:bg-[var(--background)] transition-all"
              >
                <span className="flex-1 text-left">{t("Help & Support")}</span>
              </Link>
            </div>
          </div>
        )}
      </div>
    );
  }

  const rawAvatar = profile?.avatar_url || null;
  const avatar = !imgError && rawAvatar ? rawAvatar : null;
  const displayName = profile?.username || user.user_metadata?.username || user.email?.split('@')[0];

  return (
    <div className="relative flex items-center justify-center">
      <button 
        type="button"
        data-trigger="true"
        onClick={() => setDropdownOpen(!dropdownOpen)}
        className="min-w-[44px] min-h-[44px] flex items-center justify-center cursor-pointer group focus:outline-none"
        aria-label="User profile menu"
        aria-expanded={dropdownOpen}
      >
        <div className={`rounded-full flex items-center justify-center ring-2 transition-all overflow-hidden w-9 h-9 ${
          dropdownOpen 
            ? 'ring-[var(--theme-color)] ring-offset-2 ring-offset-[var(--background)]' 
            : 'ring-[var(--strong-border)] hover:ring-[var(--theme-color)]'
        }`}>
          <DefaultAvatar src={avatar} name={displayName} seed={user.id} size={36} />
        </div>
      </button>

      {dropdownOpen && (
        <div 
          data-dropdown="true" 
          className="absolute top-full right-0 mt-3 w-64 max-w-[calc(100vw-2rem)] bg-[var(--surface)] border border-[var(--strong-border)] rounded-2xl shadow-2xl overflow-hidden z-[100] animate-slide-up font-serif divide-y divide-[var(--divider)]"
        >
          {/* User Header Info */}
          <div className="p-4 bg-[var(--surface)] flex items-center gap-3">
            <div className="w-10 h-10 rounded-full shrink-0 overflow-hidden ring-1 ring-[var(--strong-border)]">
              <DefaultAvatar src={avatar} name={displayName} seed={user.id} size={40} />
            </div>
            <div className="min-w-0 flex-1 flex flex-col items-start gap-1.5">
              <div className="text-[14px] font-bold text-[var(--foreground)] truncate font-sans w-full">
                {displayName}
              </div>
              <span className="inline-block text-[9px] uppercase font-mono tracking-wider text-[var(--theme-color)] bg-[var(--theme-color)]/15 border border-[var(--theme-color)]/30 px-2 py-0.5 rounded-full shrink-0">
                {t("Otakufy Member")}
              </span>
            </div>
          </div>

          {/* Navigation Items (Profile, Friends, Help) */}
          <div className="p-2 flex flex-col gap-1 font-sans">
            <Link 
              href="/profile"
              onClick={() => setDropdownOpen(false)}
              className="group w-full px-4 py-3 rounded-xl flex items-center justify-start gap-4 text-[14px] font-medium text-[var(--muted-text)] hover:text-[var(--foreground)] hover:bg-[var(--background)] transition-all"
            >
              <svg className="w-5 h-5 text-[var(--muted-text)] group-hover:text-[var(--theme-color)] transition-colors shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
              </svg>
              <span className="flex-1 text-left">{t("Profile")}</span>
            </Link>

            <Link 
              href="/friends"
              onClick={() => setDropdownOpen(false)}
              className="group w-full px-4 py-3 rounded-xl flex items-center justify-start gap-4 text-[14px] font-medium text-[var(--muted-text)] hover:text-[var(--foreground)] hover:bg-[var(--background)] transition-all"
            >
              <svg className="w-5 h-5 text-[var(--muted-text)] group-hover:text-[var(--theme-color)] transition-colors shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
              </svg>
              <span className="flex-1 text-left">{t("Friends")}</span>
            </Link>

            <Link 
              href="/help"
              onClick={() => setDropdownOpen(false)}
              className="group w-full px-4 py-3 rounded-xl flex items-center justify-start gap-4 text-[14px] font-medium text-[var(--muted-text)] hover:text-[var(--foreground)] hover:bg-[var(--background)] transition-all"
            >
              <svg className="w-5 h-5 text-[var(--muted-text)] group-hover:text-[var(--theme-color)] transition-colors shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span className="flex-1 text-left">{t("Help & Support")}</span>
            </Link>
          </div>

          {/* Sign Out Action */}
          <div className="p-2 font-sans">
            <button 
              type="button"
              onClick={handleLogout}
              className="group w-full px-4 py-3 rounded-xl flex items-center justify-start gap-4 text-[14px] font-bold text-[var(--danger-text)] hover:bg-[var(--background)] transition-all cursor-pointer"
            >
              <svg className="w-5 h-5 text-red-600 group-hover:translate-x-0.5 transition-transform shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
              </svg>
              <span className="flex-1 text-left">{t("Sign Out")}</span>
            </button>
          </div>
        </div>
      )}
      {needsConsentModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-[var(--surface)] border border-[var(--strong-border)] p-6 shadow-2xl space-y-4">
            <h2 className="text-lg font-bold text-[var(--foreground)]">
              {t('Confirm Terms & Privacy Policy')}
            </h2>
            <p className="text-sm text-[var(--muted-text)] leading-relaxed">
              {t('To continue using your Otakufy account, please confirm that you agree to our')}{' '}
              <Link href="/terms" className="underline text-[var(--theme-color)]">{t('Terms of Service')}</Link>{' '}
              {t('and')}{' '}
              <Link href="/privacy" className="underline text-[var(--theme-color)]">{t('Privacy Policy')}</Link>.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={handleLogout}
                className="px-4 py-2 rounded-xl border border-[var(--strong-border)] text-xs font-semibold text-[var(--muted-text)] hover:text-[var(--foreground)]"
              >
                {t('Sign Out')}
              </button>
              <button
                type="button"
                disabled={savingConsent}
                onClick={async () => {
                  try {
                    setSavingConsent(true);
                    const { error } = await supabase.auth.updateUser({
                      data: {
                        terms_accepted_at: new Date().toISOString(),
                        terms_version: '2026-12',
                      },
                    });
                    if (!error) setNeedsConsentModal(false);
                  } finally {
                    setSavingConsent(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-[var(--theme-color)] text-white text-xs font-semibold disabled:opacity-50"
              >
                {savingConsent ? t('Saving...') : t('Accept & Continue')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
