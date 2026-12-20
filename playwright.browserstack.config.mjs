import { defineConfig } from "@playwright/test";
import {
  BROWSERSTACK_CORE_DEVICES,
  buildBrowserStackEndpoint,
  browserStackCredentials,
} from "./e2e-browserstack/caps.mjs";

/* B9 — קונפיג BrowserStack נפרד לגמרי מהקונפיג המקומי (playwright.config.mjs).
   ריצה לילית / טרום־שחרור בלבד — לא שער PR (מקבילית אחת, מכשירים אמיתיים).
   בלי BROWSERSTACK_USERNAME / BROWSERSTACK_ACCESS_KEY בסביבה, הפרויקטים
   נטענים ו־--list עובד, אבל כל בדיקה מדלגת על עצמה (skip) — ההרצה
   הראשונה האמיתית דורשת מפתחות חשבון. ראו docs/browserstack-suite.md.

   ה־webServer זהה לדפוס המקומי: next dev על פורט ייעודי מול /preview
   (בלי Supabase / וואטסאפ). שימו לב: שרת מקומי אינו נגיש ממכשירי
   BrowserStack בלי BrowserStack Local — בריצה אמיתית מריצים מול כתובת
   נגישה (BROWSERSTACK_TARGET_URL, למשל פריסת preview של Vercel) או עם
   Local מופעל; ברירת המחדל כאן היא ה־preview המקומי למבנה בלבד. */

const PORT = Number(process.env.E2E_PORT || 3100);
const TARGET = process.env.BROWSERSTACK_TARGET_URL || `http://127.0.0.1:${PORT}`;
const hasKeys = Boolean(browserStackCredentials());

export default defineConfig({
  testDir: "e2e-browserstack",
  testMatch: "**/*.spec.js",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1, // מקבילית אחת — מכשירים אמיתיים, לפי תוכנית העבודה
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: TARGET,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "he-IL",
    colorScheme: "dark",
  },
  projects: BROWSERSTACK_CORE_DEVICES.map((d) => {
    const wsEndpoint = buildBrowserStackEndpoint(d);
    return {
      name: d.name,
      use: wsEndpoint
        ? { connectOptions: { wsEndpoint } }
        : {
            /* בלי מפתחות אין נקודת חיבור; הבדיקות מדלגות ב־beforeAll.
               ה־viewport כאן הוא fallback מבני בלבד כדי ש־--list יעבוד. */
            viewport: { width: 393, height: 852 },
          },
    };
  }),
  // שרת מקומי נדרש רק כשאין יעד חיצוני ויש מפתחות/מבנה מקומי.
  webServer: process.env.BROWSERSTACK_TARGET_URL
    ? undefined
    : {
        command: `npx next dev -H 127.0.0.1 -p ${PORT}`,
        url: `http://127.0.0.1:${PORT}/preview`,
        reuseExistingServer: !process.env.CI,
        timeout: 180_000,
      },
});

// אזהרת קונסול ידידותית — לא שגיאה: הקונפיג תקין גם בלי מפתחות.
if (!hasKeys) {
  console.warn(
    "[browserstack] BROWSERSTACK_USERNAME / BROWSERSTACK_ACCESS_KEY חסרים — הסוויטה תדלג על עצמה (skip) עד שיוגדרו."
  );
}
