"use client";

import React, { createContext, useContext, useState, useCallback, useSyncExternalStore } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { SETTINGS_KEYS, getSetting } from '@/features/profile/utils/settingsUtils';

export const TransitionContext = createContext();

function subscribeUiAnim(callback) {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('ui-anim-control', callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener('ui-anim-control', callback);
    window.removeEventListener('storage', callback);
  };
}

function getUiAnimSnapshot() {
  return getSetting(SETTINGS_KEYS.DISABLE_UI_ANIMATIONS, false);
}

export function TransitionProvider({ children }) {
  const [exitingPath, setExitingPath] = useState(null);
  const [hasExitedOnce, setHasExitedOnce] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const disableUiAnim = useSyncExternalStore(subscribeUiAnim, getUiAnimSnapshot, () => false);
  const isExiting = exitingPath === pathname;

  const resetTransition = useCallback(() => setExitingPath(null), []);

  // Generic exit transition that resolves when complete
  const triggerExitTransition = useCallback((exitDurationMs = 120) => {
    return new Promise((resolve) => {
      const isAnimDisabled = getSetting(SETTINGS_KEYS.DISABLE_UI_ANIMATIONS, false);
      if (isAnimDisabled || exitDurationMs <= 0) {
        resolve();
        return;
      }
      setHasExitedOnce(true);
      setExitingPath(pathname);
      setTimeout(() => {
        resolve();
      }, exitDurationMs);
    });
  }, [pathname]);

  const navigateWithTransition = useCallback(async (href, exitDurationMs = 120) => {
    if (pathname === href) return;
    router.prefetch(href);
    await triggerExitTransition(exitDurationMs);
    router.push(href);
  }, [pathname, router, triggerExitTransition]);

  return (
    <TransitionContext.Provider value={{ isExiting, hasExitedOnce, disableUiAnim, triggerExitTransition, resetTransition, navigateWithTransition }}>
      {children}
    </TransitionContext.Provider>
  );
}

export function useTransitionContext() {
  return useContext(TransitionContext);
}
