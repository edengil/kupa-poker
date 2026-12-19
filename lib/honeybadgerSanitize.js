/* ============================================================================
   מתאם Honeybadger מעל מנקה הפרטיות המשותף (lib/privacyScrub.js).

   פריט 6 בתוכנית השיפורים: עד האיחוד חי כאן מנקה מלא של ~681 שורות,
   כמעט זהה למנקה של Sentry, וכל תיקון פרטיות נכתב פעמיים.
   מהיום מדיניות הניקוי חיה רק בליבה המשותפת; הקובץ הזה שומר את אותו
   API בדיוק ומוסיף רק את הטיפול במבנה הייחודי ל־Honeybadger:
   ה־notice השטוח של ‎@honeybadger-io/js (נאמת מול 6.17.4) —
   name, message, stack, backtrace, cause, context, tags — ובניית
   ה־payload ‏(__buildPayload) קוראת גם url/params/session/headers/
   cgiData/details ו־__breadcrumbs מה־notice. המנקה מטפל במבנה השטוח
   הזה (וגם במבנה המקונן הישן error/request אם יופיע), ובכל שדה עליון
   נוסף. sanitizeHbNotice מנקה במקום, כפי שה־SDK מצפה מ־beforeNotify,
   וכשל בניקוי לעולם לא חוסם דיווח ולא זורק.
   ============================================================================ */

import { isSensitiveKey, scrubErrorCopy, scrubText, scrubValueWithOptions } from "./privacyScrub.js";

/** האם שם מפתח מרמז על סוד — המדיניות המשותפת של lib/privacyScrub.js. */
export const isSensitiveHbKey = isSensitiveKey;

/** מנקה מחרוזת אחת: המדיניות המשותפת של lib/privacyScrub.js. */
export const sanitizeHbText = scrubText;

/* ניקוי עמוק בפרמטרי Honeybadger ההיסטוריים: עומק 6, ‏Error בתוך ערך
   מומר ל־{name, message, stack} מנוקים, ובלי מעקב מעגלים — מגבלת
   העומק לבדה עוצרת רקורסיה מעגלית. */
export function sanitizeHbValue(value, depth = 0) {
  return scrubValueWithOptions(value, { maxDepth: 6, errorFields: true, trackSeen: false }, depth, new WeakSet());
}

/**
 * מחזיר עותק מנוקה של Error (המקור לא משתנה): message, stack, name
 * ושרשרת ה־cause רקורסיבית. משמש את reportToHoneybadger כדי שה־Error
 * עצמו יגיע ל־SDK נקי, עוד לפני beforeNotify.
 */
export function sanitizeHbError(err, depth = 0) {
  return scrubErrorCopy(err, sanitizeHbValue, depth);
}

/**
 * מנקה שרשרת cause במקום: message/stack/name של כל חוליה, רקורסיבית
 * (מוגבל עומק ומוגן מעגלים). החוליות הן בדרך כלל Error-ים — ה־payload
 * נבנה מהן ב־getCauses של ה־SDK, ולכן הניקוי חייב לגעת בשדות עצמם.
 */
function sanitizeCauseChain(cause, depth = 0, seen = new Set()) {
  if (!cause || typeof cause !== "object" || depth > 5 || seen.has(cause)) return;
  seen.add(cause);
  if (typeof cause.message === "string") cause.message = sanitizeHbText(cause.message);
  if (typeof cause.stack === "string") cause.stack = sanitizeHbText(cause.stack);
  if (typeof cause.name === "string") cause.name = sanitizeHbText(cause.name);
  if (typeof cause.cause === "string") {
    cause.cause = sanitizeHbText(cause.cause);
  } else {
    sanitizeCauseChain(cause.cause, depth + 1, seen);
  }
}

/* שדות notice עליונים שהם מחרוזות חופשיות במבנה השטוח של ה־SDK. */
const NOTICE_TEXT_FIELDS = [
  "name",
  "message",
  "stack",
  "url",
  "component",
  "action",
  "environment",
  "revision",
  "projectRoot",
  "fingerprint",
];
/* שדות notice עליונים שהם אובייקטים/מערכים שעוברים ניקוי ערכים מלא. */
const NOTICE_VALUE_FIELDS = [
  "context",
  "params",
  "session",
  "headers",
  "cgiData",
  "cgi_data",
  "details",
  "request",
  "backtrace",
  "breadcrumbs",
  "__breadcrumbs",
];

/**
 * ‏beforeNotify של Honeybadger: מקבל את ה־notice השטוח של ה־SDK, מנקה
 * אותו במקום ומחזיר true כדי שהדיווח יישלח. מכסה את message/stack,
 * שרשרת ה־cause, context, tags, ואת שדות הבקשה שה־payload נבנה מהם
 * (url/params/session/headers/cgiData/details/__breadcrumbs), וגם כל
 * שדה עליון נוסף שלא מוכר מראש. המבנה המקונן הישן (notice.error)
 * מנוקה גם הוא אם מופיע. כשל בניקוי לעולם לא חוסם ולא זורק.
 */
export function sanitizeHbNotice(notice) {
  try {
    if (!notice || typeof notice !== "object") return true;

    for (const field of NOTICE_TEXT_FIELDS) {
      if (typeof notice[field] === "string") notice[field] = sanitizeHbText(notice[field]);
    }
    for (const field of NOTICE_VALUE_FIELDS) {
      if (notice[field] !== undefined) notice[field] = sanitizeHbValue(notice[field]);
    }
    if (typeof notice.tags === "string") {
      notice.tags = sanitizeHbText(notice.tags);
    } else if (Array.isArray(notice.tags)) {
      notice.tags = notice.tags.map((t) => (typeof t === "string" ? sanitizeHbText(t) : sanitizeHbValue(t)));
    }
    /* שרשרת ה־cause: ה־payload קורא message/stack של כל חוליה דרך
       getCauses — מנקים במקום, כולל ה־originalError שה־SDK שומר. */
    sanitizeCauseChain(notice.cause);
    if (notice.originalError instanceof Error) sanitizeCauseChain(notice.originalError);
    /* מבנה מקונן ישן, אם מופיע: error.message/stack או אובייקט חופשי. */
    if (notice.error && typeof notice.error === "object") {
      if (notice.error instanceof Error || typeof notice.error.message === "string" || typeof notice.error.stack === "string") {
        sanitizeCauseChain(notice.error);
        const rest = sanitizeHbValue({ ...notice.error });
        for (const [k, v] of Object.entries(rest)) notice.error[k] = v;
      } else {
        notice.error = sanitizeHbValue(notice.error);
      }
    } else if (typeof notice.error === "string") {
      notice.error = sanitizeHbText(notice.error);
    }
    /* סריקה גנרית: כל שדה עליון שלא טופל במפורש מנוקה גם הוא, כדי
       ששדות נוספים (extra וכדומה) לא ידלפו. שדות שכבר טופלו מדולגים. */
    const handled = new Set([
      ...NOTICE_TEXT_FIELDS,
      ...NOTICE_VALUE_FIELDS,
      "tags",
      "cause",
      "originalError",
      "error",
    ]);
    for (const key of Object.keys(notice)) {
      if (handled.has(key)) continue;
      const v = notice[key];
      if (typeof v === "string") notice[key] = sanitizeHbText(v);
      else if (v && typeof v === "object") notice[key] = sanitizeHbValue(v);
    }
  } catch {
    /* ניקוי שנכשל לא חוסם דיווח ולא מפיל את האפליקציה */
  }
  return true;
}
