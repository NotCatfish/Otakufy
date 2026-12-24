"use client";

import React, { useEffect, useRef, memo } from "react";
import { SETTINGS_KEYS, getSetting } from "@/features/profile/utils/settingsUtils";
import { createSeasonalParticles, getCurrentSeasonTheme, getSeasonalParticleSpec, spawnOffscreenParticle } from "@/config/seasonalParticles";

function isDarkModeActive() {
  const cls = document.documentElement.classList;
  return cls.contains("dark") || cls.contains("focus-mode") || cls.contains("black-text");
}

const DynamicSeasonalAnimation = memo(function DynamicSeasonalAnimation() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");

    const initialDisabled = getSetting(SETTINGS_KEYS.DISABLE_PARTICLES, false);
    const TARGET_FRAME_INTERVAL_MS = 1000 / 60;
    let animId = null;
    let introTimer = null;
    let isUnmounted = false;
    let isActive = false;
    let currentAlpha = initialDisabled ? 0.0 : 1.0;
    let targetAlpha = initialDisabled ? 0.0 : 1.0;
    let isFadingOutState = false;
    let particles = [];
    let drainingParticles = [];
    let pendingSpawn = null;
    let lastIsDark = null;
    let liveIsDark = isDarkModeActive();
    let cachedParticlesDisabled = initialDisabled;
    let isInitialLoad = true;
    let isForceStopped = initialDisabled;
    let lastFrameTime = 0;
    let colorLerp = null;

    function getSnowVisualTarget(isDark) {
      return isDark
        ? { rgb: [255, 255, 255], lineWidthMin: 0.9, lineScale: 1.3 }
        : { rgb: [75, 97, 161], lineWidthMin: 1.9, lineScale: 2.5 };
    }

    function easeInOut(t) {
      return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    }

    function resize() {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    }

    function initParticles(startOffscreen = true) {
      particles = createSeasonalParticles({
        w: canvas.width,
        h: canvas.height,
        isDark: isDarkModeActive(),
        startOffscreen,
      });
    }

    function drainAndQueueNext(isDark, shouldSpawnNext) {
      particles.forEach((p) => {
        if (!shouldSpawnNext) {
          // Only keep particles currently visible on screen; drop offscreen particles above/below viewport
          if (p.y < 0 || p.y > canvas.height) return;
        }
        p.noRespawn = true;
        drainingParticles.push(p);
      });
      particles = [];
      if (shouldSpawnNext) {
        const spec = getSeasonalParticleSpec({ isDark, w: canvas.width, h: canvas.height });
        pendingSpawn = { spec, total: spec.count, spawned: 0, startTime: performance.now() };
      } else {
        pendingSpawn = null;
      }
    }

    function stepParticleList(list, dtScale) {
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        const prevX = p.x;
        const prevY = p.y;
        const prevAngle = p.angle;
        p.update();
        if (dtScale !== 1 && !p.dead && Math.abs(p.y - prevY) < 100 && Math.abs(p.x - prevX) < 100) {
          p.x = prevX + (p.x - prevX) * dtScale;
          p.y = prevY + (p.y - prevY) * dtScale;
          if (typeof prevAngle === "number" && typeof p.angle === "number") {
            p.angle = prevAngle + (p.angle - prevAngle) * dtScale;
          }
        }
        if (p.dead) {
          list.splice(i, 1);
        } else {
          p.draw(ctx);
        }
      }
    }

    function animate(now = performance.now()) {
      if (!isActive || isUnmounted || document.hidden) {
        animId = null;
        return;
      }

      if (lastFrameTime && now - lastFrameTime < TARGET_FRAME_INTERVAL_MS - 0.5) {
        animId = requestAnimationFrame(animate);
        return;
      }

      if (!isForceStopped && cachedParticlesDisabled) {
        isForceStopped = true;
        colorLerp = null;
        drainAndQueueNext(liveIsDark, false);
      }

      if (liveIsDark !== lastIsDark) {
        lastIsDark = liveIsDark;
        applyThemeTransitionToParticles(liveIsDark);
      }

      const dtScale = lastFrameTime ? Math.min(3, (now - lastFrameTime) / 16.6667) : 1;
      lastFrameTime = now;

      if (currentAlpha < targetAlpha) {
        currentAlpha = Math.min(1.0, currentAlpha + 0.015 * dtScale);
      } else if (currentAlpha > targetAlpha) {
        currentAlpha = Math.max(0.0, currentAlpha - 0.05 * dtScale);
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (colorLerp) {
        const rawT = Math.min(1, (now - colorLerp.startTime) / colorLerp.duration);
        const eased = easeInOut(rawT);
        const r = Math.round(colorLerp.fromRgb[0] + (colorLerp.toRgb[0] - colorLerp.fromRgb[0]) * eased);
        const g = Math.round(colorLerp.fromRgb[1] + (colorLerp.toRgb[1] - colorLerp.fromRgb[1]) * eased);
        const b = Math.round(colorLerp.fromRgb[2] + (colorLerp.toRgb[2] - colorLerp.fromRgb[2]) * eased);
        colorLerp.currentRgb = [r, g, b];
        const rgbStr = `${r}, ${g}, ${b}`;
        const lwMin = colorLerp.fromLineWidthMin + (colorLerp.toLineWidthMin - colorLerp.fromLineWidthMin) * eased;
        const lScale = colorLerp.fromLineScale + (colorLerp.toLineScale - colorLerp.fromLineScale) * eased;
        particles.forEach((p) => {
          p.color = rgbStr;
          p.lineWidthMin = lwMin;
          p.lineScale = lScale;
        });
        if (rawT >= 1) {
          colorLerp = null;
        }
      }
      ctx.globalAlpha = currentAlpha;

      stepParticleList(drainingParticles, dtScale);

      // Gradually increase particle count from 0% to 100% over 5 seconds when enabled
      if (pendingSpawn && !isForceStopped) {
        const elapsed = Math.max(0, now - pendingSpawn.startTime);
        const progress = Math.min(1, elapsed / 5000);
        const targetSpawned = Math.min(pendingSpawn.total, Math.floor(pendingSpawn.total * progress));
        if (pendingSpawn.spawned < targetSpawned) {
          while (pendingSpawn.spawned < targetSpawned) {
            const p = spawnOffscreenParticle(pendingSpawn.spec, canvas.width, canvas.height);
            p.y = p.vy < 0 ? canvas.height + 4 : -4;
            particles.push(p);
            pendingSpawn.spawned += 1;
          }
          particles.sort((a, b) => a.depth - b.depth);
        }
        if (progress >= 1 && pendingSpawn.spawned >= pendingSpawn.total) {
          pendingSpawn = null;
        }
      }

      stepParticleList(particles, dtScale);

      if (isForceStopped && drainingParticles.length === 0 && particles.length === 0) {
        pendingSpawn = null;
        colorLerp = null;
        if (isFadingOutState) {
          isFadingOutState = false;
          window.dispatchEvent(new CustomEvent("canvas-faded-out"));
        }
        if (animId) cancelAnimationFrame(animId);
        isActive = false;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        return;
      }

      animId = requestAnimationFrame(animate);
    }

    function applyThemeTransitionToParticles(isDark) {
      const season = getCurrentSeasonTheme();
      if (season === "WINTER" && particles.length > 0 && !isForceStopped) {
        const to = getSnowVisualTarget(isDark);
        const fallbackFrom = getSnowVisualTarget(!isDark);
        const first = particles[0];
        const parsedRgb =
          colorLerp?.currentRgb ||
          (typeof first?.color === "string"
            ? first.color.split(",").map((n) => Number(n.trim()))
            : fallbackFrom.rgb);
        const fromRgb =
          parsedRgb.length === 3 && parsedRgb.every((n) => !Number.isNaN(n))
            ? parsedRgb
            : fallbackFrom.rgb;
        colorLerp = {
          startTime: performance.now(),
          duration: 1800,
          fromRgb,
          toRgb: to.rgb,
          currentRgb: [...fromRgb],
          fromLineWidthMin: typeof first?.lineWidthMin === "number" ? first.lineWidthMin : fallbackFrom.lineWidthMin,
          toLineWidthMin: to.lineWidthMin,
          fromLineScale: typeof first?.lineScale === "number" ? first.lineScale : fallbackFrom.lineScale,
          toLineScale: to.lineScale,
        };
        return;
      }
      if (season === "SPRING" && particles.length > 0 && !isForceStopped) {
        return;
      }
      drainAndQueueNext(isDark, !isForceStopped);
    }

    function checkTheme() {
      const isDark = isDarkModeActive();
      liveIsDark = isDark;

      if (isForceStopped || cachedParticlesDisabled) {
        lastIsDark = isDark;
        isInitialLoad = false;
        return;
      }

      if (!isActive) {
        isActive = true;
        if (isDark !== lastIsDark || (particles.length === 0 && drainingParticles.length === 0 && !pendingSpawn)) {
          lastIsDark = isDark;
          resize();

          if (isInitialLoad) {
            initParticles(true);
            currentAlpha = 0.0;
            targetAlpha = 0.0;
            isInitialLoad = false;

            introTimer = setTimeout(() => {
              if (isUnmounted || cachedParticlesDisabled || isForceStopped) return;
              targetAlpha = 1.0;
              if (!isActive) {
                isActive = true;
                if (animId) cancelAnimationFrame(animId);
                animate();
              }
            }, 1000);
          } else {
            applyThemeTransitionToParticles(isDark);
          }
        }
        if (animId) cancelAnimationFrame(animId);
        if (!document.hidden) animate();
      } else if (isDark !== lastIsDark) {
        lastIsDark = isDark;
        applyThemeTransitionToParticles(isDark);
      }
    }

    const observer = new MutationObserver(checkTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    const handleResize = () => {
      const oldW = canvas.width;
      const oldH = canvas.height;
      resize();

      const scaleX = oldW > 0 ? canvas.width / oldW : 1;
      const scaleY = oldH > 0 ? canvas.height / oldH : 1;

      if (isActive) {
        particles.forEach((p) => {
          p.w = canvas.width;
          p.h = canvas.height;
          p.x *= scaleX;
          p.y *= scaleY;
        });
        drainingParticles.forEach((p) => {
          p.w = canvas.width;
          p.h = canvas.height;
          p.x *= scaleX;
          p.y *= scaleY;
        });

        if (!isForceStopped) {
          const spec = getSeasonalParticleSpec({ isDark: liveIsDark, w: canvas.width, h: canvas.height });
          if (pendingSpawn) {
            pendingSpawn.spec = spec;
            pendingSpawn.total = spec.count;
            if (pendingSpawn.spawned > spec.count) pendingSpawn.spawned = spec.count;
          } else if (particles.length > spec.count) {
            const excess = particles.splice(spec.count);
            excess.forEach((p) => {
              p.noRespawn = true;
              drainingParticles.push(p);
            });
          } else if (particles.length < spec.count && particles.length > 0) {
            const deficit = spec.count - particles.length;
            for (let i = 0; i < deficit; i++) {
              particles.push(spawnOffscreenParticle(spec, canvas.width, canvas.height));
            }
            particles.sort((a, b) => a.depth - b.depth);
          }
        }
      }
    };
    window.addEventListener("resize", handleResize);

    const handleControl = (e) => {
      const { action } = e.detail;
      if (action === "stop") {
        isForceStopped = true;
        colorLerp = null;
        drainAndQueueNext(isDarkModeActive(), false);
        if (!isActive || (particles.length === 0 && drainingParticles.length === 0)) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          isActive = false;
        }
      } else if (action === "normal") {
        cachedParticlesDisabled = getSetting(SETTINGS_KEYS.DISABLE_PARTICLES, false);
        isForceStopped = false;
        isFadingOutState = false;
        if (cachedParticlesDisabled) return;

        lastIsDark = isDarkModeActive();
        liveIsDark = lastIsDark;
        if (particles.length === 0 && !pendingSpawn) {
          const spec = getSeasonalParticleSpec({ isDark: lastIsDark, w: canvas.width, h: canvas.height });
          pendingSpawn = { spec, total: spec.count, spawned: 0, startTime: performance.now() };
        }
        targetAlpha = 1.0;
        if (currentAlpha <= 0) currentAlpha = 1.0;
        if (!isActive) {
          isActive = true;
          if (animId) cancelAnimationFrame(animId);
          if (!document.hidden) animate();
        }
      } else if (action === "fade_out") {
        isForceStopped = true;
        colorLerp = null;
        drainAndQueueNext(isDarkModeActive(), false);
        if (!isActive || (particles.length === 0 && drainingParticles.length === 0)) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          window.dispatchEvent(new CustomEvent("canvas-faded-out"));
        } else {
          isFadingOutState = true;
        }
      } else if (action === "fade_in") {
        cachedParticlesDisabled = getSetting(SETTINGS_KEYS.DISABLE_PARTICLES, false);
        isForceStopped = false;
        isFadingOutState = false;
        if (cachedParticlesDisabled) return;
        const isDark = isDarkModeActive();
        lastIsDark = isDark;
        liveIsDark = isDark;
        if (particles.length === 0 && !pendingSpawn) {
          const spec = getSeasonalParticleSpec({ isDark, w: canvas.width, h: canvas.height });
          pendingSpawn = { spec, total: spec.count, spawned: 0, startTime: performance.now() };
        }
        targetAlpha = 1.0;
        if (currentAlpha <= 0) currentAlpha = 1.0;
        if (!isActive) {
          isActive = true;
          if (!document.hidden) animate();
        }
      } else if (action === "reset") {
        cachedParticlesDisabled = getSetting(SETTINGS_KEYS.DISABLE_PARTICLES, false);
        checkTheme();
      }
    };
    window.addEventListener("sakura-control", handleControl);

    const handleStorage = (e) => {
      if (!e.key || e.key.startsWith(SETTINGS_KEYS.DISABLE_PARTICLES)) {
        cachedParticlesDisabled = getSetting(SETTINGS_KEYS.DISABLE_PARTICLES, false);
      }
    };
    window.addEventListener("storage", handleStorage);

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (animId) {
          cancelAnimationFrame(animId);
          animId = null;
        }
      } else if (isActive && !isUnmounted) {
        lastFrameTime = performance.now();
        if (!animId) animate();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    resize();
    checkTheme();

    return () => {
      isUnmounted = true;
      isActive = false;
      if (introTimer) clearTimeout(introTimer);
      if (animId) cancelAnimationFrame(animId);
      observer.disconnect();
      window.removeEventListener("sakura-control", handleControl);
      window.removeEventListener("storage", handleStorage);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("resize", handleResize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        marginLeft: "auto",
        marginRight: "auto",
        width: "100%",
        maxWidth: "1440px",
        height: "100%",
        pointerEvents: "none",
        zIndex: 1,
        viewTransitionName: "seasonal-canvas",
      }}
      aria-hidden="true"
    />
  );
});

export default DynamicSeasonalAnimation;
