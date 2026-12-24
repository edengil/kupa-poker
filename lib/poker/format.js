/* עזרי פורמט משותפים — חולצו מ-PokerApp.jsx לשימוש חוזר ברכיבים. */

/**
 * מספר מקובץ (Intl he-IL): פסיק לאלפים, נקודה עשרונית;
 * אגורות בשתי ספרות בדיוק כשיש חלק שברי («2,064.50»), שלמים בלי שבר («1,234»).
 */
const NF_WHOLE = new Intl.NumberFormat("he-IL", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const NF_AGOROT = new Intl.NumberFormat("he-IL", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const DF_HE = new Intl.DateTimeFormat("he-IL", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

export const fmtAmount = (n) => {
  const v = Number(n) || 0;
  const abs = Math.abs(v);
  const body = (Number.isInteger(abs) ? NF_WHOLE : NF_AGOROT).format(abs);
  return (v < 0 ? "−" : "") + body;
};

/** סכום כסף מלא לתצוגה: «1,234 ₪» / «−2,064.50 ₪». */
export const fmtMoney = (n) => `${fmtAmount(n)} ₪`;

/** סימן +/− ומספר עם פסיקים. */
export const fmt = (n) => (n > 0 ? "+" : "") + fmtAmount(n);

/** פער מאזן: פלוס N / חוסר N (מספר מוחלט, בלי סימן מינוס). */
export const fmtGap = (n) => {
  const abs = fmtAmount(Math.abs(n));
  if (n > 0) return `פלוס ${abs}`;
  if (n < 0) return `חוסר ${abs}`;
  return "0";
};

/** תאריך ישראלי אחיד: DD.MM.YYYY (Intl he-IL). מקבל מחרוזת ISO או Date. */
export const fmtDateHe = (v) => {
  const d = v instanceof Date ? v : new Date(`${v}T12:00:00`);
  /* חסינות נתונים: קלט לא־תקין מוחזר גולמי (מחרוזת) במקום לזרוק באמצע רינדור. */
  if (Number.isNaN(d.getTime())) return typeof v === "string" ? v : "";
  return DF_HE.format(d);
};

export const MONTHS = [
  "ינואר",
  "פברואר",
  "מרץ",
  "אפריל",
  "מאי",
  "יוני",
  "יולי",
  "אוגוסט",
  "ספטמבר",
  "אוקטובר",
  "נובמבר",
  "דצמבר",
];
