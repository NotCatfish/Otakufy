"use client";

import React, { useEffect, useRef, memo } from "react";
import { SETTINGS_KEYS, getSetting } from "@/features/profile/utils/settingsUtils";
import { createSeasonalParticles, getCurrentSeasonTheme } from "@/config/seasonalParticles";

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
    let animId;
    let isActive = false;
    let currentAlpha = initialDisabled ? 0.0 : 1.0;
    let targetAlpha = initialDisabled ? 0.0 : 1.0;
    let isFadingOutState = false;
    let particles = [];
    let lastIsDark = null;
    let isInitialLoad = true;
    let isForceStopped = false;
    let colorLerp = null;
    let lastFrameTime = 0;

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

    function animate(now = performance.now()) {
      if (!isActive) return;

      const dtScale = lastFrameTime ? Math.min(3, Math.max(0.5, (now - lastFrameTime) / 16.6667)) : 1;
      lastFrameTime = now;

      if (currentAlpha < targetAlpha) {
        currentAlpha = Math.min(1.0, currentAlpha + 0.015);
      } else if (currentAlpha > targetAlpha) {
        currentAlpha = Math.max(0.0, currentAlpha - 0.015);
      }

      if (currentAlpha <= 0.01 && targetAlpha === 0.0) {
        if (isFadingOutState) {
          isFadingOutState = false;
          window.dispatchEvent(new CustomEvent("canvas-faded-out"));
        }
        if (animId) cancelAnimationFrame(animId);
        isActive = false;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        return;
      }

      if (targetAlpha === 0 && currentAlpha === 0) {
        isActive = false;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        return;
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (colorLerp) {
        colorLerp.t = Math.min(1, colorLerp.t + 0.012);
        const r = Math.round(colorLerp.from[0] + (colorLerp.to[0] - colorLerp.from[0]) * colorLerp.t);
        const g = Math.round(colorLerp.from[1] + (colorLerp.to[1] - colorLerp.from[1]) * colorLerp.t);
        const b = Math.round(colorLerp.from[2] + (colorLerp.to[2] - colorLerp.from[2]) * colorLerp.t);
        const rgb = `${r}, ${g}, ${b}`;
        particles.forEach((p) => {
          p.color = rgb;
        });
        if (colorLerp.t >= 1) colorLerp = null;
      }
      ctx.globalAlpha = currentAlpha;
      particles.forEach((p) => {
        const prevX = p.x;
        const prevY = p.y;
        const prevAngle = p.angle;
        p.update();
        if (dtScale !== 1 && Math.abs(p.y - prevY) < 100 && Math.abs(p.x - prevX) < 100) {
          p.x = prevX + (p.x - prevX) * dtScale;
          p.y = prevY + (p.y - prevY) * dtScale;
          if (typeof prevAngle === "number" && typeof p.angle === "number") {
            p.angle = prevAngle + (p.angle - prevAngle) * dtScale;
          }
        }
        p.draw(ctx);
      });

      animId = requestAnimationFrame(animate);
    }

    function syncParticleTheme(isDark) {
      const theme = getCurrentSeasonTheme();
      if (particles.length > 0 && (theme === "WINTER" || theme === "SPRING")) {
        if (theme === "WINTER") {
          colorLerp = {
            from: isDark ? [186, 230, 253] : [255, 255, 255],
            to: isDark ? [255, 255, 255] : [186, 230, 253],
            t: 0,
          };
        }
        return true;
      }
      return false;
    }

    function checkTheme() {
      const isDark = isDarkModeActive();

      if (!isActive) {
        isActive = true;
        if (isDark !== lastIsDark || particles.length === 0) {
          lastIsDark = isDark;
          resize();

          if (isInitialLoad) {
            initParticles(true);
            currentAlpha = 0.0;
            targetAlpha = 0.0;
            isInitialLoad = false;

            setTimeout(() => {
              if (getSetting(SETTINGS_KEYS.DISABLE_PARTICLES, false) || isForceStopped) return;
              targetAlpha = 1.0;
              if (!isActive) {
                isActive = true;
                if (animId) cancelAnimationFrame(animId);
                animate();
              }
            }, 1000);
          } else if (!syncParticleTheme(isDark)) {
            initParticles(false);
          }
        }
        if (animId) cancelAnimationFrame(animId);
        animate();
      } else if (isDark !== lastIsDark) {
        lastIsDark = isDark;
        if (!syncParticleTheme(isDark)) {
          initParticles(false);
        }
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
      }
    };
    window.addEventListener("resize", handleResize);

    const handleControl = (e) => {
      const { action } = e.detail;
      if (action === "stop") {
        isForceStopped = true;
        targetAlpha = 0.0;
      } else if (action === "normal") {
        isForceStopped = false;
        isFadingOutState = false;
        if (getSetting(SETTINGS_KEYS.DISABLE_PARTICLES, false)) return;

        lastIsDark = isDarkModeActive();
        if (particles.length === 0 || currentAlpha <= 0.05) {
          initParticles(false);
        }
        targetAlpha = 1.0;
        if (!isActive) {
          isActive = true;
          if (animId) cancelAnimationFrame(animId);
          animate();
        }
      } else if (action === "fade_out") {
        isForceStopped = true;
        if (!isActive || currentAlpha === 0) {
          window.dispatchEvent(new CustomEvent("canvas-faded-out"));
        } else {
          isFadingOutState = true;
          targetAlpha = 0.0;
        }
      } else if (action === "fade_in") {
        isForceStopped = false;
        isFadingOutState = false;
        if (getSetting(SETTINGS_KEYS.DISABLE_PARTICLES, false)) return;
        const isDark = isDarkModeActive();
        lastIsDark = isDark;
        if (particles.length === 0) {
          initParticles(false);
        } else {
          syncParticleTheme(isDark);
        }
        targetAlpha = 1.0;
        if (!isActive) {
          isActive = true;
          animate();
        }
      } else if (action === "reset") {
        checkTheme();
      }
    };
    window.addEventListener("sakura-control", handleControl);

    resize();
    checkTheme();

    return () => {
      isActive = false;
      if (animId) cancelAnimationFrame(animId);
      observer.disconnect();
      window.removeEventListener("sakura-control", handleControl);
      window.removeEventListener("resize", handleResize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: "fixed",
        top: 0,
        left: "50%",
        transform: "translateX(-50%)",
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
