/* C5 PoC — נרמול ואימות של שדות גולמיים שחולצו מצילום אישור תשלום.
   פונקציות טהורות בלבד: בלי רשת, בלי AI, בלי מסד. הקלט הוא השדות
   כפי שנראו בצילום (מחרוזות), הפלט הוא תוצאה מובנית + ביטחון + בעיות.
   לא מחווט לאף נתיב ייצור — ראו extract.js. */

const HEBREW_MONTHS = {
  ינואר: 1, פברואר: 2, מרץ: 3, אפריל: 4, מאי: 5, יוני: 6,
  יולי: 7, אוגוסט: 8, ספטמבר: 9, אוקטובר: 10, נובמבר: 11, דצמבר: 12,
};

const pad2 = (n) => String(n).padStart(2, "0");

function toIso(year, month, day) {
  const y = Number(year), m = Number(month), d = Number(day);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/** תאריך גולמי → ISO (yyyy-mm-dd) או null.
    תומך: 12/12/2026, 12.12.26, 12-12-2026, 2026-12-12, "12 בדצמבר 2026". */
export function parseDate(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return toIso(m[1], m[2], m[3]);
  m = s.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (m) {
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : m[3];
    return toIso(year, m[2], m[1]);
  }
  m = s.match(/(\d{1,2})\s+ב?([א-ת]+)\s+(\d{4})/);
  if (m && HEBREW_MONTHS[m[2]]) return toIso(m[3], HEBREW_MONTHS[m[2]], m[1]);
  return null;
}

/** סכום גולמי (מחרוזת כמו "1,250.50 ₪" או מספר) → מספר או null. */
export function parseAmount(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? raw : null;
  if (raw == null) return null;
  const cleaned = String(raw)
    .replace(/[₪$€]/g, "")
    .replace(/ש["״']?ח/g, "")
    .replace(/ILS|USD|EUR/gi, "")
    .replace(/,/g, "")
    .trim();
  const m = cleaned.match(/\d+(?:\.\d{1,2})?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** מטבע גולמי → קוד ISO. מחזיר {currency, assumed} — כשאין סימן בצילום
    מניחים ILS (אישורי PayBox/ביט ישראליים) אבל מסמנים את ההנחה כבעיה. */
export function parseCurrency(rawText, amountText) {
  const s = `${rawText || ""} ${amountText || ""}`;
  if (/[₪]/.test(s) || /ש["״']?ח/.test(s) || /\bILS\b/i.test(s) || /שקל/.test(s))
    return { currency: "ILS", assumed: false };
  if (/[$]/.test(s) || /\bUSD\b/i.test(s)) return { currency: "USD", assumed: false };
  if (/[€]/.test(s) || /\bEUR\b/i.test(s)) return { currency: "EUR", assumed: false };
  return { currency: "ILS", assumed: true };
}

/** ניקוי שם: קילוף תוויות/סימני פיסוק שוליים, כיווץ רווחים. */
export function cleanName(raw) {
  if (raw == null) return null;
  const s = String(raw)
    .replace(/^(?:שם(?:\s+השולח)?|שולח|מאת|from)\s*[:：]?\s*/i, "")
    .replace(/[•·|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (s.length < 2) return null;
  if (!/[\u0590-\u05FFa-zA-Z]/.test(s)) return null;
  return s;
}

/**
 * נרמול תוצאת חילוץ גולמית לתוצאה המובנית של ה־PoC.
 * raw: { payerName?, amountText?|amount?, currencyText?, dateText?|date? }
 * מחזיר: { name, amount, currency, date, confidence, level, issues }
 * שדה שלא פוענח נשאר null ומוריד ביטחון — לעולם לא מנחשים ערך כספי.
 */
export function normalizeExtraction(raw) {
  const issues = [];
  const name = cleanName(raw?.payerName);
  if (!name) issues.push("name_missing");

  const amount = parseAmount(raw?.amount ?? raw?.amountText);
  if (amount == null) issues.push("amount_unparsed");

  const { currency, assumed } = parseCurrency(raw?.currencyText, raw?.amountText);
  if (assumed) issues.push("currency_assumed_ils");

  const date = parseDate(raw?.date ?? raw?.dateText);
  if (!date) issues.push("date_unparsed");

  let confidence = 0;
  if (name) confidence += 0.3;
  if (amount != null) confidence += 0.35;
  if (!assumed) confidence += 0.15;
  else confidence += 0.05;
  if (date) confidence += 0.2;
  confidence = Math.round(Math.min(1, confidence) * 100) / 100;

  const level = confidence >= 0.85 ? "high" : confidence >= 0.6 ? "medium" : "low";
  return { name, amount, currency, date, confidence, level, issues };
}
