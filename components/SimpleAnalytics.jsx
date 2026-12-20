import {
  simpleAnalyticsEnabled,
  SIMPLE_ANALYTICS_SCRIPT_SRC,
  SIMPLE_ANALYTICS_NOSCRIPT_SRC,
} from "@/lib/simpleAnalytics";

/* C7 — סקריפט SimpleAnalytics (ללא עוגיות) ב־layout הראשי.
   רכיב שרת: כשהפיילוט כבוי (ברירת המחדל) הוא לא מרנדר כלום, כך שאין
   שום עלות ואין שום בקשת רשת. כשהוא דלוק — הסקריפט הרשמי של
   SimpleAnalytics + תמונת noscript, בדיוק כפי שהשירות מתעד. */
export default function SimpleAnalytics() {
  if (!simpleAnalyticsEnabled()) return null;
  return (
    <>
      <script async src={SIMPLE_ANALYTICS_SCRIPT_SRC} />
      <noscript>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={SIMPLE_ANALYTICS_NOSCRIPT_SRC} alt="" referrerPolicy="no-referrer-when-downgrade" />
      </noscript>
    </>
  );
}
