import * as Sentry from "@sentry/nextjs";
import { getSentryDsn } from "./sentryOptions.js";
import { scrubSentryString, scrubSentryValue } from "./sentryScrub.js";

/* ============================================================================
   חיווט Sentry לדיווחי reportError (פריט Symphony #40).

   - בלי NEXT_PUBLIC_SENTRY_DSN מוגדר: no-op מוחלט — לא קוראים ל־SDK,
     וההתנהגות של האפליקציה זהה בדיוק למצב שלפני החיווט.
   - ה־DSN נקרא דרך getSentryDsn של lib/sentryOptions.js (גישה סטטית
     ל־process.env.NEXT_PUBLIC_SENTRY_DSN), בדיוק כמו שאר חיווט A1.
   - fail-open מלא: כל כשל בשיגור נתפס כאן בפנים ולעולם לא זורק הלאה —
     דיווח שגיאות לא יכול להפיל את הנתיב שהוא מדווח עליו.

   פרטיות — הגנה בשתי שכבות:
   1. שכבה ראשונה כאן: ה־Error (message/stack/name/cause), ה־where
      וה־context עוברים scrubSentryString/scrubSentryValue לפני
      captureException, כך שגם ה־payload שנמסר ל־SDK כבר נקי.
   2. שכבה שנייה: beforeSend של ה־SDK (sentryBeforeSend מ־
      lib/sentryScrub.js, מחווט ב־lib/sentryOptions.js) מנקה שוב כל
      אירוע לפני שהוא יוצא ל־Sentry. הניקוי כאן הוא defense-in-depth —
      לא סומכים רק על beforeSend.

   נקודת החיבור היא reportError של lib/monitor.js — כל אתרי הדיווח
   הקיימים עוברים דרכה, ולכן אין כאן מערכת מקבילה.
   ============================================================================ */

/** האם החיווט פעיל (DSN מוגדר). לא מחזיר את ה־DSN עצמו. */
export function isSentryReportEnabled() {
  return Boolean(getSentryDsn());
}

/**
 * מחזיר עותק מנוקה של Error (המקור לא משתנה): message, stack, name
 * ושרשרת ה־cause רקורסיבית (מוגבל עומק). לא־Error מומר ל־Error מנוקה.
 */
function scrubError(err, depth = 0) {
  if (!(err instanceof Error)) {
    return new Error(scrubSentryString(String(err)));
  }
  const clean = new Error(
    typeof err.message === "string" ? scrubSentryString(err.message) : err.message,
  );
  if (typeof err.name === "string") clean.name = scrubSentryString(err.name);
  if (typeof err.stack === "string") clean.stack = scrubSentryString(err.stack);
  if (err.cause !== undefined && depth < 5) {
    clean.cause =
      err.cause instanceof Error
        ? scrubError(err.cause, depth + 1)
        : typeof err.cause === "string"
          ? scrubSentryString(err.cause)
          : scrubSentryValue(err.cause);
  }
  return clean;
}

/**
 * שיגור שגיאה אחת ל־Sentry. מחזיר true אם נמסר ל־SDK, false כשכבוי
 * או כשנכשל — ולעולם לא זורק.
 * @param {unknown} err   השגיאה
 * @param {string} where  הקשר קצר לזיהוי (אותו `where` של monitor)
 * @param {object} [context] הקשר נוסף — עובר ניקוי פרטיות לפני השליחה
 */
export function reportToSentry(err, where = "", context = undefined) {
  try {
    if (!isSentryReportEnabled()) return false;
    const cleanWhere = where ? scrubSentryString(String(where)) : "";
    const cleanContext = scrubSentryValue({
      ...(context && typeof context === "object" ? context : {}),
      ...(cleanWhere ? { where: cleanWhere } : {}),
    });
    /* ה־Error עצמו מנוקה לפני ה־capture (עותק חדש — המקור לא משתנה):
       message/stack/cause עלולים לשאת מייל/טלפון/טוקן. beforeSend של
       ה־SDK (שכבה שנייה) ינקה שוב את האירוע השלם לפני השליחה. */
    const cleanErr = scrubError(err);
    const captureResult = Sentry.captureException(cleanErr, {
      ...(cleanWhere ? { tags: { where: cleanWhere } } : {}),
      extra: cleanContext,
      contexts: { report: cleanContext },
      context: cleanContext,
    });
    /* ה־SDK מחזיר בדרך כלל מזהה אירוע (מחרוזת), אבל אם גרסה עתידית
       תחזיר promise — דחייה שלו לא יכולה להפוך ל־unhandled rejection. */
    if (captureResult && typeof captureResult.catch === "function") {
      captureResult.catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

/** לאיפוס בין טסטים בלבד — לא נקרא מקוד ייצור. המודול חסר־מצב (אין
    אתחול עצלן כמו Honeybadger; ה־SDK מאותחל ב־instrumentation), ולכן
    אין כאן מצב לאפס; הפונקציה קיימת לסימטריה עם _resetHoneybadgerForTests. */
export function _resetSentryReportForTests() {}
