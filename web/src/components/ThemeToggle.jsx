"use client";

import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

let activeTransitionLock = false;

function broadcastTransitionState(active) {
  activeTransitionLock = active;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("theme-transition-state", { detail: { active } }));
  }
}

export default function ThemeToggle() {
  const [isDark, setIsDark] = useState(true);
  const [isTransitioning, setIsTransitioning] = useState(activeTransitionLock);

  useEffect(() => {
    const root = window.document.documentElement;
    
    // Apply Seasonal Theme for Light Mode Accents
    const month = new Date().getMonth() + 1;
    let seasonClass = "";
    if (month >= 3 && month <= 5) seasonClass = "theme-spring";
    else if (month === 6) seasonClass = "theme-early-summer";
    else if (month === 7 || month === 8) seasonClass = "theme-late-summer";
    else if (month >= 9 && month <= 11) seasonClass = "theme-autumn";
    else seasonClass = "theme-winter";
    
    if (seasonClass && seasonClass !== "theme-spring") {
      root.classList.add(seasonClass);
    }

    const storedTheme = localStorage.getItem("theme");
    if (storedTheme === "light") {
      root.classList.remove("dark");
      setIsDark(false);
    } else if (storedTheme === "dark") {
      root.classList.add("dark");
      setIsDark(true);
    } else {
      setIsDark(root.classList.contains("dark"));
    }

    const observer = new MutationObserver(() => {
      setIsDark(root.classList.contains("dark"));
    });
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });

    const handleTransitionState = (e) => {
      setIsTransitioning(Boolean(e.detail?.active));
    };
    window.addEventListener("theme-transition-state", handleTransitionState);

    return () => {
      observer.disconnect();
      window.removeEventListener("theme-transition-state", handleTransitionState);
    };
  }, []);

  const toggleTheme = () => {
    if (activeTransitionLock || isTransitioning) return;

    const root = window.document.documentElement;
    const nextIsDark = !root.classList.contains("dark");
    const applyThemeDOM = () => {
      if (nextIsDark) {
        root.classList.add("dark");
        localStorage.setItem("theme", "dark");
        setIsDark(true);
      } else {
        root.classList.remove("dark");
        localStorage.setItem("theme", "light");
        setIsDark(false);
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
