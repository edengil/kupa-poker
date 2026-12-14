import { envValue } from "./env.js";

/* ============================================================================
   ‏check-ins של Honeybadger (פריט B2) — שעוני "המשימה רצה" חיצוניים.

   כל נתיב מתוזמן שמסיים ריצה מוצלחת יורה פינג GET קצר:
     GET https://api.honeybadger.io/v1/check_in/<id>
   אם המשימה לא רצה בזמן, Honeybadger מתריע — וכך גם כשל שקט של cron
   (שלא זורק שום שגיאה) נתפס, לא רק שגיאות.

   המזהים נוצרים בממשק Honeybadger ומוזנים כמשתני סביבה (שמות רשומים
   ב־lib/env.js). בלי מזהה מוגדר — אין פינג בכלל.

   fire-and-forget ו־fail-open מלא: הפינג לא מוחזק (לא await בתוצאה
   שמשפיעה על משהו), יש לו timeout קצר, וכל כשל בו נתפס בפנים —
   כשל פינג לעולם לא משפיע על הריצה שעליה הוא מדווח.
   ============================================================================ */

export const CHECKIN_URL_BASE = "https://api.honeybadger.io/v1/check_in/";
const CHECKIN_TIMEOUT_MS = 3000;

/**
 * יורה פינג check-in אחד לפי שם משתנה הסביבה של המזהה.
 * מחזיר true אם הפינג נורה, false כשאין מזהה/הפינג נכשל — לא זורק.
 * @param {string} envName שם משתנה רשום ב־lib/env.js (למשל HONEYBADGER_CHECKIN_CRON_DAILY)
 * @param {object} [deps] הזרקה לטסטים: { fetchImpl }
 */
export async function pingHoneybadgerCheckin(envName, deps = {}) {
  try {
    const id = envValue(envName);
    if (!id) return false;
    const fetchImpl = deps.fetchImpl || globalThis.fetch;
    if (typeof fetchImpl !== "function") return false;
    await fetchImpl(`${CHECKIN_URL_BASE}${encodeURIComponent(id)}`, {
      method: "GET",
      signal: AbortSignal.timeout(CHECKIN_TIMEOUT_MS),
    });
    return true;
  } catch {
    return false;
  }
}

/** פינג סיום־הצלחה של /api/cron-daily. */
export function pingCronDailyCheckin(deps) {
  return pingHoneybadgerCheckin("HONEYBADGER_CHECKIN_CRON_DAILY", deps);
}

/** פינג סיום־הצלחה של /api/wa-reminders. */
export function pingWaRemindersCheckin(deps) {
  return pingHoneybadgerCheckin("HONEYBADGER_CHECKIN_WA_REMINDERS", deps);
}
