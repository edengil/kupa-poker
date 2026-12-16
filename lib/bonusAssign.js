import { ceil5, canonName } from "./settlement";

/**
 * תוספת־עדן ידנית בחלוקה (בקשת עדן): בזמן החלוקה עדן יכול להוסיף סכום
 * לשחקן נבחר — במימון עצמו: חלקו בחלוקה קטן בדיוק בסך התוספות, וכל
 * יעד גדל בסכומו. המפה נשמרת בשדה session.manualSettlement.bonuses
 * (שם → סכום), באותו דפוס של מפת החוסר (manualSettlement.shortfall).
 *
 * חשבונאות (החלטת תכנון): התוספות מוחלות על יתרות הפתיחה של ה־resolver
 * — אחרי חלוקת החוסר ועיגול החמישיות, לפני התשלומים הידניים והמנוע —
 * ולכן סכום היתרות הכולל לא משתנה מהן לעולם: אין יצירת כסף ואין כסף
 * שנעלם, וכל משטח (תוכנית, טקסט וואטסאפ, צפוי) נגזר מהן כרגיל.
 * "זמין לעדן" = יתרתו החיובית באותן יתרות פתיחה. סך תוספות מעבר לזמין
 * הוא חסימה מפורשת (שגיאה בנתיב הכתיבה, דגל bonusError ב־resolver) —
 * לעולם לא חיתוך שקט ולא יתרה שלילית שקטה של עדן.
 *
 * ערכים מתים (יעד שאינו שחקן בערב, כיור הקופה, או עדן עצמו) אינרטיים
 * לחלוטין — מסוננים בנקודת הצריכה, כמו ערכי מפת החוסר המתים.
 * בעידן־הקופה כל תוספת נצרכת אחרי ceil5 (§8.5, כמו מפת החוסר): סכום
 * שאינו כפולת־5 מתעגל למעלה, ועדן מממן את הערך המעוגל בדיוק — היעד
 * מקבל אותו במלואו, בלי שבר שנוצר בצד.
 */

/** מנרמל מפת תוספות: שמות גזומים, סכומים מעוגלים לשקלים, רק חיוביים. */
export function normalizeBonuses(map) {
  const out = {};
  if (map && typeof map === "object") {
    for (const [k, v] of Object.entries(map)) {
      const name = String(k || "").trim();
      const amt = Math.round(+v || 0);
      if (name && amt > 0) out[name] = amt;
    }
  }
  return out;
}

/** חתימה קנונית של מפה (למפתחות השוואה/אפקטים) — סדר שמות קבוע. */
export function bonusesKey(map) {
  const norm = normalizeBonuses(map);
  return Object.keys(norm)
    .sort((a, b) => a.localeCompare(b, "he"))
    .map((n) => `${n}=${norm[n]}`)
    .join("\0");
}

/** שוויון שתי מפות תוספות אחרי נרמול. */
export function sameBonuses(a, b) {
  return bonusesKey(a) === bonusesKey(b);
}

/**
 * פירוק קלט של שדה תוספת בעורך — אותה תקינות כמו שדה השיוך: עשרוני
 * נקרא כמות שהוא ("62.5" → 63), שלילי נדחה (ok:false), ריק = 0 (מחיקה).
 * @returns {{ ok: boolean, value: number }}
 */
export function parseBonusInput(rawValue) {
  const text = String(rawValue ?? "").trim().replace(/,/g, "");
  if (text === "") return { ok: true, value: 0 };
  if (!/^-?\d+(\.\d+)?$/.test(text)) return { ok: false, value: 0 };
  const value = Math.round(Number(text));
  if (!Number.isFinite(value) || value < 0) return { ok: false, value: 0 };
  return { ok: true, value };
}

/** מפת תוספות עם כל ערך מעוגל למעלה לכפולת־5 (§8.5, עידן־הקופה). */
export function roundBonusesUp5(bonuses) {
  let diff = 0;
  const map = {};
  for (const [name, amt] of Object.entries(bonuses || {})) {
    const n = Number(amt);
    if (!Number.isFinite(n) || !Number.isInteger(n)) {
      map[name] = amt;
      continue;
    }
    const rounded = ceil5(n);
    if (rounded > 0) map[name] = rounded;
    diff += rounded - n;
  }
  return { map, diff };
}

