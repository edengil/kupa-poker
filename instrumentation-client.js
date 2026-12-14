/* ============================================================================
   אתחול Sentry בדפדפן — Next טוען את הקובץ הזה אוטומטית בצד הלקוח.
   מושער: בלי NEXT_PUBLIC_SENTRY_DSN אין אתחול וההתנהגות זהה להיום.
   אין כאן לכידת ניווט (router transition) כי לא הופעלה אינטגרציית
   מעקב ביצועים — האתחול הוא לשגיאות בלבד.
   ============================================================================ */

import * as Sentry from "@sentry/nextjs";
import { buildSentryOptions } from "./lib/sentryOptions.js";

const options = buildSentryOptions();
if (options) {
  Sentry.init(options);
}
