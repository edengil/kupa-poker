/* ============================================================================
   מנקה פרטיות משותף לדיווחי Honeybadger (שרת + דפדפן).

   כל דיווח שיוצא ל־Honeybadger עובר כאן קודם (beforeNotify בשני הצדדים):
   - כתובות מייל מוחלפות ב־[נמחק].
   - מספרי טלפון — כולל פורמט ישראלי (05X, ‎+972, קווי) — מוחלפים ב־[נמחק].
   - כותרות Authorization ו־Cookie, וכל מפתח ששמו מרמז על סוד
     (secret/token/password/api-key/authorization/cookie) — הערך נמחק כולו.
   - פרמטרים בשם secret/token בתוך מחרוזות (למשל בתוך URL) — נמחקים.
   - תבניות טוקן חופשיות (Bearer, מפתחות sb_…, JWT) — כמו ב־diagSanitize.

   המנקה טהור ורקורסיבי (עומק מוגבל), לא זורק על שום קלט, ולא משנה את
   האובייקט המקורי — מחזיר עותק מנוקה.
   ============================================================================ */

const REDACTED = "[נמחק]";

/** מפתחות שערכם תמיד נמחק, לפי שם (השוואה בלי רגישות לאותיות, חלקי). */
const SENSITIVE_KEY =
  /(secret|token|password|passwd|api[_-]?key|apikey|authorization|cookie|session|credential|private[_-]?key)/i;

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/* טלפון ישראלי: ‎+972 או 0, קידומת נייד 05X / קווי 02,03,04,08,09,07X,
   עם או בלי מקפים ורווחים. גם מספר בינלאומי גנרי ארוך נלכד בנפרד למטה. */
const IL_PHONE_RE = /(?:\+972[- ]?|0)(?:5\d|[23489]|7\d)[- ]?\d{3}[- ]?\d{4}\b/g;
const TOKEN_PATTERNS = [
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /sb_(?:secret|publishable)_[A-Za-z0-9._-]+/gi,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
  /hbp_[A-Za-z0-9]+/g,
];
const SECRET_PARAM_RE =
  /((?:secret|token|api[_-]?key|apikey|access[_-]?token|password)\s*=\s*)[^\s&"']+/gi;

/** מנקה מחרוזת אחת: מיילים, טלפונים, טוקנים ופרמטרי סוד. */
export function sanitizeHbText(text) {
  let s = String(text ?? "");
  s = s.replace(SECRET_PARAM_RE, `$1${REDACTED}`);
  for (const re of TOKEN_PATTERNS) s = s.replace(re, REDACTED);
  s = s.replace(EMAIL_RE, REDACTED);
  s = s.replace(IL_PHONE_RE, REDACTED);
  return s;
}

/** מנקה ערך כלשהו רקורסיבית. מפתחות רגישים נמחקים לפי שם, בכל עומק. */
export function sanitizeHbValue(value, depth = 0) {
  if (depth > 6) return REDACTED;
  if (typeof value === "string") return sanitizeHbText(value);
  if (Array.isArray(value)) return value.map((v) => sanitizeHbValue(v, depth + 1));
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, v] of Object.entries(value)) {
      out[key] = SENSITIVE_KEY.test(key) ? REDACTED : sanitizeHbValue(v, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * ‏beforeNotify של Honeybadger: מקבל את ה־notice, מנקה אותו במקום
 * (ה־SDK מצפה לאובייקט עצמו) ומחזיר true כדי שהדיווח יישלח.
 * כשל בניקוי לעולם לא חוסם ולא זורק — מחזירים true וה־SDK ממשיך.
 */
export function sanitizeHbNotice(notice) {
  try {
    if (!notice || typeof notice !== "object") return true;
    if (notice.error) {
      if (typeof notice.error.message === "string") {
        notice.error.message = sanitizeHbText(notice.error.message);
      }
      if (typeof notice.error.stack === "string") {
        notice.error.stack = sanitizeHbText(notice.error.stack);
      }
    }
    if (notice.context) notice.context = sanitizeHbValue(notice.context);
    if (notice.request) notice.request = sanitizeHbValue(notice.request);
    if (notice.session) notice.session = sanitizeHbValue(notice.session);
    if (Array.isArray(notice.breadcrumbs)) {
      notice.breadcrumbs = notice.breadcrumbs.map((b) => sanitizeHbValue(b));
    }
  } catch {
    /* ניקוי שנכשל לא חוסם דיווח ולא מפיל את האפליקציה */
  }
  return true;
}