/** מפתח היתרה של עדן: התאמה מדויקת, ואם אין — לפי השם הקנוני. */
export function edenBalanceKey(balances, edenName) {
  if (!balances || !edenName) return null;
  if (Object.prototype.hasOwnProperty.call(balances, edenName)) return edenName;
  const target = canonName(String(edenName));
  return (
    Object.keys(balances).find((n) => canonName(String(n)) === target) || null
  );
}

/**
 * הערכים החיים של מפת תוספות מול יתרות נתונות: רק שחקן קיים שאינו
 * כיור הקופה ואינו עדן עצמו. ערך מת מסונן כאן, בנקודת הצריכה האחת,
 * כך שמפה שכולה מתה שקולה למפה ריקה בכל מסלול. מחזיר מפה חדשה.
 */
export function liveBonuses(balances, bonuses, edenName = "", sinkName = "") {
  const out = {};
  const edenKey = edenBalanceKey(balances, edenName);
  for (const [name, amtRaw] of Object.entries(bonuses || {})) {
    if (sinkName && name === sinkName) continue;
    if (edenKey && name === edenKey) continue;
    /* רק מפתח עצמי של היתרות — לא `in`: הבדיקה ההיא רואה גם את שרשרת
       ה־prototype, ושם כמו "constructor" היה עובר כשחקן־רפאים ומקבל
       העברה אמיתית בתוכנית (ממצא QA חוסם). */
    if (!Object.prototype.hasOwnProperty.call(balances || {}, name)) continue;
    const amt = Math.round(+amtRaw || 0);
    if (amt > 0) out[name] = amt;
  }
  return out;
}

/**
 * מצב התוספות מול יתרות פתיחה: המפה החיה, הסך, הזמין לעדן, ותקינות.
 * ok:false רק כשהמפה החיה אינה ריקה ואי־אפשר לממן אותה: עדן לא בערב,
 * או שהסך עולה על זכאותו החיובית. מפה ריקה/מתה תמיד תקינה (אוטומטי).
 * @returns {{ map: object, total: number, available: number,
 *   edenKey: string|null, ok: boolean, error: string|null }}
 */
export function bonusStatus(balances, bonuses, edenName = "", sinkName = "") {
  const map = liveBonuses(balances, bonuses, edenName, sinkName);
  const total = Object.values(map).reduce((s, v) => s + v, 0);
  const edenKey = edenBalanceKey(balances, edenName);
  const available = edenKey ? Math.max(0, Math.round(+balances[edenKey] || 0)) : 0;
  if (total <= 0) return { map, total: 0, available, edenKey, ok: true, error: null };
  if (!edenKey) {
    return {
      map,
      total,
      available,
      edenKey,
      ok: false,
      error: "אי אפשר להוסיף תוספות משלך: עדן לא נמצא בין שחקני הערב.",
    };
  }
  if (total > available) {
    return {
      map,
      total,
      available,
      edenKey,
      ok: false,
      error: `סך התוספות (${total}₪) גדול ממה שזמין לך בחלוקה (${available}₪). הקטן את התוספות או נקה אותן.`,
    };
  }
  return { map, total, available, edenKey, ok: true, error: null };
}

/**
 * מחיל מפת תוספות חיה על יתרות: עדן קטן בסך, כל יעד גדל בסכומו.
 * סכום היתרות הכולל נשמר בדיוק. מניח מפה תקינה (bonusStatus) — זורק
 * על מפה לא־ממומנת, כדי שאף קריאה לא תחיל אותה בשקט.
 */
export function applyBonuses(balances, bonuses, edenName = "", sinkName = "") {
  const check = bonusStatus(balances, bonuses, edenName, sinkName);
  if (!check.ok) throw new Error(check.error);
  if (check.total <= 0) return { ...(balances || {}) };
  const out = { ...(balances || {}) };
  out[check.edenKey] = Math.round(+out[check.edenKey] || 0) - check.total;
  for (const [name, amt] of Object.entries(check.map)) {
    out[name] = Math.round(+out[name] || 0) + amt;
  }
  return out;
}
