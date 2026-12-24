"use client";

import React, { useEffect, useRef, useState } from 'react';
import Script from 'next/script';
import { registerTurnstileGuestPassHandler } from '@/lib/guestPassClient';

export default function GuestTurnstileProvider() {
  const siteKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim();
  const [scriptReady, setScriptReady] = useState(false);
  const [visible, setVisible] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const containerRef = useRef(null);
  const widgetIdRef = useRef(null);
  const pendingResolveRef = useRef(null);

  const settle = (ok, err = '') => {
    setErrorMsg(err);
    setVisible(false);
    if (widgetIdRef.current !== null && typeof window !== 'undefined' && window.turnstile) {
      try {
        window.turnstile.remove(widgetIdRef.current);
      } catch {}
      widgetIdRef.current = null;
    }
    const resolve = pendingResolveRef.current;
    pendingResolveRef.current = null;
    if (resolve) resolve(ok);
  };

  useEffect(() => {
    const unregister = registerTurnstileGuestPassHandler(() => {
      return new Promise((resolve) => {
        if (!siteKey) {
          fetch('/api/auth/guest-pass', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Requested-With': 'XMLHttpRequest',
            },
            body: JSON.stringify({ turnstileToken: '' }),
          })
            .then((r) => resolve(r.ok))
            .catch(() => resolve(false));
          return;
        }
        pendingResolveRef.current = resolve;
        setErrorMsg('');
        setVisible(true);
      });
    });
    return unregister;
  }, [siteKey]);

  useEffect(() => {
    if (!visible || !siteKey) return undefined;
    if (typeof window === 'undefined' || !window.turnstile || !containerRef.current) return undefined;
    if (!scriptReady && !window.turnstile) return undefined;

    if (widgetIdRef.current !== null) {
      try {
        window.turnstile.remove(widgetIdRef.current);
      } catch {}
      widgetIdRef.current = null;
    }

    try {
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        theme: 'dark',
        appearance: 'interaction-only',
        callback: async (tok) => {
          try {
            const res = await fetch('/api/auth/guest-pass', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
              },
              body: JSON.stringify({ turnstileToken: tok || '' }),
            });
            if (res.ok) {
              settle(true);
            } else {
              settle(false, 'Human verification failed. Please try again.');
            }
          } catch {
            settle(false, 'Network error while verifying. Please retry.');
          }
        },
        'error-callback': () => settle(false, 'Verification challenge failed to load.'),
        'expired-callback': () => settle(false, 'Verification expired. Please retry.'),
      });
    } catch {
      queueMicrotask(() => settle(false, 'Could not initialize verification.'));
    }

    return undefined;
  }, [visible, siteKey, scriptReady]);

  if (!siteKey) return null;

  return (
    <>
      <Script
        src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        strategy="afterInteractive"
        onLoad={() => setScriptReady(true)}
      />
      {visible && (
        <div
          data-modal="true"
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-sm rounded-2xl border border-[var(--strong-border)] bg-[var(--card-bg)] p-6 text-center space-y-4 shadow-2xl">
            <h2 className="text-lg font-semibold text-[var(--foreground)]">Quick Security Check</h2>
            <p className="text-xs text-[var(--muted-text)] leading-relaxed">
              One-time check to unlock full free access for the next 12 hours.
            </p>
            <div className="flex justify-center min-h-[65px] items-center">
              <div ref={containerRef} />
            </div>
            {errorMsg && <p className="text-xs text-red-400">{errorMsg}</p>}
            <button
              type="button"
              onClick={() => settle(false)}
              className="px-4 py-2 rounded-full border border-[var(--strong-border)] text-xs text-[var(--muted-text)] hover:text-[var(--foreground)] transition-colors cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </>
  );
}
