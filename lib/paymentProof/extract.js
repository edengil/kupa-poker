/* C5 PoC — צינור חילוץ מובנה של אישור תשלום מצילום מסך.
   ⚠️ הכנה בלבד: הקובץ לא מיובא מאף נתיב ייצור (לא מה־webhook, לא
   מ־lib/whatsapp.js). אין כאן רישום כסף ואין כתיבה למסד.

   הצינור:
     תמונה → visionClient (מודל ראייה דרך Vercel AI Gateway, ראו gateway.js)
           → שדות גולמיים כפי שנראו {payerName, amountText, currencyText, dateText}
           → normalizeExtraction (normalize.js) → תוצאה מובנית + ביטחון.

   visionClient הוא חוזה קטן בכוונה, כדי שאפשר יהיה להחליף את המודל
   וגם להריץ מדידת דיוק בלי מודל חי (לקוח טקסט/סימולציה בטסטים). */

import { normalizeExtraction } from "./normalize.js";

/**
 * @param {{data: Uint8Array, mediaType?: string}} image  בייטים של הצילום
 * @param {{visionClient: (image) => Promise<object>}} opts
 * @returns {Promise<{name, amount, currency, date, confidence, level, issues, raw}>}
 */
export async function extractPaymentConfirmation(image, { visionClient } = {}) {
  if (!image?.data?.length) throw new Error("extract: image data is required");
  if (typeof visionClient !== "function") throw new Error("extract: visionClient is required");
  const raw = await visionClient(image);
  if (!raw || typeof raw !== "object") {
    return { ...normalizeExtraction(null), raw: raw ?? null };
  }
  return { ...normalizeExtraction(raw), raw };
}

/* לקוח ראייה מטקסט מתומלל: מפרק שורות "תווית: ערך" מהתמליל הגולמי של
   הצילום. משמש את מדידת הדיוק על צילומי הדמה (שם התמליל מיוצר
   מסימולציית OCR מבוקרת) ויכול לשמש גם כגיבוי אם מודל יחזיר טקסט חופשי. */
const LABELS = [
  ["payerName", /^(?:שם השולח|שולח|מאת)\s*[:：]\s*(.+)$/m],
  ["amountText", /^(?:סכום|סה["״']?כ לתשלום|סה["״']?כ)\s*[:：]\s*(.+)$/m],
  ["dateText", /^(?:תאריך(?: ושעה)?|תאריך ביצוע)\s*[:：]\s*(.+)$/m],
];

export function visionClientFromText(text) {
  return async () => {
    const raw = {};
    for (const [key, re] of LABELS) {
      const m = String(text || "").match(re);
      if (m) raw[key] = m[1].trim();
    }
    /* מטבע יכול להופיע רק בתוך שורת הסכום — הנרמול מחפש אותו גם שם. */
    if (raw.amountText) raw.currencyText = raw.amountText;
    return raw;
  };
}
