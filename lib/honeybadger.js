import Honeybadger from "@honeybadger-io/js";
import { envValue } from "./env.js";
import { sanitizeHbError, sanitizeHbNotice, sanitizeHbText, sanitizeHbValue } from "./honeybadgerSanitize.js";

/* ============================================================================
   חיווט Honeybadger בצד השרת (פריטים A2+B2).

   - בלי HONEYBADGER_API_KEY מוגדר: no-op מוחלט — לא מאתחלים, לא שולחים,
     וההתנהגות של האפליקציה זהה בדיוק למצב שלפני החיווט.
   - המפתח נקרא רק מהסביבה (lib/env.js), לעולם לא מהקוד.
   - שם הסביבה נגזר מ־VERCEL_ENV (production/preview/development) ובנפילה
     מ־NODE_ENV; בייצור הוא "production". בפרויקט Honeybadger טרם הוגדרו
     סביבות נפרדות, והשם נשלח עם כל דיווח כדי שאפשר יהיה לסנן לפיו.
   - fail-open מלא: כל כשל באתחול או בשיגור נתפס כאן בפנים ולעולם לא
     זורק הלאה — דיווח שגיאות לא יכול להפיל את הנתיב שהוא מדווח עליו.

   נקודת החיבור היא reportError של lib/monitor.js — כל אתרי הדיווח
   הקיימים של הבוט עוברים דרכה, ולכן אין כאן מערכת מקבילה.
   ============================================================================ */

let configured = false;

/** שם הסביבה לדיווח: VERCEL_ENV קודם, אחריו NODE_ENV, ברירת מחדל development. */
export function honeybadgerEnvironment() {
  const vercelEnv = process.env.VERCEL_ENV;
  if (vercelEnv) return vercelEnv;
  return process.env.NODE_ENV || "development";
}

/** האם החיווט פעיל (מפתח מוגדר). לא מחזיר את המפתח עצמו. */
export function isHoneybadgerEnabled() {
  return Boolean(envValue("HONEYBADGER_API_KEY"));
}

/** אתחול עצלן, פעם אחת. בלי מפתח — לא נוגעים ב־SDK בכלל. */
function ensureConfigured() {
  if (configured) return true;
  const apiKey = envValue("HONEYBADGER_API_KEY");
  if (!apiKey) return false;
  try {
    Honeybadger.configure({
      apiKey,
      environment: honeybadgerEnvironment(),
      beforeNotify: sanitizeHbNotice,
    });
    configured = true;
    return true;
  } catch {
    return false;
  }
}

/**
 * שיגור שגיאה אחת ל־Honeybadger. מחזיר true אם נשלח (או נמסר ל־SDK),
 * false כשכבוי או כשנכשל — ולעולם לא זורק.
 * @param {unknown} err   השגיאה
 * @param {string} where  הקשר קצר לזיהוי (אותו `where` של monitor)
 * @param {object} [context] הקשר נוסף — עובר ניקוי פרטיות לפני השליחה
 */
export function reportToHoneybadger(err, where = "", context = undefined) {
  try {
    if (!ensureConfigured()) return false;
    const cleanContext = sanitizeHbValue({
      ...(context && typeof context === "object" ? context : {}),
      ...(where ? { where: String(where) } : {}),
    });
    /* ה־Error עצמו מנוקה לפני ה־notify (עותק חדש — המקור לא משתנה):
       message/stack/cause עלולים לשאת מייל/טלפון/טוקן, וה־notice השטוח
       של ה־SDK נבנה מהם. beforeNotify מנקה שוב לפי אותו מבנה. */
    const cleanErr = err instanceof Error ? sanitizeHbError(err) : new Error(sanitizeHbText(String(err)));
    const notifyResult = Honeybadger.notify(cleanErr, {
      context: cleanContext,
      tags: where ? [String(where)] : undefined,
    });
    /* ה־SDK מחזיר boolean, אבל אם גרסה עתידית תחזיר promise — דחייה שלו
       לא יכולה להפוך ל־unhandled rejection אצלנו. */
    if (notifyResult && typeof notifyResult.catch === "function") {
      notifyResult.catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

/** לאיפוס בין טסטים בלבד — לא נקרא מקוד ייצור. */
export function _resetHoneybadgerForTests() {
  configured = false;
}
