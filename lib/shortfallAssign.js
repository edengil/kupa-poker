import { ceil5 } from "./settlement";

/**
 * שיוך חוסר ידני (בקשת עדן, מסך ההסדר): עדן בוחר אילו זוכים יישאו בחוסר
 * ובאיזה סכום כל אחד, במקום החלוקה האוטומטית. המפה נשמרת בדיוק בשדה
 * הקיים session.manualSettlement.shortfall (שם → סכום), וה־resolver
 * צורך אותה כמו תמיד — הקובץ הזה רק מנרמל את המפה ומחשב את הכיסוי
 * שלה מול החוסר, בלי שום מכניקת חלוקה משלו.
 *
 * ולידציית הכיסוי מול הקוונטיזציה (החלטת תכנון): המנוע מדווח חוסר
 * לא־מקוונטט (settleWithPot מחזיר shortfall = max(0, gap), למשל 62.5),
 * אבל החלוקה בפועל חותכת ceil5(gap) — וכל ערך במפה נצרך אחרי
 * roundShortfallMapUp5 (ceil5 לכל ערך). לכן "מכוסה" נמדד בעולם
 * המעוגל שבו החלוקה באמת רצה:
 *   targetCover  = ceil5(shortfall)          — מה שייחתך בפועל מהזוכים
 *   assigned     = Σ ceil5(ערך במפה)          — מה שהמפה חותכת בפועל
 *   complete     ⇔ assigned === targetCover
 * כך שיוך של 65 על חוסר 62.5 הוא כיסוי מדויק (לא עודף), ושיוך של 60
 * משאיר שארית 5 — בדיוק הסכום שהמנוע יחלק אוטומטית הלאה.
 */

/** מנרמל מפת שיוך: שמות גזומים, סכומים מעוגלים לשקלים, רק חיוביים. */
export function normalizeShortfallAssign(map) {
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
export function shortfallAssignKey(map) {
  const norm = normalizeShortfallAssign(map);
  return Object.keys(norm)
    .sort((a, b) => a.localeCompare(b, "he"))
    .map((n) => `${n}=${norm[n]}`)
    .join("\0");
}

/** שוויון שתי מפות שיוך אחרי נרמול. */
export function sameShortfallAssign(a, b) {
  return shortfallAssignKey(a) === shortfallAssignKey(b);
}

/**
 * פירוק קלט של שדה שיוך בעורך (תיקון QA): מספר שלם או עשרוני נקרא
 * כמות שהוא — "62.5" הוא 62.5 (מעוגל לשקל הקרוב, 63), לא 625; שלילי
 * נדחה (ok:false), כדי שה־handler יציג את הודעת השגיאה הקיימת במקום
 * להפוך אותו לחיובי בשקט. ריק = 0 (מחיקת השיוך של השחקן).
 * @returns {{ ok: boolean, value: number }}
 */
export function parseShortfallAssignInput(rawValue) {
  const text = String(rawValue ?? "").trim().replace(/,/g, "");
  if (text === "") return { ok: true, value: 0 };
  if (!/^-?\d+(\.\d+)?$/.test(text)) return { ok: false, value: 0 };
  const value = Math.round(Number(text));
  if (!Number.isFinite(value) || value < 0) return { ok: false, value: 0 };
  return { ok: true, value };
}

/**
 * כיסוי החוסר על ידי מפת שיוך.
 * @param {number} shortfall החוסר כפי שהמנוע מדווח (יכול להיות שברי)
 * @param {object} map מפת השיוך (שם → סכום, לפני עיגול־5 של ה־resolver)
 * @returns {{ target: number, targetCover: number, assignedRaw: number,
 *   assigned: number, remaining: number, excess: number,
 *   status: "auto"|"exact"|"partial"|"excess", complete: boolean }}
 *   status "auto" = מפה ריקה (התנהגות אוטומטית); "exact" = כיסוי מדויק;
 *   "partial" = חסר כיסוי (remaining > 0); "excess" = שויך מעבר לחוסר.
 */
export function shortfallCoverage(shortfall, map) {
  const target = Math.max(0, +shortfall || 0);
  const targetCover = target > 0 ? ceil5(target) : 0;
  const norm = normalizeShortfallAssign(map);
  const names = Object.keys(norm);
  const assignedRaw = names.reduce((s, n) => s + norm[n], 0);
  const assigned = names.reduce((s, n) => s + ceil5(norm[n]), 0);
  const remaining = Math.max(0, targetCover - assigned);
  const excess = Math.max(0, assigned - targetCover);
  const status = !names.length
    ? "auto"
    : remaining > 0
      ? "partial"
      : excess > 0
        ? "excess"
        : "exact";
  return {
    target,
    targetCover,
    assignedRaw,
    assigned,
    remaining,
    excess,
    status,
    complete: status === "exact",
  };
}
