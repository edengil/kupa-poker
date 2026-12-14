/* ============================================================================
   נקודת האתחול של Next: טוענת את קונפיג ה־Sentry לפי הרנטיים, ומחברת
   את לכידת שגיאות הבקשה (onRequestError) של ה־SDK.
   שני החלקים מושערים ב־DSN דרך lib/sentryOptions.js — בלי DSN הקונפיגים
   לא מאתחלים כלום, וה־onRequestError לא מדווח כלום.
   ============================================================================ */

import * as Sentry from "@sentry/nextjs";
import { getSentryDsn } from "./lib/sentryOptions.js";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config.js");
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config.js");
  }
}

/* לכידת שגיאות בקשה של Next (שגיאות בנתיבי שרת וב־Server Components).
   בלי DSN — חזרה מיידית בלי לגעת ב־SDK המאותחל. */
export function onRequestError(error, request, context) {
  if (!getSentryDsn()) return;
  Sentry.captureRequestError(error, request, context);
}
