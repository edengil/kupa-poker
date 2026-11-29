/* ============================================================================
   מפסק־זרם מכסת Whapi — לוגיקה טהורה, בלי תלויות שרת.

   גל Whapi 1 (צעד 1 בתוכנית החיסכון): על כשל שליחה מסווג whapi_quota
   נכתבת ל־config חותמת waQuotaDeadAt. כל עוד החותמת שייכת לחודש
   הנוכחי (שעון ירושלים) — המפסק פתוח, והנתיבים האוטומטיים (תזכורות
   ודוחות) מדלגים בשקט במקום לשרוף ניסיונות ולייצר מייל על כל ניסיון.
   המפסק מתאפס באחת משתי דרכים: חודש חדש (החותמת כבר לא מהחודש
   הנוכחי), או שליחה מוצלחת שמנקה את הדגל.

   המפסק לעולם לא חוסם שליחות בתוך משחק או שליחות ידניות — רק
   הנתיבים האוטומטיים בודקים אותו. הקובץ הזה רק מחשב; הכתיבה עצמה
   נעשית ב־healthServer דרך אותו CAS קיים, והיא תמיד fail-open.
   ============================================================================ */

import { jerusalemDayMonth } from "./quota.js";

/** חותמת הדגל כמספר ms; תומך גם במחרוזת תאריך ישנה. null אם אין דגל תקף. */
function deadAtMs(config) {
  const raw = config?.waQuotaDeadAt;
  if (raw == null || raw === "") return null;
  const ms = typeof raw === "number" ? raw : Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * האם המפסק פתוח עכשיו: הדגל קיים והחודש שלו (ירושלים) הוא החודש
 * הנוכחי. דגל מחודש קודם הוא שריד — המפסק סגור, והדגל ינוקה בשליחה
 * המוצלחת הבאה (ראו breakerPatchForEvent).
 */
export function isQuotaBreakerOpen(config, now = Date.now()) {
  const deadAt = deadAtMs(config);
  if (deadAt == null) return false;
  return jerusalemDayMonth(deadAt).month === jerusalemDayMonth(now).month;
}

/**
 * מחשב את התיקון ל־config מאירוע שליחה אחד, מול ה־config הטרי.
 * מחזיר { patch, episodeOpened, recovered }:
 * - כשל מכסה כשהמפסק סגור → patch פותח אותו ו־episodeOpened=true
 *   (הקורא שולח מייל־פרק אחד בלבד במעבר הזה).
 * - כשל מכסה כשהמפסק כבר פתוח → אין תיקון ואין פרק חדש.
 * - הצלחה עם דגל מהחודש הנוכחי → patch מנקה ו־recovered=true
 *   (הקורא שולח מייל התאוששות אחד).
 * - הצלחה עם דגל מחודש קודם (שריד) → patch מנקה, בלי recovered —
 *   לא היה פרק פעיל החודש, אז אין על מה לשלוח מייל התאוששות.
 * - כל אירוע אחר → patch ריק.
 */
export function breakerPatchForEvent(config, { ok, code } = {}, now = Date.now()) {
  const deadAt = deadAtMs(config);
  if (!ok && code === "whapi_quota") {
    if (deadAt != null && jerusalemDayMonth(deadAt).month === jerusalemDayMonth(now).month) {
      return { patch: {}, episodeOpened: false, recovered: false };
    }
    return { patch: { waQuotaDeadAt: now }, episodeOpened: true, recovered: false };
  }
  if (ok && deadAt != null) {
    const sameMonth = jerusalemDayMonth(deadAt).month === jerusalemDayMonth(now).month;
    return {
      patch: { waQuotaDeadAt: null },
      episodeOpened: false,
      recovered: sameMonth,
    };
  }
  return { patch: {}, episodeOpened: false, recovered: false };
}
