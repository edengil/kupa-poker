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
 * מחזיר את הצלחת ה־HTTP בפועל (res.ok), false כשאין מזהה (גם אחרי
 * trim), כשהפינג נכשל או כשהתשובה לא ok — לא זורק.
 * @param {string} envName שם משתנה רשום ב־lib/env.js (למשל HONEYBADGER_CHECKIN_CRON_DAILY)
 * @param {object} [deps] הזרקה לטסטים: { fetchImpl }
 */
export async function pingHoneybadgerCheckin(envName, deps = {}) {
  try {
    /* מזהה שהוא רק רווחים שקול ל"לא מוגדר" — בלי trim הוא היה מייצר
       בקשה ל־/check_in/%20%20%20 ומדווח הצלחה שקרית. */
    const id = String(envValue(envName) ?? "").trim();
    if (!id) return false;
    const fetchImpl = deps.fetchImpl || globalThis.fetch;
    if (typeof fetchImpl !== "function") return false;
    const res = await fetchImpl(`${CHECKIN_URL_BASE}${encodeURIComponent(id)}`, {
      method: "GET",
      signal: AbortSignal.timeout(CHECKIN_TIMEOUT_MS),
    });
    /* הערך המוחזר הוא האמת של ה־HTTP: תשובת 403/404/500 היא כשל פינג,
       לא הצלחה — הקוראים אמנם void, אבל אבחון וטסטים נשענים עליו. */
    return Boolean(res && res.ok);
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
