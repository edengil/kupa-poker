/* ============================================================================
   C7 — פיילוט SimpleAnalytics: מדידת צפיות נקיית־עוגיות כקו בסיס עצמאי
   מול Amplitude (שנשאר כלי המוצר). ברירת המחדל: כבוי. ההטמעה נדלקת רק
   כש־NEXT_PUBLIC_SA_ENABLED=1 מוגדר בסביבה (Vercel) — בלי הדגל, שום
   סקריפט לא נטען ושום בקשה לא יוצאת ל־SimpleAnalytics.
   תוכנית המדידה וקריטריון הפסק: docs/simpleanalytics-pilot.md
   ============================================================================ */

export const SIMPLE_ANALYTICS_SCRIPT_SRC = "https://scripts.simpleanalyticscdn.com/latest.js";
export const SIMPLE_ANALYTICS_NOSCRIPT_SRC = "https://queue.simpleanalyticscdn.com/noscript.gif";

/* שער ההפעלה היחיד של הפיילוט. רק הערך "1" מדליק — כל ערך אחר (כולל
   חסר, "true", "0") משאיר כבוי, כדי שהדלקה תהיה מעשה מכוון אחד. */
export function simpleAnalyticsEnabled(env = process.env) {
  return env.NEXT_PUBLIC_SA_ENABLED === "1";
}
