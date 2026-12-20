/* C5 PoC — לקוח הראייה החי: Vercel AI Gateway דרך AI SDK.
 *
 * ממצא קריאת־העומק (20.12.2026): ה־AI SDK *לא* היה בשימוש בפרויקט לפני
 * ה־PoC הזה — אין שום ייבוא של ai/@ai-sdk בקוד. ה־PoC מוסיף את חבילת
 * `ai` (ו־`zod`, שכבר הייתה תלות עקיפה) ל־package.json בדיוק בשביל זה.
 *
 * למה Gateway ולא מפתח של ספק: על Vercel, ה־SDK מתאמת מול ה־Gateway
 * עם OIDC של הפריסה (VERCEL_OIDC_TOKEN מוזרק אוטומטית) — אין צורך
 * במפתח API נפרד של OpenAI/Anthropic/Google. מקומית צריך
 * AI_GATEWAY_API_KEY או VERCEL_OIDC_TOKEN; בלעדיהם הפונקציה זורקת
 * שגיאת קונפיגורציה ברורה ולא מנסה שום קריאה.
 *
 * המודל ניתן כמחרוזת של ה־Gateway ("ספק/מודל") — החלפת מודל היא שינוי
 * קונפיגורציה, לא שינוי קוד. ברירת המחדל היא מודל ראייה זול ומהיר;
 * הבחירה הסופית תיעשה ממדידת הדיוק על צילומים אמיתיים (באישור עדן). */

export const DEFAULT_GATEWAY_MODEL = "google/gemini-2.5-flash";

const PROMPT = [
  "זהו צילום מסך של אישור העברה/תשלום ישראלי (PayBox, ביט או בנק).",
  "חלץ בדיוק את מה שכתוב בצילום, בלי לנחש ובלי להשלים:",
  "- payerName: שם השולח/המעביר כפי שכתוב.",
  "- amountText: הסכום כפי שכתוב, כולל סימן מטבע ופסיקים.",
  "- currencyText: סימן/שם המטבע כפי שכתוב (ריק אם אין).",
  "- dateText: תאריך הביצוע כפי שכתוב (ריק אם אין).",
  "אם שדה לא מופיע בצילום — החזר מחרוזת ריקה עבורו.",
].join("\n");

export function gatewayConfigured(env = process.env) {
  return Boolean(env.AI_GATEWAY_API_KEY || env.VERCEL_OIDC_TOKEN);
}

/**
 * בונה visionClient חי. הייבוא של `ai` עצל בכוונה: עד שהחבילה לא
 * מותקנת/השער לא מוגדר, שאר הצינור (והטסטים) עובדים בלעדיו.
 */
export function createGatewayVisionClient({ model = DEFAULT_GATEWAY_MODEL, env = process.env } = {}) {
  if (!gatewayConfigured(env)) {
    throw new Error(
      "c5 gateway: missing AI_GATEWAY_API_KEY / VERCEL_OIDC_TOKEN — on Vercel the OIDC token is injected automatically"
    );
  }
  return async (image) => {
    const { generateObject } = await import("ai");
    const { z } = await import("zod");
    const schema = z.object({
      payerName: z.string(),
      amountText: z.string(),
      currencyText: z.string(),
      dateText: z.string(),
    });
    const { object } = await generateObject({
      model,
      schema,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: PROMPT },
            { type: "image", image: image.data, mediaType: image.mediaType || "image/png" },
          ],
        },
      ],
    });
    return object;
  };
}
