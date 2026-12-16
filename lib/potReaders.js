/* ============================================================================
   קוראי־הקופה הטהורים של ערב שמור — מוצו מ־lib/nightShare.js (גל B, מנה 5.1,
   מיצוי־בלבד, אפס שינוי התנהגות). כל הפונקציות כאן רק קוראות שדות מה־session
   ומחזירות סכום/דגל; שום חישוב חלוקה ושום כתיבה. nightShare מייצא את כולן
   הלאה (re-export), כך שאף יבואן לא השתנה.
   sessionHasBuyinChips עבר לכאן כי הוא התלות הפנימית היחידה של
   potRecordedFor — העברתו מונעת ייבוא מעגלי וחזרה על הלוגיקה.
   ============================================================================ */

import { r2, potForBuyin } from "./poker/helpers.js";
import { CPS } from "./report";
import { roundedNets } from "./settlement";
import { playersFromSession } from "./nightPlayers";

/** האם לרשומות יש buyin/chips (לייב) או רק נטו (הזנה ידנית). */
export function sessionHasBuyinChips(session) {
  const entries = session?.entries || [];
  return entries.some((e) => e.buyin != null || e.chips != null);
}

/**
 * קופת החיסכון (חיסכון 5% מהג'יטונים) התחילה בערב 10.10.2026 — רק מערב
 * זה ואילך. בערבים קודמים אין קופה: עודף ברישום מתחלק כרגיל בין החייבים,
 * כמו שהיה בפועל כשאותם ערבים נסגרו (תיקון מעדן, 2026-10-13).
 */
const POT_START_ISO = "2026-10-10";

export function sessionHasPot(session) {
  const iso = String(session?.iso || "");
  return iso !== "" && iso >= POT_START_ISO;
}

/** סכום הקופה הרשום לערב: השדה המתועד; אם חסר והמתג דלק — 5% מהקניות. */
export function potRecordedFor(session) {
  if (!sessionHasPot(session)) return 0;
  const raw = session?.savingsPot;
  if (raw != null && raw !== "" && Number.isFinite(Number(raw))) return r2(Number(raw));
  if (session?.savings5 && sessionHasBuyinChips(session)) {
    // נוסחת הקופה האחת (גל 4, ממצא 14): סכום potForBuyin על כל רשומת
    // קנייה — אותו חישוב בדיוק כמו צבירת הלייב, לא נוסחת־סכום נפרדת.
    // (העיגול לשקלים שלמים קורה רק בנקודת בניית התוכנית.)
    return r2((session.entries || []).reduce((s, e) => s + potForBuyin(+e.buyin || 0), 0));
  }
  return 0;
}

/** סכום הקופה בפועל לערב: שדה savingsPotActual אם הוגדר, אחרת הרשום.
 *  ההחזרה לרשום היא רק לערבים ישנים שבהם השדה מעולם לא נכתב; ערבים
 *  חדשים תמיד כותבים את השדה בשמירה, וברירת המחדל שם היא floor5 של
 *  הרשום (הכרעת עדן 6.12.2026 — ראו effectivePot/buildNightRecord). */
export function potActualFor(session) {
  const raw = session?.savingsPotActual;
  if (raw != null && raw !== "" && Number.isFinite(Number(raw)) && Number(raw) >= 0) {
    return r2(Number(raw));
  }
  return potRecordedFor(session);
}

/**
 * סכום הקופה בתוכנית החלוקה (הכרעת עדן, 6.12.2026 — איחוד מודל §8,
 * גוברת על R3 מ־25.10): התוכנית מחושבת מול הקופה ה**רשומה המלאה** —
 * מנוע החמישיות (settleWithPot) מקבל את הרשום, מחשב את החוסר מולו,
 * מממן רגל של floor5 בלבד, ומזכה את כל השברים (שבר־הקופה + שבר־
 * הקוונטיזציה של החיתוך) לעדן כעודף שיורי. ה"בפועל" (savingsPotActual)
 * כבר לא מזין את התוכנית: הוא נתון הפנקס והמזומן (potOverview/יתרות)
 * וההפקדה בענף המפה־השמורה של savedSettlement (שם הכיור הוא ההפקדה
 * עצמה, כי המפה הקפיאה את צד השחקנים מול הרשום — ראו potDepositFor).
 * הקפאה קיימת (frozenPot) גוברת תמיד: ערב מוקפא שומר את ערכו, והקפאות
 * חדשות נכתבות מעכשיו עם הרשום (withFrozenPot כותב את הערך הזה).
 * זהו בסיס החוסר בלבד: רגל הקופה בתוכנית נגזרת בנפרד מ־potLegFor —
 * בערב לא־מוקפא עם «בפועל» ערוך מתחת לרשום, הרגל היא ה«בפועל» וההפרש
 * מזוכה לעדן בתוכנית (הכרעת עדן 6.12.2026, 13:07).
 */
