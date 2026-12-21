import * as Sentry from "@sentry/nextjs";
import { getSentryDsn } from "./sentryOptions.js";

/* ============================================================================
   ‏check-ins של Sentry Crons (פריט B4, שלב הגירה 2 — dual-ping) —
   מקבילים ל־check-ins של Honeybadger ב־lib/honeybadgerCheckin.js, באותה
   סמנטיקה בדיוק: check-in יחיד עם status:'ok' בסוף ריצה תקינה (heartbeat),
   ‏fail-open מלא — כשל פינג לעולם לא משפיע על הריצה שעליה הוא מדווח.

   ה־monitors נוצרים ב־upsert מהקוד: ה־monitorConfig המצורף לכל פינג
   יוצר/מעדכן את ה־monitor ב־Sentry בריצה הראשונה (אין צורך בטוקן API
   או בצעד דשבורד). ההגדרות לפי תוכנית ההגירה B4 סעיף 2:
     - kupa-cron-daily:‏ crontab ‏`0 5,6 * * *` UTC (שני היריים של
       vercel.json — הירי שאינו 08:00־ישראל יוצא ב־skipped בלי פינג,
       בדיוק כמו מול Honeybadger, ולכן הלוח חייב לכלול את שניהם),
       ‏checkinMargin 15 ד׳, ‏failureIssueThreshold 1.
     - kupa-wa-reminders: אינטרוול 2 דקות (pg_cron), ‏checkinMargin 5 ד׳,
       ‏failureIssueThreshold 3 (מניעת רעש מאתחולי pg_cron).
   ‏environment: ה־SDK שולח ‏production כברירת מחדל כשלא הוגדר אחר
   (buildSentryOptions לא מגדיר environment) — תואם את התוכנית.

   מושער־DSN כמו שאר חיווט ה־Sentry (lib/sentryReport.js): בלי
   NEXT_PUBLIC_SENTRY_DSN — ‏no-op מוחלט, לא קוראים ל־SDK בכלל.

   ‏Honeybadger ממשיך במקביל (dual-ping) עד סוף תקופת האימות של
   התוכנית והכרעת עדן — שום דבר כאן לא נוגע בחיווט הקיים.
   ============================================================================ */

export const SENTRY_MONITOR_CRON_DAILY = {
  slug: "kupa-cron-daily",
  monitorConfig: {
    schedule: { type: "crontab", value: "0 5,6 * * *" },
    checkinMargin: 15,
    timezone: "UTC",
    failureIssueThreshold: 1,
    recoveryThreshold: 1,
  },
};

export const SENTRY_MONITOR_WA_REMINDERS = {
  slug: "kupa-wa-reminders",
  monitorConfig: {
    schedule: { type: "interval", value: 2, unit: "minute" },
    checkinMargin: 5,
    timezone: "UTC",
    failureIssueThreshold: 3,
    recoveryThreshold: 1,
  },
};

/**
 * יורה check-in ‏ok אחד ל־Sentry Crons עבור monitor נתון (heartbeat,
 * עם upsert של הגדרת ה־monitor). מחזיר true אם נמסר ל־SDK, false
 * כשאין DSN או כשהשיגור נכשל — לא זורק לעולם.
 * @param {{slug: string, monitorConfig: object}} monitor
 * @param {object} [deps] הזרקה לטסטים: { captureCheckInImpl }
 */
export function pingSentryCheckin(monitor, deps = {}) {
  try {
    if (!getSentryDsn()) return false;
    const captureCheckIn = deps.captureCheckInImpl || Sentry.captureCheckIn;
    if (typeof captureCheckIn !== "function") return false;
    const result = captureCheckIn(
      { monitorSlug: monitor.slug, status: "ok" },
      monitor.monitorConfig,
    );
    /* גרסאות SDK מסוימות מחזירות promise — כשל אסינכרוני שלו לא יכול
       להפוך ל־unhandled rejection שיפיל את הנתיב המדווח. */
    if (result && typeof result.catch === "function") result.catch(() => {});
    return true;
  } catch {
    return false;
  }
}

/** פינג סיום־הצלחה של /api/cron-daily ל־Sentry Crons. */
export function pingCronDailySentryCheckin(deps) {
  return pingSentryCheckin(SENTRY_MONITOR_CRON_DAILY, deps);
}

/**
 * וריאנט «settled» של פינג ה־check-in: כמו pingSentryCheckin, אבל מחכה
 * ל־Sentry.flush לפני החזרה — כדי שהשיגור באמת ייצא לפני שה־invocation
 * של הסרברלס מסתיים. מיועד לנתיב היומי (cron-daily), שיורה פעם אחת ביום
 * כהצהרה האחרונה לפני החזרת התשובה: כ־fire-and-forget ה־check-in נרשם
 * בתור ה־SDK והלך לאיבוד כשהתהליך הוקפא, והמוניטור היומי מעולם לא נוצר
 * (אומת 21.12.2026 — flush מפורש מסר את ה־check-in, void בלי flush לא).
 * fail-open מלא — מחזיר true רק אם ה־check-in נמסר ל־SDK וה־flush לא
 * דיווח כשל; לא זורק לעולם, ובלי DSN הוא no-op מוחלט כמו המקורי.
 * @param {{slug: string, monitorConfig: object}} monitor
 * @param {object} [deps] הזרקה לטסטים: { captureCheckInImpl, flushImpl }
 */
export async function pingSentryCheckinSettled(monitor, deps = {}) {
  try {
    if (!getSentryDsn()) return false;
    const captureCheckIn = deps.captureCheckInImpl || Sentry.captureCheckIn;
    if (typeof captureCheckIn !== "function") return false;
    const result = captureCheckIn(
      { monitorSlug: monitor.slug, status: "ok" },
      monitor.monitorConfig,
    );
    /* כמו בווריאנט הסינכרוני: promise נדחה של ה־SDK לא יכול להפוך
       ל־unhandled rejection; ה־flush שמתחת הוא שימתין לשיגור בפועל. */
    if (result && typeof result.catch === "function") result.catch(() => {});
    const flush = deps.flushImpl || Sentry.flush;
    if (typeof flush === "function") {
      const flushed = await flush(2000);
      if (flushed === false) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** פינג סיום־הצלחה «settled» של /api/cron-daily ל־Sentry Crons. */
export function pingCronDailySentryCheckinSettled(deps) {
  return pingSentryCheckinSettled(SENTRY_MONITOR_CRON_DAILY, deps);
}

/** פינג סיום־הצלחה של /api/wa-reminders ל־Sentry Crons. */
export function pingWaRemindersSentryCheckin(deps) {
  return pingSentryCheckin(SENTRY_MONITOR_WA_REMINDERS, deps);
}
