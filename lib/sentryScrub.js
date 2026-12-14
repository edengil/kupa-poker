/* ============================================================================
   מנקה הפרטיות של Sentry — הלב של חיווט A1+B1.

   כל אירוע שגיאה וכל breadcrumb עוברים כאן לפני שליחה ל־Sentry, כדי
   ששום פרט אישי לא יעזוב את המערכת:
     · כתובות מייל ומספרי טלפון (כולל פורמטים ישראליים) מוחלפים בסימן מחיקה.
     · כותרות Authorization ו־cookies נמחקות לפי שם המפתח, בכל עומק.
     · פרמטרי secret/token ב־URL־ים מוחלפים, וגוף הבקשה (request.data)
       ו־cookies של הבקשה מושמטים לגמרי.
     · פרטי המשתמש באירוע (מייל, IP, שם משתמש) מושמטים; מזהה אטום נשאר.
     · נתיב קבוצה /g/<slug> מקוצר כמו ב־diagSanitize — ה־slug הוא מפתח גישה.

   המודול טהור: לא קורא סביבה ולא נוגע ב־SDK, כדי שאפשר יהיה לבדוק אותו
   ביחידה בלי שום אתחול.
   ============================================================================ */

/** סימן המחיקה — אותו נוסח כמו ב־lib/diagSanitize.js. */
export const SENTRY_REDACTED = "[נמחק]";

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/* מספרי טלפון: קודם הבינלאומי הישראלי (+972), אחר כך המקומי (נייד 05X
   וקווי 0X), ולבסוף כל רצף בינלאומי ארוך שמתחיל ב־+. הסדר חשוב — הרצף
   הכללי היה בולע גם את המקומי עם קידומת. */
const PHONE_RES = [
  /\+972(?:[\s.-]?\(0\))?(?:[\s.-]?\d){8,9}/g,
  /\b0(?:5\d|77|[2-4689])(?:[\s.-]?\d){7}\b/g,
  /\+\d[\d\s.-]{8,14}\d/g,
];

/* תבניות סוד בטקסט חופשי — בהשראת diagSanitize, בתוספת החלפת הערך. */
const SECRET_TEXT_RES = [
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /sb_(?:secret|publishable)_[A-Za-z0-9._-]+/gi,
  /\bhbp_[A-Za-z0-9_-]+/g,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
];

/* שם מפתח שערכו לעולם לא יוצא: התאמה חלקית על השם, באותיות קטנות. */
const SENSITIVE_KEY_RE =
  /authorization|cookie|password|passwd|pwd|pass|secret|token|api[_-]?key|apikey|session|auth|signature|otp/;

