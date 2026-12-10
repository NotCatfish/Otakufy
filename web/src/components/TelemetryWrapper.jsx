"use client";

import { useSyncExternalStore } from "react";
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
    if (consent === "denied" || optOut === "1") return "denied";
    return "granted";
  } catch {
    return "granted";
  }
}

export default function TelemetryWrapper() {
  const consentState = useSyncExternalStore(
    subscribeTelemetry,
    getTelemetryStateSnapshot,
    () => "server"
  );

  if (consentState === "granted") {
    return (
      <>
        <Analytics />
        <SpeedInsights />
      </>
    );
  }

  return null;
}
