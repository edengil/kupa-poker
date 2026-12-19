/* ============================================================================
   מתאם Sentry מעל מנקה הפרטיות המשותף (lib/privacyScrub.js).

   פריט 6 בתוכנית השיפורים: עד האיחוד חי כאן מנקה מלא של ~635 שורות,
   כמעט זהה למנקה של Honeybadger, וכל תיקון פרטיות נכתב פעמיים.
   מהיום מדיניות הניקוי חיה רק בליבה המשותפת; הקובץ הזה שומר את אותו
   API בדיוק (אותם שמות, אותן חתימות) ומוסיף רק את ההשמטות המבניות
   הייחודיות לאירוע Sentry: גוף בקשה ו־cookies נושרים לגמרי (לא רק
   מנוקים), ופרטי זיהוי של המשתמש מושמטים.
   ============================================================================ */

import { REDACTED, scrubText, scrubUrl, scrubValueWithOptions } from "./privacyScrub.js";

/** סימן המחיקה — אותו נוסח כמו ב־lib/diagSanitize.js. */
export const SENTRY_REDACTED = REDACTED;

/** מנקה מחרוזת חופשית: המדיניות המשותפת של lib/privacyScrub.js. */
export const scrubSentryString = scrubText;

/** מנקה URL יחיד: פרמטרים רגישים מוחלפים וה־slug של קבוצה מקוצר. */
export const scrubSentryUrl = scrubUrl;

/* ניקוי עמוק בפרמטרי Sentry ההיסטוריים: עומק 8, מעקב מעגלים ב־WeakSet,
   ו־Error מטופל כאובייקט רגיל. */
export function scrubSentryValue(value, depth = 0, seen = new WeakSet()) {
  return scrubValueWithOptions(value, { maxDepth: 8, errorFields: false, trackSeen: true }, depth, seen);
}

/**
 * beforeSend של Sentry: מקבל אירוע ומחזיר אותו נקי.
 * מעבר לניקוי העמוק — השמטות מבניות: גוף בקשה ו־cookies נושרים לגמרי
 * (לא רק מנוקים), ופרטי זיהוי של המשתמש מושמטים.
 */
export function sentryBeforeSend(event) {
  if (!event || typeof event !== "object") return event;
  const cleaned = scrubSentryValue(event);
  if (cleaned.request && typeof cleaned.request === "object") {
    delete cleaned.request.data;
    delete cleaned.request.cookies;
    if (typeof cleaned.request.url === "string") {
      cleaned.request.url = scrubSentryUrl(cleaned.request.url);
    }
  }
  if (cleaned.user && typeof cleaned.user === "object") {
    delete cleaned.user.email;
    delete cleaned.user.ip_address;
    delete cleaned.user.username;
  }
  return cleaned;
}

/** beforeBreadcrumb של Sentry: אותה מדיניות על הודעה ועל נתוני הלחם. */
export function sentryBeforeBreadcrumb(breadcrumb) {
  if (!breadcrumb || typeof breadcrumb !== "object") return breadcrumb;
  return scrubSentryValue(breadcrumb);
}
