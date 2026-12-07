"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/next";

export const ANALYTICS_CONSENT_KEY = "otakufy_analytics_consent";
export const ANALYTICS_OPT_OUT_KEY = "otakufy_analytics_opt_out";

function subscribeTelemetry(callback) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("otakufy-telemetry-change", callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener("otakufy-telemetry-change", callback);
    window.removeEventListener("storage", callback);
  };
}

function getTelemetryStateSnapshot() {
  try {
    const consent = localStorage.getItem(ANALYTICS_CONSENT_KEY);
    const optOut = localStorage.getItem(ANALYTICS_OPT_OUT_KEY);
    if (consent === "granted") return "granted";
    if (consent === "denied" || optOut === "1") return "denied";
    return "unset";
  } catch {
    return "denied";
  }
}

export default function TelemetryWrapper() {
  const consentState = useSyncExternalStore(
    subscribeTelemetry,
    getTelemetryStateSnapshot,
    () => "server"
  );

  const handleChoice = (granted) => {
    try {
      localStorage.setItem(ANALYTICS_CONSENT_KEY, granted ? "granted" : "denied");
      localStorage.setItem(ANALYTICS_OPT_OUT_KEY, granted ? "0" : "1");
      window.dispatchEvent(new CustomEvent("otakufy-telemetry-change"));
    } catch {}
  };

  if (consentState === "granted") {
    return (
      <>
        <Analytics />
        <SpeedInsights />
      </>
    );
  }

  if (consentState === "unset") {
    return (
      <div
        role="dialog"
        aria-label="Analytics consent"
        className="fixed bottom-4 right-4 z-50 max-w-sm rounded-2xl border border-[var(--strong-border)] bg-[var(--card-bg)]/95 backdrop-blur-md p-4 shadow-2xl text-xs text-white/85 space-y-3"
      >
        <p className="leading-relaxed">
          Help improve Otakufy with anonymous Vercel performance &amp; usage analytics? See our{" "}
          <Link href="/privacy" className="underline text-[var(--theme-color)]">
            Privacy Policy
          </Link>
          .
        </p>
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => handleChoice(false)}
            className="px-3 py-1.5 rounded-lg border border-[var(--strong-border)] text-white/70 hover:text-white transition-colors cursor-pointer"
          >
            Decline
          </button>
          <button
            type="button"
            onClick={() => handleChoice(true)}
            className="px-3 py-1.5 rounded-lg bg-white text-black font-semibold hover:bg-white/90 transition-colors cursor-pointer"
          >
            Accept
          </button>
        </div>
      </div>
    );
  }

  return null;
}
