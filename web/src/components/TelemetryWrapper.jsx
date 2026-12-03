"use client";

import { useState, useEffect } from "react";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/next";

export const ANALYTICS_OPT_OUT_KEY = "otakufy_analytics_opt_out";

export default function TelemetryWrapper() {
  const [optedOut, setOptedOut] = useState(true);

  useEffect(() => {
    const syncOptOut = () => {
      try {
        setOptedOut(localStorage.getItem(ANALYTICS_OPT_OUT_KEY) === "1");
      } catch {
        setOptedOut(false);
      }
    };
    syncOptOut();
    window.addEventListener("otakufy-telemetry-change", syncOptOut);
    return () => window.removeEventListener("otakufy-telemetry-change", syncOptOut);
  }, []);

  if (optedOut) return null;

  return (
    <>
      <Analytics />
      <SpeedInsights />
    </>
  );
}
