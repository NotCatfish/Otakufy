"use client";

import { useState, useEffect } from "react";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/next";

export const ANALYTICS_CONSENT_KEY = "otakufy_analytics_consent";
export const ANALYTICS_OPT_OUT_KEY = "otakufy_analytics_opt_out";

export default function TelemetryWrapper() {
  const [consented, setConsented] = useState(false);

  useEffect(() => {
    const syncConsent = () => {
      try {
        const explicitGrant = localStorage.getItem(ANALYTICS_CONSENT_KEY) === "granted";
        const legacyOptOut = localStorage.getItem(ANALYTICS_OPT_OUT_KEY) === "1";
        setConsented(explicitGrant && !legacyOptOut);
      } catch {
        setConsented(false);
      }
    };
    syncConsent();
    window.addEventListener("otakufy-telemetry-change", syncConsent);
    return () => window.removeEventListener("otakufy-telemetry-change", syncConsent);
  }, []);

  if (!consented) return null;

  return (
    <>
      <Analytics />
      <SpeedInsights />
    </>
  );
}
