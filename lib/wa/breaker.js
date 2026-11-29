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

   שומר רפרוף (flap) למיילים: לצד הדגל נשמרים ב־config גם
   waQuotaAlertAt (מתי נשלח מייל הפרק האחרון) ו־waQuotaAlerted (האם
   הפרק הנוכחי התריע). פרק שנפתח בתוך EPISODE_EMAIL_COOLDOWN_MS
   ממייל הפרק הקודם עדיין משתיק את הנתיבים האוטומטיים, אבל לא שולח
   מייל נוסף — וסגירתו לא שולחת מייל התאוששות, כי הוא מעולם לא
   התריע. ככה פתיחה→התאוששות→פתיחה מהירה לא מציפה את עדן במיילים.
   ============================================================================ */

import { jerusalemDayMonth } from "./quota.js";

/** מרווח מינימלי בין מיילי פרק מכסה — שומר הרפרוף. */
export const EPISODE_EMAIL_COOLDOWN_MS = 6 * 60 * 60 * 1000;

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

const NO_CHANGE = {
  patch: {},
  episodeOpened: false,
  episodeEmailClaimed: false,
  recovered: false,
  recoveredWasAlerted: false,
};

/**
 * מחשב את התיקון ל־config מאירוע שליחה אחד, מול ה־config הטרי.
 * מחזיר { patch, episodeOpened, episodeEmailClaimed, recovered,
 * recoveredWasAlerted } — ההבחנה בין "הפרק נפתח" ל"מייל הפרק נתבע"
 * היא שומר הרפרוף: הקורא שולח מייל רק על תביעה, לא על כל פתיחה.
 * - כשל מכסה כשהמפסק סגור → patch פותח אותו ו־episodeOpened=true.
 *   אם עברו לפחות EPISODE_EMAIL_COOLDOWN_MS ממייל הפרק האחרון
 *   (waQuotaAlertAt) — המייל נתבע: patch חותם waQuotaAlertAt=now
 *   ו־waQuotaAlerted=true. בתוך ה־cooldown — הדגל עדיין נכתב
 *   (הנתיבים משתתקים) אבל waQuotaAlerted=false ואין מייל.
 * - כשל מכסה כשהמפסק כבר פתוח → אין תיקון ואין פרק חדש.
 * - הצלחה עם דגל מהחודש הנוכחי → patch מנקה את הדגל ואת
 *   waQuotaAlerted, ו־recovered=true; ‏recoveredWasAlerted משקף אם
 *   הפרק שנסגר התריע — הקורא שולח מייל התאוששות רק אם כן.
 *   ‏waQuotaAlertAt לא ננגע: שעון ה־cooldown ממשיך מהמייל האחרון.
 * - הצלחה עם דגל מחודש קודם (שריד) → patch מנקה, בלי recovered —
 *   לא היה פרק פעיל החודש, אז אין על מה לשלוח מייל התאוששות,
 *   ו־waQuotaAlertAt נשאר כמות שהוא.
 * - כל אירוע אחר → patch ריק.
 */
export function breakerPatchForEvent(config, { ok, code } = {}, now = Date.now()) {
  const deadAt = deadAtMs(config);
  if (!ok && code === "whapi_quota") {
    if (deadAt != null && jerusalemDayMonth(deadAt).month === jerusalemDayMonth(now).month) {
      return { ...NO_CHANGE };
    }
    const lastAlertAt = Number(config?.waQuotaAlertAt) || 0;
    const emailClaimed = now - lastAlertAt >= EPISODE_EMAIL_COOLDOWN_MS;
    return {
      patch: emailClaimed
        ? { waQuotaDeadAt: now, waQuotaAlertAt: now, waQuotaAlerted: true }
        : { waQuotaDeadAt: now, waQuotaAlerted: false },
      episodeOpened: true,
      episodeEmailClaimed: emailClaimed,
      recovered: false,
      recoveredWasAlerted: false,
    };
  }
  if (ok && deadAt != null) {
    const sameMonth = jerusalemDayMonth(deadAt).month === jerusalemDayMonth(now).month;
    return {
      patch: { waQuotaDeadAt: null, waQuotaAlerted: null },
      episodeOpened: false,
      episodeEmailClaimed: false,
      recovered: sameMonth,
      recoveredWasAlerted: sameMonth && config?.waQuotaAlerted === true,
    };
  }
  return { ...NO_CHANGE };
}
