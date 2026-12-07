"use client";

import { useEffect, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { getCurrentSeasonClass } from "@/config/seasonalParticles";

let activeTransitionLock = false;

function broadcastTransitionState(active) {
  activeTransitionLock = active;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("theme-transition-state", { detail: { active } }));
  }
}

function subscribeDarkMode(callback) {
  if (typeof document === "undefined") return () => {};
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

function getDarkModeSnapshot() {
  return document.documentElement.classList.contains("dark");
}

function subscribeTransitionState(callback) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("theme-transition-state", callback);
  return () => window.removeEventListener("theme-transition-state", callback);
}

export default function ThemeToggle() {
  const isDark = useSyncExternalStore(subscribeDarkMode, getDarkModeSnapshot, () => true);
  const isTransitioning = useSyncExternalStore(
    subscribeTransitionState,
    () => activeTransitionLock,
    () => false
  );

  useEffect(() => {
    const root = window.document.documentElement;
    
    const seasonClass = getCurrentSeasonClass();
    if (seasonClass && seasonClass !== "theme-spring") {
      root.classList.add(seasonClass);
    }

    const storedTheme = localStorage.getItem("theme");
    if (storedTheme === "light") {
      root.classList.remove("dark");
    } else if (storedTheme === "dark") {
      root.classList.add("dark");
    }
  }, []);

  const toggleTheme = () => {
    if (activeTransitionLock || isTransitioning) return;

    const root = window.document.documentElement;
    const nextIsDark = !root.classList.contains("dark");
    const applyThemeDOM = () => {
      if (nextIsDark) {
        root.classList.add("dark");
        localStorage.setItem("theme", "dark");
      } else {
        root.classList.remove("dark");
        localStorage.setItem("theme", "light");
      }
    };

    if (root.classList.contains("reduce-motion")) {
      applyThemeDOM();
      return;
    }

    broadcastTransitionState(true);

    if (typeof document.startViewTransition === "function") {
      root.classList.add("theme-vt-active", "theme-vt-capture");

      const finishCleanup = () => {
        root.classList.remove("theme-vt-capture", "theme-vt-active");
        broadcastTransitionState(false);
      };

      try {
        const transition = document.startViewTransition(() => {
          flushSync(() => {
            applyThemeDOM();
          });
        });

        Promise.resolve(transition.ready)
          .catch(() => {})
          .finally(() => {
            root.classList.remove("theme-vt-capture");
          });

        const safetyTimer = setTimeout(finishCleanup, 2100);
        Promise.resolve(transition.finished)
          .catch(() => {})
          .finally(() => {
            clearTimeout(safetyTimer);
            finishCleanup();
          });
      } catch {
        finishCleanup();
      }
      return;
    }

    root.classList.add("theme-eclipse-transition");
    document.body.classList.add("theme-eclipse-transition");
    applyThemeDOM();
    setTimeout(() => {
      root.classList.remove("theme-eclipse-transition");
      document.body.classList.remove("theme-eclipse-transition");
      broadcastTransitionState(false);
    }, 1850);
  };

  return (
    <button
      onClick={toggleTheme}
      disabled={isTransitioning}
      className={`p-2 rounded-full glass-panel transition-all flex items-center justify-center w-11 h-11 min-w-[44px] min-h-[44px] shadow-lg border border-white/20 ${isTransitioning ? 'opacity-50 cursor-not-allowed scale-95' : 'hover:scale-110'}`}
      title={isDark ? "Switch to Light Theme" : "Switch to Dark Theme"}
      aria-label="Toggle Theme"
    >
      {isDark ? "☀️" : "🌙"}
    </button>
  );
}
