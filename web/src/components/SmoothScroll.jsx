"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

function findScrollableAncestor(target, deltaY) {
  let el = target instanceof Element ? target : null;
  while (el && el !== document.body && el !== document.documentElement) {
    const style = window.getComputedStyle(el);
    const overflowY = style.overflowY;
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      el.scrollHeight > el.clientHeight + 1
    ) {
      const canScrollDown = deltaY > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1;
      const canScrollUp = deltaY < 0 && el.scrollTop > 1;
      if (canScrollDown || canScrollUp) {
        return el;
      }
    }
    el = el.parentElement;
  }
  return null;
}

function normalizeWheelDelta(event) {
  let delta = event.deltaY;
  if (event.deltaMode === 1) delta *= 32;
  else if (event.deltaMode === 2) delta *= window.innerHeight;
  return delta;
}

export default function SmoothScroll() {
  const pathname = usePathname();

  // Always start each route at the top with no carried-over scroll distance
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const prefersReduced =
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ||
      document.documentElement.classList.contains("reduce-motion");
    if (prefersReduced) return;

    let currentY = 0;
    let targetY = 0;
    let rafId = null;
    let lastTime = 0;

    const getMaxScroll = () =>
      Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

    const clampTarget = (y) => Math.min(getMaxScroll(), Math.max(0, y));

    const tick = (now) => {
      if (!lastTime) lastTime = now;
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (document.documentElement.classList.contains("reduce-motion")) {
        rafId = null;
        return;
      }

      const maxScroll = getMaxScroll();
      if (targetY > maxScroll) targetY = maxScroll;
      if (targetY < 0) targetY = 0;

      // Ultra-silky exponential inertia decay (longer glide on 60Hz/120Hz/144Hz)
      const factor = 1 - Math.exp(-3.2 * dt);
      currentY += (targetY - currentY) * factor;

      if (Math.abs(targetY - currentY) < 0.1) {
        currentY = targetY;
        window.scrollTo({ top: currentY, behavior: "instant" });
        rafId = null;
        lastTime = 0;
        return;
      }

      window.scrollTo({ top: currentY, behavior: "instant" });
      rafId = window.requestAnimationFrame(tick);
    };

    const handleWheel = (e) => {
      if (e.ctrlKey || e.metaKey || e.defaultPrevented) return;
      if (document.documentElement.classList.contains("reduce-motion")) return;

      const delta = normalizeWheelDelta(e);
      if (!delta) return;

      if (findScrollableAncestor(e.target, delta)) return;

      if (document.querySelector('[data-modal="true"]')) {
        e.preventDefault();
        return;
      }

      e.preventDefault();
      if (rafId === null) {
        currentY = window.scrollY || 0;
        targetY = currentY;
      }
      targetY = clampTarget(targetY + delta * 0.744);

      if (rafId === null) {
        lastTime = 0;
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const handleNativeScroll = () => {
      if (rafId === null) {
        currentY = window.scrollY || 0;
        targetY = currentY;
      }
    };

    const handleScrollReset = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      lastTime = 0;
      currentY = 0;
      targetY = 0;
      window.scrollTo({ top: 0, behavior: "instant" });
    };

    window.addEventListener("wheel", handleWheel, { passive: false });
    window.addEventListener("scroll", handleNativeScroll, { passive: true });
    window.addEventListener("otakufy-scroll-reset", handleScrollReset);

    return () => {
      window.removeEventListener("wheel", handleWheel);
      window.removeEventListener("scroll", handleNativeScroll);
      window.removeEventListener("otakufy-scroll-reset", handleScrollReset);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [pathname]);

  return null;
}
