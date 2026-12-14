/* ============================================================================
   אפשרויות האתחול המשותפות של Sentry לכל הרנטיימים (לקוח, שרת, edge).

   מושער־סביבה בדיוק כמו דפוס ConfigCat ב־lib/featureFlags.js:
   כש־NEXT_PUBLIC_SENTRY_DSN לא מוגדר — buildSentryOptions מחזיר null
   ואף רנטיים לא מאתחל את ה־SDK. אפס התנהגות, אפס שגיאות, זהה להיום.

   שימו לב: ה־DSN נקרא בגישה סטטית (process.env.NEXT_PUBLIC_SENTRY_DSN)
   ולא דרך envValue הדינמי — Next מחליף רק גישות סטטיות למשתני
   NEXT_PUBLIC_* בקוד הלקוח בזמן בנייה; גישה דינמית הייתה מחזירה ריק
   בדפדפן גם כשהמשתנה מוגדר. השם עצמו רשום ב־lib/env.js כנדרש.
   ============================================================================ */

import { sentryBeforeBreadcrumb, sentryBeforeSend } from "./sentryScrub.js";

/** ה־DSN המוגדר, או מחרוזת ריקה כשלא הוגדר. לא זורק לעולם. */
export function getSentryDsn() {
  return process.env.NEXT_PUBLIC_SENTRY_DSN || "";
}

/**
 * אפשרויות Sentry.init משותפות, או null כשאין DSN (אין אתחול).
 * sendDefaultPii כבוי מפורשות: ה־SDK לא אוסף מייל/IP/גוף בקשה מעצמו,
 * ומה שעדיין מגיע לאירוע מנוקה ב־lib/sentryScrub.js.
 */
export function buildSentryOptions() {
  const dsn = getSentryDsn();
  if (!dsn) return null;
  return {
    dsn,
    sendDefaultPii: false,
    beforeSend: sentryBeforeSend,
    beforeBreadcrumb: sentryBeforeBreadcrumb,
  };
}
