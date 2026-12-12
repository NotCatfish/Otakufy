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

    // Keep native hardware scrolling on touch / coarse-pointer devices
    if (window.matchMedia?.("(pointer: coarse)")?.matches) return;

    let currentY = 0;
    let targetY = 0;
    let rafId = null;
    let lastTime = 0;
    let cachedMaxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

    const updateMaxScroll = () => {
      cachedMaxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    };

    const resizeObserver = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(updateMaxScroll)
      : null;
    if (resizeObserver) {
      resizeObserver.observe(document.documentElement);
    }
    window.addEventListener("resize", updateMaxScroll, { passive: true });

    const clampTarget = (y) => Math.min(cachedMaxScroll, Math.max(0, y));

    const tick = (now) => {
      if (!lastTime) lastTime = now;
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (document.documentElement.classList.contains("reduce-motion")) {
        rafId = null;
        return;
      }

      if (targetY > cachedMaxScroll) targetY = cachedMaxScroll;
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

      // Let high-precision trackpads use native hardware compositor scrolling
      const isPrecisionTrackpad = e.deltaMode === 0 && Math.abs(e.deltaY) < 45 && !Number.isInteger(e.deltaY / 100);
      if (isPrecisionTrackpad) return;

      if (findScrollableAncestor(e.target, delta)) return;

      if (document.querySelector('[data-modal="true"]')) {
        e.preventDefault();
        return;
      }

      e.preventDefault();
      if (rafId === null) {
        updateMaxScroll();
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
      window.removeEventListener("resize", updateMaxScroll);
      if (resizeObserver) resizeObserver.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [pathname]);

  return null;
}
