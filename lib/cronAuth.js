/* ============================================================================
   אימות קריאות cron ושערי ניהול לנתיבי API — הפרדת סודות לפי תפקיד
   (גל 4ב, ממצא ביקורת 23; נפילות ה־LEGACY-FALLBACK הוסרו ב־16.12.2026
   אחרי יממה מאומתת על הסודות החדשים — ראו runbook ‏B3, סעיף 5).
   עד גל 4ב, סוד ה־webhook שימש שלושה תפקידים: גם שער ל־webhook עצמו,
   גם אישור לקריאות cron, וגם שער לנתיבי הניהול — לצד מעקף בלי סוד
   בכלל (כותרת x-vercel-cron). כל אלה נסגרו.

   התפקידים עכשיו, בלי נפילות:
   - webhook: ‏WHATSAPP_WEBHOOK_SECRET — רק app/api/whatsapp (שם, לא כאן).
   - קרונים: ‏CRON_SECRET בכותרת Bearer בלבד — ‏Vercel Cron שולח אותו
     אוטומטית כשהוא מוגדר בפרויקט. ‏?secret= לא מתקבל בנתיבי cron בשום
     סוד, וכותרת x-vercel-cron לבדה לא מספיקה אף פעם. שימו לב: אם
     CRON_SECRET לא מוגדר בסביבה, קריאות cron יידחו ב־403 (fail-closed
     מכוון) — אין מסלול הצלה בלי סוד.
   - ניהול: ‏ADMIN_SECRET בלבד — ‏/api/health ו־/api/whapi-setup.
   ============================================================================ */

import { envValue } from "./env.js";

/** אימות קריאת cron (Vercel Cron / מפעיל חיצוני / הרצה ידנית) — Bearer בלבד. */
export function authorizedCron(request) {
  const header = request.headers.get("authorization") || "";
  const cronSecret = envValue("CRON_SECRET");
  return Boolean(cronSecret) && header === `Bearer ${cronSecret}`;
}

/** אימות שער ניהול (?secret=) — ADMIN_SECRET בלבד. */
export function authorizedAdmin(request) {
  const given = new URL(request.url).searchParams.get("secret");
  const secret = envValue("ADMIN_SECRET");
  return Boolean(secret) && given === secret;
}