/* פרמטר שאילתה חשוד — הערך מוחלף, שם הפרמטר נשאר לצורך אבחון. */
const SENSITIVE_QUERY_RE =
  /([?&][^=&#\s]*(?:secret|token|key|password|passwd|pwd|pass|auth|session|signature|otp)[^=&#\s]*=)[^&#\s]+/gi;

function isSensitiveKey(key) {
  return SENSITIVE_KEY_RE.test(String(key).toLowerCase());
}

/* שם פרמטר URL רגיש: רחב יותר ממפתח אובייקט — כל שם שמכיל key (כולל key
   לבדו ו־secret_key/access_key) נחשב רגיש כשהוא פרמטר שאילתה. */
const SENSITIVE_QUERY_NAME_RE =
  /secret|token|key|password|passwd|pwd|pass|auth|session|signature|otp/;

function isSensitiveQueryParam(key) {
  return SENSITIVE_QUERY_NAME_RE.test(String(key).toLowerCase());
}

/** מנקה URL יחיד: פרמטרים רגישים מוחלפים וה־slug של קבוצה מקוצר. */
export function scrubSentryUrl(rawUrl) {
  const s = String(rawUrl ?? "");
  if (!s) return s;
  try {
    const u = new URL(s);
    for (const key of [...u.searchParams.keys()]) {
      if (isSensitiveQueryParam(key)) u.searchParams.set(key, SENTRY_REDACTED);
    }
    u.pathname = u.pathname.replace(/\/g\/[^/]+/g, "/g/…");
    u.hash = "";
    return u.toString();
  } catch {
    return s
      .replace(SENSITIVE_QUERY_RE, `$1${SENTRY_REDACTED}`)
      .replace(/\/g\/[^/?#\s]+/g, "/g/…")
      .split("#")[0];
  }
}

/* קיצור slug של קבוצה בכל מחרוזת — גם בנתיב יחסי ובטקסט חופשי, לא רק
   ב־URL מוחלט תקני. מקטע אחד בלבד (עוצר ב־/ ? # או רווח). */
const GROUP_SLUG_RE = /\/g\/[^/?#\s"'<>]+/g;

/** מנקה מחרוזת חופשית: URL־ים בתוכה, מיילים, טלפונים ותבניות סוד. */
export function scrubSentryString(value) {
  let s = String(value ?? "");
  s = s.replace(GROUP_SLUG_RE, "/g/…");
  s = s.replace(/https?:\/\/[^\s"'<>]+/g, (m) => scrubSentryUrl(m));
  s = s.replace(SENSITIVE_QUERY_RE, `$1${SENTRY_REDACTED}`);
  s = s.replace(EMAIL_RE, SENTRY_REDACTED);
  for (const re of PHONE_RES) s = s.replace(re, SENTRY_REDACTED);
  for (const re of SECRET_TEXT_RES) s = s.replace(re, SENTRY_REDACTED);
  return s;
}

/* ניקוי עמוק של כל ערך: מחרוזות מנוקות, וערך שמתחת למפתח רגיש מוחלף
   כולו — גם אם הוא אובייקט. עומק מוגבל ומעגלים נעצרים, כדי שמנקה לעולם
   לא יפיל את שליחת השגיאה עצמה. */
export function scrubSentryValue(value, depth = 0, seen = new WeakSet()) {
  if (typeof value === "string") return scrubSentryString(value);
  if (!value || typeof value !== "object") return value;
  /* בעומק־יתר לא מחזירים את הערך גולמי (הוא עלול להכיל סודות שלא נוקו) —
     מחזירים סמן מחיקה, כמו במנקה של Honeybadger. */
  if (depth > 8) return SENTRY_REDACTED;
  if (seen.has(value)) return SENTRY_REDACTED;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => scrubSentryValue(item, depth + 1, seen));
  }
  const out = {};
  for (const [key, val] of Object.entries(value)) {
    out[key] = isSensitiveKey(key) ? SENTRY_REDACTED : scrubSentryValue(val, depth + 1, seen);
  }
  return out;
}

/**
 * beforeSend של Sentry: מקבל אירוע ומחזיר אותו נקי.
 * מעבר לניקוי העמוק — השמטות מבניות: גוף בקשה ו־cookies נושרים לגמרי
 * (לא רק מנוקים), ופרטי זיהוי של המשתמש מושמטים.
 */
export function sentryBeforeSend(event) {
  if (!event || typeof event !== "object") return event;
  const cleaned = scrubSentryValue(event);
  if (cleaned.request && typeof cleaned.request === "object") {
    delete cleaned.request.data;
    delete cleaned.request.cookies;
    if (typeof cleaned.request.url === "string") {
      cleaned.request.url = scrubSentryUrl(cleaned.request.url);
    }
  }
  if (cleaned.user && typeof cleaned.user === "object") {
    delete cleaned.user.email;
    delete cleaned.user.ip_address;
    delete cleaned.user.username;
  }
  return cleaned;
}

/** beforeBreadcrumb של Sentry: אותה מדיניות על הודעה ועל נתוני הלחם. */
export function sentryBeforeBreadcrumb(breadcrumb) {
  if (!breadcrumb || typeof breadcrumb !== "object") return breadcrumb;
  return scrubSentryValue(breadcrumb);
}
