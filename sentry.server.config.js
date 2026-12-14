/* ============================================================================
   אתחול Sentry לרנטיים השרת (Node) — נטען מ־instrumentation.js.
   מושער: בלי NEXT_PUBLIC_SENTRY_DSN אין אתחול וההתנהגות זהה להיום.
   ============================================================================ */

import * as Sentry from "@sentry/nextjs";
import { buildSentryOptions } from "./lib/sentryOptions.js";

const options = buildSentryOptions();
if (options) {
  Sentry.init(options);
}
