/* ============================================================================
   מנקה פרטיות משותף לדיווחי Honeybadger (שרת + דפדפן).

   כל דיווח שיוצא ל־Honeybadger עובר כאן קודם (beforeNotify בשני הצדדים):
   - כתובות מייל מוחלפות ב־[נמחק].
   - מספרי טלפון — כולל פורמט ישראלי (05X, ‎+972, ‎+972 (0), קווי; מקפים,
     נקודות או רווחים כמפרידים; קיבוץ ספרות 3-4 או 4-3) — מוחלפים ב־[נמחק].
     גם מספר NANP בפורמט ‎+1-XXX-XXX-XXXX נמחק.
   - כותרות Authorization ו־Cookie, וכל מפתח ששמו מרמז על סוד
     (secret/token/password/passwd/pwd/pass/auth/key/api-key/authorization/
     cookie/session/credential) — הערך נמחק כולו.
   - פרמטרים בשם רגיש בתוך מחרוזות (למשל בתוך URL) — נמחקים.
   - תבניות טוקן חופשיות (Bearer, מפתחות sb_…, hbp_…, JWT).

   מבנה ה־notice של ‎@honeybadger-io/js (נאמת מול 6.17.4): ה־notice שטוח —
   name, message, stack, backtrace, cause, context, tags — ובניית ה־payload
   ‏(__buildPayload) קוראת גם url/params/session/headers/cgiData/details
   ו־__breadcrumbs מה־notice. המנקה מטפל במבנה השטוח הזה (וגם במבנה
   המקונן הישן error/request אם יופיע), ובכל שדה עליון נוסף.

   המנקה טהור ורקורסיבי (עומק מוגבל), לא זורק על שום קלט. sanitizeHbValue
   לא משנה את האובייקט המקורי — מחזיר עותק מנוקה. sanitizeHbNotice מנקה
   במקום, כפי שה־SDK מצפה מ־beforeNotify.
   ============================================================================ */

const REDACTED = "[נמחק]";

/** מילים שמרכיבות שם מפתח רגיש (השם מפורק לחלקים לפי מפרידים וגבולות camelCase). */
const SENSITIVE_KEY_WORDS = new Set([
  "auth",
  "key",
  "pwd",
  "pass",
  "secret",
  "token",
  "password",
  "passwd",
  "session",
  "cookie",
  "authorization",
  "credential",
  "credentials",
  "apikey",
  "signature",
  "otp",
]);
/** תבניות חלקיות לשמות ארוכים שלא מתפרקים יפה לחלקים (למשל private_key). */
const SENSITIVE_KEY_SUBSTRING =
  /(secret|token|password|passwd|api[_-]?key|authorization|cookie|session|credential|private[_-]?key)/i;

/** האם שם מפתח מרמז על סוד — לפי פירוק לחלקים, ובגיבוי לפי תבנית חלקית. */
export function isSensitiveHbKey(key) {
  const parts = String(key)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((p) => p.toLowerCase());
  if (parts.some((p) => SENSITIVE_KEY_WORDS.has(p))) return true;
  return SENSITIVE_KEY_SUBSTRING.test(String(key));
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/* טלפון ישראלי: ‎+972 (עם ‎(0) אופציונלי אחריו) או 0; קידומת נייד 05X /
   קווי 02,03,04,08,09,07X; 7 ספרות המנוי בקיבוץ 3+4 או 4+3, עם מקף,
   נקודה, רווח או בלי מפריד בכלל. */
const IL_PHONE_RE =
  /(?:\+972[- .]?(?:\(0\)[- .]?|0[- .]?)?|0)(?:5\d|[23489]|7\d)[- .]?\d{3,4}[- .]?\d{3,4}\b/g;
/* מספר צפון־אמריקאי: ‎+1 ואחריו 3-3-4 ספרות עם מפרידים. */
const NANP_PHONE_RE = /\+1[- .]?\(?\d{3}\)?[- .]\d{3}[- .]\d{4}\b/g;
const TOKEN_PATTERNS = [
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /sb_(?:secret|publishable)_[A-Za-z0-9._-]+/gi,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
  /hbp_[A-Za-z0-9_-]+/g,
];
const SECRET_PARAM_RE =
  /((?:secret[_-]?key|access[_-]?token|refresh[_-]?token|api[_-]?key|apikey|signature|session|passwd|password|secret|token|auth|key|otp|pwd)\s*=\s*)[^\s&"']+/gi;

/** מנקה מחרוזת אחת: מיילים, טלפונים, טוקנים ופרמטרי סוד. */
export function sanitizeHbText(text) {
  let s = String(text ?? "");
  s = s.replace(SECRET_PARAM_RE, `$1${REDACTED}`);
  for (const re of TOKEN_PATTERNS) s = s.replace(re, REDACTED);
  s = s.replace(EMAIL_RE, REDACTED);
  s = s.replace(NANP_PHONE_RE, REDACTED);
  s = s.replace(IL_PHONE_RE, REDACTED);
  return s;
}

/** מנקה ערך כלשהו רקורסיבית. מפתחות רגישים נמחקים לפי שם, בכל עומק. */
export function sanitizeHbValue(value, depth = 0) {
  if (depth > 6) return REDACTED;
  if (typeof value === "string") return sanitizeHbText(value);
  if (value instanceof Error) {
    return {
      name: typeof value.name === "string" ? sanitizeHbText(value.name) : value.name,
      message: typeof value.message === "string" ? sanitizeHbText(value.message) : value.message,
      stack: typeof value.stack === "string" ? sanitizeHbText(value.stack) : value.stack,
    };
  }
  if (Array.isArray(value)) return value.map((v) => sanitizeHbValue(v, depth + 1));
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, v] of Object.entries(value)) {
      out[key] = isSensitiveHbKey(key) ? REDACTED : sanitizeHbValue(v, depth + 1);
    }
    return out;
  }
  return value;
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

/**
 * מחזיר עותק מנוקה של Error (המקור לא משתנה): message, stack, name
 * ושרשרת ה־cause רקורסיבית. משמש את reportToHoneybadger כדי שה־Error
 * עצמו יגיע ל־SDK נקי, עוד לפני beforeNotify.
 */
export function sanitizeHbError(err, depth = 0) {
  if (!(err instanceof Error)) return err;
  const clean = new Error(typeof err.message === "string" ? sanitizeHbText(err.message) : err.message);
  if (typeof err.name === "string") clean.name = sanitizeHbText(err.name);
  if (typeof err.stack === "string") clean.stack = sanitizeHbText(err.stack);
  if (err.cause !== undefined && depth < 5) {
    clean.cause =
      err.cause instanceof Error
        ? sanitizeHbError(err.cause, depth + 1)
        : typeof err.cause === "string"
          ? sanitizeHbText(err.cause)
          : sanitizeHbValue(err.cause);
  }
  return clean;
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
