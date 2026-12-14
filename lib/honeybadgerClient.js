"use client";

import Honeybadger from "@honeybadger-io/js";
import { sanitizeHbNotice } from "./honeybadgerSanitize.js";

/* ============================================================================
   חיווט Honeybadger בדפדפן (פריט A2, צד לקוח).

   - פעיל רק כשמוגדר NEXT_PUBLIC_HONEYBADGER_API_KEY. המפתח של פרויקט
     Honeybadger מיועד להטמעה בצד לקוח, והוא נקרא כאן בהפניה סטטית
     (רק ככה Next מחליף את הערך בבילד של הדפדפן).
   - בלי מפתח: no-op מוחלט, שום SDK לא מאותחל.
   - ה־SDK של הדפדפן לוכד בעצמו שגיאות חלון שלא נתפסו
     (window.onerror / unhandledrejection) — אותן שגיאות ש־DiagCapture
     כבר שולח ל־/api/diag. לא נוסף כאן לוכד ידני ולא משתנה שום UX:
     גבול השגיאה הקיים (AppErrorBoundary) ממשיך להציג את אותו מסך.
   - כל דיווח עובר את אותו מנקה פרטיות של השרת (beforeNotify).
   ============================================================================ */

let initialized = false;

/** מאתחל את Honeybadger בדפדפן פעם אחת. כשל באתחול לא זורק. */
export function initHoneybadgerClient() {
  if (initialized || typeof window === "undefined") return false;
  const apiKey = process.env.NEXT_PUBLIC_HONEYBADGER_API_KEY;
  if (!apiKey) return false;
  initialized = true;
  try {
    Honeybadger.configure({
      apiKey,
      // בצד הלקוח אין VERCEL_ENV; הסביבה נגזרת ממצב הבילד של Next
      environment: process.env.NODE_ENV === "production" ? "production" : "development",
      beforeNotify: sanitizeHbNotice,
    });
    return true;
  } catch {
    return false;
  }
}
