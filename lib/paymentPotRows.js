/* שורות קופה ומימון־חסר של הקופה — חולץ מ־lib/paymentTracking.js
   (פריט C2, מנה 3 — מיצוי־בלבד, אפס שינוי התנהגות). mergePotRows מיוצא
   הלאה מ־paymentTracking.js, כך שאף יבואן לא השתנה. */
import { r2 } from "./poker/helpers";

/* כמה שורות קופה (כמה חייבים מממנים את הקופה ישירות) מתמזגות לשורת
   potTransfer קנונית אחת — עם fromSplit לפי נושא, כמו שורת הקופה
   הזוגית בייצור. שורה אחת חוזרת כמו שהיא. */
export function mergePotRows(rows) {
  if (!rows || rows.length === 0) return null;
  if (rows.length === 1) return rows[0];
  const fromSplit = {};
  for (const row of rows) {
    if (row.fromSplit) {
      for (const [name, part] of Object.entries(row.fromSplit)) {
        fromSplit[name] = (fromSplit[name] || 0) + part;
      }
    } else if (row.from) {
      fromSplit[row.from] = (fromSplit[row.from] || 0) + row.amount;
    }
  }
  const names = Object.keys(fromSplit);
  return {
    from: names.join(" ו"),
    to: rows[0].to,
    amount: rows.reduce((s, r) => s + r.amount, 0),
    pot: true,
    joint: true,
    fromSplit,
  };
}

/* מימון־חסר של הקופה (הכרעת עדן 6.12.2026, 14:14): כשהקופה בתוכנית
   מומנה בפועל פחות מהרגל המתוכננת (potFunded < potPlanned של ה־resolver)
   — מחזירים { funded, planned } לסימון מפורש למנהל בלבד; אחרת null
   ואין שום שינוי תצוגה. ההשוואה היא מול הרגל המתוכננת בלבד: shortfall
   בפני עצמו אינו מימון־חסר (ב־5.12 החוסר 47.5 אבל הקופה מומנה במלואה).
   נגזר תמיד מה־potFunded האמיתי של החישוב — לעולם לא מסכום שורת
   התצוגה potTransfer.amount, שבענף המוקפא משוחזרת מ־potActualFor. */
export function potUnderfundedFor(resolved) {
  const funded = resolved?.potFunded;
  const planned = resolved?.potPlanned;
  if (funded == null || planned == null) return null;
  return funded < planned ? { funded: r2(funded), planned: r2(planned) } : null;
}