export function potPlanFor(session) {
  const frozen = session?.manualSettlement?.frozenPot;
  if (frozen != null && frozen !== "" && Number.isFinite(Number(frozen))) {
    return r2(Number(frozen));
  }
  return potRecordedFor(session);
}

/**
 * רגל הקופה בתוכנית לערב לא־מוקפא עם «בפועל» ערוך מתחת לרשום (הכרעת
 * עדן 6.12.2026, 13:07 — «כשאני משנה ל־80 אז ההפרש ילך ישירות אלי»):
 * התוכנית מממנת רגל של ה«בפועל» (המנוע מעגל אותה ל־floor5 שלה) בעוד
 * בסיס החוסר נשאר הרשום (potPlanFor), וההפרש מזוכה לעדן בתוכנית עצמה
 * באותו רגע — לא רק בהקפאה ולא רק בפנקס. מחזיר את ה«בפועל» כשיש
 * הפרדה, אחרת null:
 * • ערב מוקפא (frozenActual, או frozenPot בלי frozenLeg) — ההקפאה
 *   גוברת תמיד; אין הפרדה. הקפאה שנכתבה כשההפרדה הייתה פעילה שומרת
 *   frozenLeg (ראו withFrozenPot) — ואז הרגל השמורה היא הרגל, כדי
 *   שהערכים לא יקפצו אחרי סימון/שמירת־עורך.
 * • ערב עם מפת חוסר שמורה — ההפקדה כבר מזינה את ענף המפה
 *   (potDepositFor) וההפרש נוחת על עדן דרך חשבון היתרות שם; הפרדה
 *   נוספת הייתה מזכה אותו פעמיים.
 * • «בפועל» חסר/שווה/גבוה מהרשום — אין עריכה למטה, אין הפרדה.
 *   (potActualFor נופל לרשום כשאין שדה; ברירת המחדל של ערבים חדשים
 *   היא floor5 של הרשום — קטנה מהרשום הלא־עגול, ושם ההפרדה נותנת
 *   בדיוק את תוצאת המנוע הרגילה: רגל floor5(רשום) והשבר לעדן.)
 */
export function potLegFor(session) {
  if (!sessionHasPot(session)) return null;
  const ms = session?.manualSettlement;
  if (ms && ms.frozenActual != null) return null;
  if (ms && ms.shortfall && typeof ms.shortfall === "object") {
    /* רק ערך חי מדכא את ההפרדה: ערך על לא־זוכה (חייב/כיור/לא־קיים)
       אינרטי (תיקון QA) — מפה שכולה ערכים מתים שקולה למפה ריקה. */
    const cps = sessionHasBuyinChips(session) ? session.cps || CPS : 1;
    const winners = new Set(
      roundedNets(playersFromSession(session), cps)
        .filter((n) => n.net >= 0)
        .map((n) => n.name)
    );
    const hasMap = Object.entries(ms.shortfall).some(
      ([k, v]) => Math.round(+v || 0) > 0 && winners.has(String(k || "").trim())
    );
    if (hasMap) return null;
  }
  const recorded = potRecordedFor(session);
  if (!(recorded > 0)) return null;
  if (ms && ms.frozenPot != null) {
    /* ערב מוקפא: ההקפאה גוברת — אלא אם היא נכתבה כשההפרדה הייתה פעילה
       ושמרה את הרגל שהוצגה (frozenLeg, נכתב ב־withFrozenPot): אז אותם
       ערכים ממשיכים גם אחרי הסימון/השמירה, בלי קפיצה. הקפאות ישנות
       בלי frozenLeg נשארות בעולם המוקפא הרגיל — אין הפרדה. */
    const fl = ms.frozenLeg != null ? r2(+ms.frozenLeg) : null;
    return fl != null && fl > 0 && fl < recorded ? fl : null;
  }
  const actual = potActualFor(session);
  if (!(actual < recorded)) return null;
  return actual;
}

/**
 * סכום ההפקדה לענף המפה־השמורה (savedSettlementWithPot עם מפת חוסר
 * שמורה): המפה היא חפץ קפוא שחושב מול הרשום, ובענף הזה הכיור נכנס
 * כיתרת־שחקן — היתרה היא ההפקדה בפועל (potActualFor), וההפרש מול
 * הרשום נוחת על עדן דרך חשבון היתרות (הכרעת 19.11; potModel it3).
 * עריכת "בפועל" (withActual) מעדכנת את השדה ואת frozenActual יחד —
 * לכן קוראים את השדה החי, לא הקפאה ישנה.
 */
export function potDepositFor(session) {
  return potActualFor(session);
}

/**
 * הקופה של הערב — מעכשיו (25.10) זהו הסכום הרשום (ה־5%), לא פער הערב.
 * נשמר השם computedPot לתאימות קוראים; פער הערב (סכום הנטו, כלל 6.12 —
 * הטיפים בתוך היציאות ואינם מתווספים) זמין דרך nightGap.
 */
export function computedPot(session) {
  return potRecordedFor(session);
}
