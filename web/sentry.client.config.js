// This file configures the initialization of Sentry on the client.
// The config you add here will be used whenever a users loads a page in their browser.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";
import { scrubSentryEvent } from "./src/lib/sentryScrub";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  tracesSampleRate: 0.02,
  debug: false,
  sendDefaultPii: false,
  beforeSend: scrubSentryEvent,
  replaysOnErrorSampleRate: 0,
  replaysSessionSampleRate: 0,
});
