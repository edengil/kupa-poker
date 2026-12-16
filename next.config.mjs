/* ============================================================================
   כותרות אבטחה לכל האתר (גל 2, פריט 2.2 — ממצא I7):
   עד הגל עמדה רק HSTS מברירת־המחדל של Vercel. הבלוק האחד כאן מוסיף:
   - CSP אוכפת (עברה מ־Report-Only לאכיפה בגל השבועי 26.11.2026,
     פריט 3, אחרי עשן חי של המסכים הראשיים) — שכבת הגנה שנייה ל־2.1.
   - X-Frame-Options: DENY — אין שום הטמעת iframe לגיטימית באפליקציה.
   - X-Content-Type-Options: nosniff.
   - Referrer-Policy: same-origin — ה־slug שבנתיב (/g/<slug>) לא דולף
     בכותרת Referer לאתרים חיצוניים.

   היסטוריה: המדיניות נבנתה ממיפוי המשאבים שהאפליקציה טוענת בפועל
   (סקריפטים וסטיילים מוטמעים של Next — לכן unsafe-inline; חיבורי
   Supabase ב־https+wss; ‏Amplitude; פונטים עצמיים דרך next/font;
   תמונות data:/blob:; ‏service worker מ־/sw.js) ורצה תחילה כ־
   Content-Security-Policy-Report-Only. אחרי עשן חי של כל המסכים
   הראשיים שהוכיח ששום משאב לגיטימי לא נחסם, שונה שם הכותרת
   ל־Content-Security-Policy (אכיפה) — ערך המדיניות זהה בייטית.
   ============================================================================ */

import { withSentryConfig } from "@sentry/nextjs/config";

const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  // דומייני ה־ingest של Sentry (ארגון באזור EU) נוספו עם חיווט A1+B1 —
  // עצם ההיתר ב־CSP לא יוצר שום חיבור: הדפדפן פונה אליהם רק אם ה־SDK
  // אותחל, וזה קורה רק כשמוגדר NEXT_PUBLIC_SENTRY_DSN.
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.amplitude.com https://api.honeybadger.io https://*.ingest.sentry.io https://*.ingest.de.sentry.io",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: CSP_REPORT_ONLY },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // גופני כרטיס הסיכום (lib/cardFonts) חייבים להיכנס לחבילות הפונקציות
  // שמרנדרות אותו בשרת — @vercel/nft לא עוקב אחרי קבצים שנקראים ב־fs
  // דרך fonts.conf, אז בלי השורות האלה הגופנים לא יגיעו לפריסה והכרטיס
  // יחזור ל־tofu עברי. לאמת אחרי build בקובצי ה־.nft.json של שני הנתיבים.
  outputFileTracingIncludes: {
    "/api/cron-daily": ["./lib/cardFonts/**"],
    "/api/reports": ["./lib/cardFonts/**"],
  },
  // מעברי מסך חלקים בין טאבים (React ViewTransition) — נוסף 2026-10-16
  experimental: { viewTransition: true },
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
};

/* עטיפת Sentry לבנייה (חיווט A1+B1): מופעלת רק כשמוגדר SENTRY_AUTH_TOKEN
   בסביבת הבנייה — רק אז יש מה להעלות (source maps) והעטיפה בטוחה.
   בלי טוקן ה־export הוא הקונפיג הרגיל בייטית, כך שהבנייה של היום לא
   משתנה ולא יכולה ליפול בגלל Sentry. האתחול בזמן ריצה לא תלוי בעטיפה
   הזאת בכלל — הוא חי בקבצי instrumentation/sentry.*.config ומושער
   ב־NEXT_PUBLIC_SENTRY_DSN. ה־org/project נקראים ע"י התוסף עצמו
   מהמשתנים הסטנדרטיים SENTRY_ORG / SENTRY_PROJECT. */
export default process.env.SENTRY_AUTH_TOKEN
  ? withSentryConfig(nextConfig, {
      silent: true,
      sourcemaps: { delete: true },
    })
  : nextConfig;
