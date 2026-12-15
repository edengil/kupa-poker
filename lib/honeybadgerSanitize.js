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

/* החלקים חסומים באורך (64/253 לפי RFC) — בלי החסימה, רצף ארוך בלי @
   גורם ל־backtracking ריבועי של ה־+ הבלתי־חסום. */
const EMAIL_RE = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}/g;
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
/* --- זוגות מפתח=ערך בטקסט חופשי (Issue #42) --------------------------------
   ה־SECRET_PARAM_RE הישן כיסה רק `key=` ובלי גבול־מילה (היה פוגע גם
   ב־monkey=). כאן מזהים זוגות בכל הצורות הנפוצות: `key=value`,
   ‏`key: value` ו־JSON ‏`"key": "value"` (מפתח ו/או ערך במרכאות).
   שם המפתח והמפריד נשמרים; רק הערך מוחלף.
   אוצר המילים מדורג (memo של Senior #2, Issue #42):
   · מפתחות חזקים (password, ‏secret, ‏token, ‏authorization, ‏credential,
     וצורות צמודות כמו access_token, ‏client_secret, ‏private_key,
     ‏service_role_key) — נמחקים בכל צורה (=, ‏:, מרכאות).
   · מפתחות חלשים (key, ‏pass, ‏auth, ‏session, ‏code כשהם לבדם) — נמחקים
     רק בצורת JSON־מרכאות או בצורת =, ולעולם לא ב־`key: prose` בלי
     מרכאות.
   ההתאמה היא לפי חלקי־מילה בלבד, לעולם לא לפי תת־מחרוזת — ולכן
   author/compass/passage/secretary אינם נמחקים.
   ערכים שאינם סודות לעולם לא נמחקים, גם תחת מפתח חזק: null, ‏undefined,
   ‏true, ‏false, ‏missing, ‏empty, ‏none, או סטטוס HTTP תלת־ספרתי חשוף
   (ולכן `token_exchange:403` ו־`session: null` שורדים כמו שהם). */
const KV_STRONG_PARTS = new Set([
  "authorization",
  "authentication",
  "cookie",
  "password",
  "passwd",
  "passphrase",
  "pwd",
  "secret",
  "token",
  "apikey",
  "signature",
  "otp",
  "credential",
  "credentials",
]);
const KV_STRONG_COMPACT = new Set([
  "authorization",
  "authentication",
  "cookie",
  "password",
  "passwd",
  "passphrase",
  "pwd",
  "secret",
  "token",
  "accesstoken",
  "refreshtoken",
  "secretkey",
  "apikey",
  "signature",
  "otp",
  "credential",
  "credentials",
  "privatekey",
  "clientsecret",
  "apppassword",
  "servicerolekey",
]);
const KV_WEAK_PARTS = new Set(["key", "pass", "auth", "session", "code"]);
const KV_SKIP_VALUES = new Set(["null", "undefined", "true", "false", "missing", "empty", "none"]);

/** מדרג מפתח זוג: "strong", ‏"weak" או null (לא רגיש). */
function kvKeyTier(key) {
  const parts = String(key)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((p) => p.toLowerCase());
  if (parts.some((p) => KV_STRONG_PARTS.has(p))) return "strong";
  const compact = String(key).toLowerCase().replace(/[^a-z0-9]/g, "");
  if (KV_STRONG_COMPACT.has(compact)) return "strong";
  /* מפתח x-‎ מורכב (x-api-key, ‏x-access-token, ‏xapikey): השארית אחרי
     ה־x היא צורה חזקה מוכרת — חזק, כדי שגם צורת נקודתיים תימחק.
     הבדיקה קודמת לדרג החלש, אחרת ה־key של x-api-key עוצר אותה שם. */
  if (parts[0] === "x" && parts.length > 1) {
    const rest = parts.slice(1);
    if (rest.some((p) => KV_STRONG_PARTS.has(p))) return "strong";
    if (KV_STRONG_COMPACT.has(rest.join(""))) return "strong";
  }
  if (compact.startsWith("x") && KV_STRONG_COMPACT.has(compact.slice(1))) return "strong";
  if (parts.some((p) => KV_WEAK_PARTS.has(p))) return "weak";
  if (KV_WEAK_PARTS.has(compact)) return "weak";
  /* אין fallback של תת־מחרוזת (תיקון Junior, Issue #42): ה־fallback קידם
     כל שם שמכיל secret/token לתת־מחרוזת לדרג חזק, ומחק פרוזה תמימה
     כמו `secretary: Jane` ו־`tokenize=abc` — בניגוד לכלל חלקי־המילה
     ובא־סימטריה מול מנקה ה־Sentry. */
  return null;
}

/** ערך שאינו סוד (מילת־מצב או סטטוס HTTP תלת־ספרתי) — לא נמחק לעולם. */
function isSkippableKvValue(value) {
  const v = String(value).trim().toLowerCase();
  return KV_SKIP_VALUES.has(v) || /^\d{3}$/.test(v);
}

/* code/state כפרמטרי שאילתה נמחקים רק בנתיבי /callback (כלל מצומצם של
   ה־memo); כזוג חופשי רגיל או בנתיב אחר הם נשמרים. */
function isRouteScopedBlocked(key, full, offset) {
  const k = String(key).toLowerCase();
  if (k !== "code" && k !== "state") return false;
  const prev = full[offset - 1];
  if (prev !== "?" && prev !== "&") return false;
  /* הסריקה אחורה חסומה ל־512 תווים (תיקון QA, Issue #42): בלי החסימה,
     טוקן ארוך בלי רווחים עם הרבה code=/state= עלה O(n²) והקפיא את
     המדווח עצמו לשניות. נתיב /callback אמיתי תמיד בתוך החלון הזה. */
  let start = offset;
  const floor = Math.max(0, offset - 512);
  while (start > floor && !/\s/.test(full[start - 1])) start--;
  const token = full.slice(start, offset);
  if (token.includes("/callback")) return false;
  /* תיקון Issue #44: חסימה רק בהקשר שאילתה אמיתי — הטוקן שלפני הזוג
     מכיל ? וחלקו שלפני ה־? נראה כנתיב/מארח (מכיל / או .). שרשור &
     בטקסט חופשי (code=AAA&code=BBB) אין בו ? כלל, ולכן המופעים
     החוזרים הם זוגות חופשיים ונמחקים כמו המופע הראשון; קודם לכן
     כל מופע אחרי & נחשב בטעות לפרמטר שאילתה של URL ונשמר חשוף. */
  const qIdx = token.indexOf("?");
  if (qIdx === -1) return false;
  /* סבבי QA של Issue #44: החלק שלפני ה־? חייב להיראות כנתיב/מארח
     אמיתי, אחרת זוג חופשי קודם יכול להבריח ? מזויף בתוך ערכו
     (note=foo/bar?x=1&code=SECRET, ‏note:foo/bar?…, ‏{"note":"foo/bar?…)
     ולייצר הקשר־שאילתה מדומה שמשמר את המופע החוזר חשוף. לכן מאשרים
     רק: נתיב שמתחיל ב־/, סכימה מפורשת scheme://, או מקטע־ראשון
     דמוי־מארח (תוויות עם נקודה, נמל מספרי אופציונלי). כל צורה אחרת
     היא טקסט חופשי — והזוג נמחק. */
  const preQuery = token.slice(0, qIdx);
  if (preQuery.startsWith("/")) return true;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(preQuery)) return true;
  const firstSegment = preQuery.split("/")[0];
  return /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(:\d+)?$/.test(firstSegment);
}

/* ערך בצורת אישור־גישה תחת מפתח חלש עם נקודתיים: מזהה־מושב, OTP מספרי
   או טוקן מעורב ארוך — נמחק גם בלי מרכאות ובלי = (תיקון QA, Issue #42).
   מילת פרוזה קצרה (pending, ‏active, ‏hunter2 בודד) שורדת. */
function isCredentialShapedValue(value) {
  const v = String(value);
  if (/^\d{4,}$/.test(v)) return true;
  return (
    v.length >= 10 &&
    /^[A-Za-z0-9._~+/=-]+$/.test(v) &&
    /[A-Za-z]/.test(v) &&
    /\d/.test(v)
  );
}

/* ערך במרכאות קודם (יכול להכיל רווחים), אחר כך ערך רגיל שנעצר ברווח,
   &, מרכאה, פסיק, נקודה־פסיק, סוגר סוגר או ? — העצירה ב־? חשובה:
   בלעדיה הזוג המזויף `https:` היה בולע לתוך ערכו את פרמטרי השאילתה
   האמיתיים של ה־URL. סימן מחיקה קיים נתפס כערך שלם, כדי שמחיקה
   קודמת (למשל Bearer) לא תישבר. */
const KV_QUOTED_VALUE_RE = /(["']?)([A-Za-z0-9_.\-]{1,64})\1(\s*[:=]\s*)(["'])([^"']*?)\4/g;
const KV_PLAIN_VALUE_RE =
  /(["']?)([A-Za-z0-9_.\-]{1,64})\1(\s*[:=]\s*)(\[נמחק\]|[^\s&"',;}\]\)<?]+)/g;

/* sig כפרמטר שאילתה בלבד (אחרי ? או &) — שם מדויק, לא מפתח חופשי. */
function isSigQueryPair(key, full, offset) {
  if (String(key).toLowerCase() !== "sig") return false;
  const prev = full[offset - 1];
  return prev === "?" || prev === "&";
}

/* JSON בורח (escaped) בתוך מחרוזת — ‏`{\"password\": \"hunter2\"}` בתוך
   הודעת שגיאה (תיקון QA, Issue #42): המרכאות הן \" ולכן צורות ה־JSON
   הרגילות לא תופסות. מפתח בכל דרג נמחק בצורה הזו, כמו בצורת מרכאות. */
const KV_ESCAPED_VALUE_RE =
  /(\\")([A-Za-z0-9_.\-]{1,64})(\\")(\s*:\s*)(\\")((?:[^"\\]|\\.)*?)(\\")/g;

function scrubKvPairs(s) {
  s = s.replace(KV_ESCAPED_VALUE_RE, (m, q1, key, q2, sep, q3, content, q4) => {
    if (!kvKeyTier(key)) return m;
    if (isSkippableKvValue(content)) return m;
    return `${q1}${key}${q2}${sep}${q3}${REDACTED}${q4}`;
  });
  /* צורת מרכאות: הערך במרכאות, ולכן גם מפתח חלש נמחק בה. */
  s = s.replace(KV_QUOTED_VALUE_RE, (m, q, key, sep, vq, content, offset, full) => {
    if (!kvKeyTier(key) && !isSigQueryPair(key, full, offset)) return m;
    if (isSkippableKvValue(content)) return m;
    if (isRouteScopedBlocked(key, full, offset)) return m;
    return `${q}${key}${q}${sep}${vq}${REDACTED}${vq}`;
  });
  /* צורה רגילה: מפתח חלש נמחק רק עם = או עם מפתח במרכאות — לא ב־`: prose`,
     למעט ערך בצורת אישור־גישה (מזהה/OTP), שנמחק גם אחרי נקודתיים. */
  s = s.replace(KV_PLAIN_VALUE_RE, (m, q, key, sep, val, offset, full) => {
    let tier = kvKeyTier(key);
    if (!tier && isSigQueryPair(key, full, offset)) tier = "strong";
    if (!tier) return m;
    if (isSkippableKvValue(val)) return m;
    if (tier === "weak" && !sep.includes("=") && !q && !isCredentialShapedValue(val)) return m;
    if (isRouteScopedBlocked(key, full, offset)) return m;
    return `${q}${key}${q}${sep}${REDACTED}`;
  });
  return s;
}

/* פרמטרי פרגמנט ב־URL שבתוך טקסט (#access_token=… בזרימת OAuth implicit):
   למנקה הזה אין מנתח URL, והפרגמנט דלף כמו שהוא (תיקון QA, Issue #42).
   שם רגיש בתוך הפרגמנט נמחק, שאר הפרגמנט נשמר. */
const FRAGMENT_PARAM_RE = /#([A-Za-z0-9_.\-]{1,64})=([^\s&"'<>]+)/g;

function scrubFragmentParams(s) {
  return s.replace(FRAGMENT_PARAM_RE, (m, key, val) => {
    if (!kvKeyTier(key) && !isSensitiveHbKey(key)) return m;
    if (isSkippableKvValue(val)) return m;
    return `#${key}=${REDACTED}`;
  });
}

/* --- כותרות וסכימות הרשאה (Issue #42 סבב 2) --------------------------------
   ערך Authorization יכול להיות רב־מילים (Basic <token>, ‏Digest …) —
   ניקוי זוג רגיל בולע רק את המילה הראשונה. לכן: שורת־כותרת שמתחילה
   ב־Authorization:/Cookie:/Set-Cookie: נמחקת עד סוף השורה; סכימת
   Basic/Digest של Authorization נמחקת גם באמצע שורה; ובכל מקום
   בטקסט — אסימון ה־Basic וערך ה־response של Digest לא שורדים.
   אזכור בפרוזה בלי נקודתיים (the authorization header was missing)
   אינו נוגע. כל התבניות חסומות/ליניאריות. */
const HEADER_LINE_RE = /^([ \t]*["']?)(authorization|cookie|set-cookie)([ \t]*:[ \t]*)[^\r\n]*/gim;
const AUTH_SCHEME_LINE_RE = /\b(authorization|cookie|set-cookie)([ \t]*:[ \t]*)(?:Basic|Digest)\b[^\r\n]*/gi;
/* אסימון Basic נמחק רק כשהוא בצורת base64 אמינה (8+ תווים וגם ספרה,
   סימן +/= או אותיות מעורבות) — מילה אנגלית רגילה אחרי Basic
   ("Basic math", "Basic authentication failed") היא פרוזה ושורדת
   (תיקון QA, Issue #42). */
const BASIC_CRED_RE = /\bBasic[ \t]+([A-Za-z0-9+/=_-]{8,})/gi;
const DIGEST_RESPONSE_QUOTED_RE = /(\bDigest\b[^\r\n]{0,300}?\bresponse[ \t]*=[ \t]*)"[^"]*"/gi;
const DIGEST_RESPONSE_PLAIN_RE = /(\bDigest\b[^\r\n]{0,300}?\bresponse[ \t]*=[ \t]*)[A-Za-z0-9._~+/=-]+/gi;

function isBasicCredShaped(tok) {
  return /\d/.test(tok) || /[+/=]/.test(tok) || (/[a-z]/.test(tok) && /[A-Z]/.test(tok));
}

function scrubAuthHeadersAndSchemes(s) {
  s = s.replace(HEADER_LINE_RE, (m, pre, name, sep) => `${pre}${name}${sep}${REDACTED}`);
  s = s.replace(AUTH_SCHEME_LINE_RE, (m, name, sep) => `${name}${sep}${REDACTED}`);
  s = s.replace(DIGEST_RESPONSE_QUOTED_RE, `$1"${REDACTED}"`);
  s = s.replace(DIGEST_RESPONSE_PLAIN_RE, `$1${REDACTED}`);
  s = s.replace(BASIC_CRED_RE, (m, tok) => (isBasicCredShaped(tok) ? `Basic ${REDACTED}` : m));
  return s;
}

/* userinfo ב־URL־ים שבתוך טקסט (scheme://user:pass@host): הסיסמה
   נמחקת וה־host נשמר — בלי זה תבנית המייל בולעת את pass@host כולו. */
/* שם הסכימה חסום ב־32 תווים — סכימה בלתי־חסומה לפני :// היא ריבועית. */
const URL_USERINFO_RE = /([A-Za-z][A-Za-z0-9+.-]{0,31}:\/\/)[^\s/?#@]+@/g;

function scrubUrlUserinfoInText(s) {
  return s.replace(URL_USERINFO_RE, `$1${REDACTED}@`);
}

/* --- טוקנים במקטעי נתיב של URL (Issue #42, מעודכן לפי memo של Senior #2) ---
   כללי המחיקה, מהמעוגן אל הכללי:
   0. צורת RSVP: מקטע אחד בצורת `seg8+.seg16+` (שני חלקי base64url) —
      צורת הטוקן של /api/rsvp-confirm — נמחק תמיד.
   1. מקטע אטום כללי — נמחק רק אם מתקיימים כולם: אורך 20+, תווי
      [A-Za-z0-9_-] בלבד, אות וספרה גם יחד, אינו מילים־באותיות־קטנות־
      מופרדות־מקפים (payment-reminders, ‏settlement-closed, ‏cron-daily
      הם נתיבים אמיתיים), ואינו המקטע שאחרי /w/, ‏/api/, ‏/preview/
      או /auth/.
   2. מקטע שבא מיד אחרי מקטע־מפתח (reset/invite/verify/token/auth/…) —
      נמחק רק אם אורכו 8+ ויש בו ספרה, מקף, קו־תחתון או אותיות מעורבות,
      או שאורכו 12+. מילות־נתיב מוכרות (login, callback, register…)
      לעולם לא נמחקות במסלול הזה, ולכן /auth/login שורד.
   מקטע מקודד־אחוזים (%) מדולג — הוא כבר עבר ניקוי.
   בנוסף, כללי שאילתה מצומצמי־נתיב בלבד: פרמטר t נמחק רק בנתיב שמסתיים
   ב־/api/rsvp-confirm, ופרמטרים code/state נמחקים רק בנתיב שמכיל
   /callback. פרמטרים תמימים (page, keep, force, live, a, q…) לא נוגעים.
   וגם: נתיב קבוצה /g/<slug> מקוצר כמו ב־Sentry — ה־slug הוא מפתח גישה
   (עד Issue #42 המנקה הזה לא טיפל בו בכלל). */
const PATH_TOKEN_KEYWORDS = new Set([
  "reset",
  "reset-password",
  "password-reset",
  "invite",
  "invitation",
  "verify",
  "verification",
  "confirm",
  "confirmation",
  "activate",
  "activation",
  "token",
  "tokens",
  "auth",
  "magic",
  "magic-link",
  "unsubscribe",
  "recover",
  "recovery",
]);
const PATH_ROUTE_WORDS = new Set([
  "login",
  "logout",
  "register",
  "signup",
  "sign-in",
  "sign-up",
  "signin",
  "callback",
  "refresh",
  "revoke",
  "profile",
  "settings",
  "home",
  "index",
  "new",
  "create",
  "edit",
  "delete",
  "update",
  "list",
  "view",
  "email",
  "phone",
  "sms",
  "code",
  "link",
  "success",
  "error",
  "done",
  "pending",
  "expired",
  "password",
  "account",
  "security",
  "oauth",
  "google",
  "apple",
  "facebook",
  "github",
  "microsoft",
  "sso",
  "mfa",
  "authenticate",
  "authorize",
  "session",
  "verify",
  "confirm",
  "reset",
]);

/* צורת הטוקן של RSVP: שני חלקי base64url, הראשון 8+ והשני 16+. */
const RSVP_SEGMENT_RE = /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}$/;
/* מקטעים שאחריהם הכלל האטום הכללי לא חל (המקטע הבא הוא שם/נתיב רגיל). */
const OPAQUE_PREV_EXCLUDED = new Set(["w", "api", "preview", "auth"]);

function isOpaquePathSegment(core, prevLower) {
  if (OPAQUE_PREV_EXCLUDED.has(prevLower)) return false;
  if (core.length < 20) return false;
  if (!/^[A-Za-z0-9_-]+$/.test(core)) return false;
  if (!(/[A-Za-z]/.test(core) && /\d/.test(core))) return false;
  /* מילים באותיות קטנות שמופרדות במקפים הן נתיב קריא, לא טוקן */
  if (/^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(core)) return false;
  return true;
}

function isKeywordPathSegment(core) {
  if (core.length < 8) return false;
  if (PATH_ROUTE_WORDS.has(core.toLowerCase())) return false;
  if (/^\d+$/.test(core)) return false;
  if (/\d/.test(core) || /[-_]/.test(core) || (/[a-z]/.test(core) && /[A-Z]/.test(core))) return true;
  return core.length >= 12;
}

/* מנקה מקטע יחיד; סימני פיסוק של סוף משפט (נקודה, סוגר…) נשמרים. */
function scrubPathSegment(seg, prevLower) {
  if (!seg || seg.includes("%")) return seg;
  const suffixMatch = seg.match(/[.,;:!?)\]}]+$/);
  const suffix = suffixMatch ? suffixMatch[0] : "";
  const core = suffix ? seg.slice(0, -suffix.length) : seg;
  if (!core) return seg;
  if (RSVP_SEGMENT_RE.test(core)) return `${REDACTED}${suffix}`;
  if (isOpaquePathSegment(core, prevLower)) return `${REDACTED}${suffix}`;
  if (PATH_TOKEN_KEYWORDS.has(prevLower) && isKeywordPathSegment(core)) {
    return `${REDACTED}${suffix}`;
  }
  return seg;
}

/** מנקה את מקטעי הטוקן בנתיב (רצף מקטעים שמתחיל ב־/). */
function scrubPathname(pathname) {
  const parts = String(pathname).split("/");
  let prev = "";
  return parts
    .map((seg) => {
      const cleaned = scrubPathSegment(seg, prev);
      prev = seg.toLowerCase();
      return cleaned;
    })
    .join("/");
}

/* נתיב בתוך טקסט חופשי — כולל נתיב של URL מלא, שהרצף תופס מתחילתו. */
const FREE_PATH_RE = /(?:\/[^\s"'<>\/?#]+)+\/?/g;

function scrubFreePaths(s) {
  return s.replace(FREE_PATH_RE, (m) => scrubPathname(m));
}

/* כללי שאילתה מצומצמי־נתיב בתוך טקסט חופשי: t רק אחרי
   /api/rsvp-confirm, ‏code/state רק בנתיב שמכיל /callback. */
function scrubRouteScopedQueryInText(s) {
  s = scrubOneRouteQuery(s, "/api/rsvp-confirm", /([?&]t=)[^&]+/gi);
  s = scrubOneRouteQuery(s, "/callback", /([?&](?:code|state)=)[^&]+/gi);
  return s;
}

/* סריקה ליניארית מבוססת indexOf (סבב 2): הגרסה הקודמת השתמשה בקידומת
   ‎[^\s…]*‎ בלתי־חסומה לפני שם הנתיב, וכל מיקום סרק מחדש עד סוף
   הטוקן — O(n²) על טוקנים ארוכים בלי רווחים. כאן מאתרים את הנתיב
   ב־indexOf, מטפלים רק במחרוזת השאילתה שאחריו, וממשיכים ממנה. */
function scrubOneRouteQuery(s, route, paramRe) {
  let out = "";
  let cursor = 0;
  for (;;) {
    const idx = s.indexOf(route, cursor);
    if (idx === -1) break;
    const qIdx = s.indexOf("?", idx + route.length);
    if (qIdx === -1) break;
    const between = s.slice(idx + route.length, qIdx);
    if (/[\s"'<>#]/.test(between)) {
      out += s.slice(cursor, idx + route.length);
      cursor = idx + route.length;
      continue;
    }
    let qEnd = qIdx + 1;
    while (qEnd < s.length && !/[\s"'<>#]/.test(s[qEnd])) qEnd++;
    const query = s.slice(qIdx, qEnd).replace(paramRe, `$1${REDACTED}`);
    out += s.slice(cursor, qIdx) + query;
    cursor = qEnd;
  }
  return out + s.slice(cursor);
}

/* קיצור slug של קבוצה בכל מחרוזת — כמו ב־lib/sentryScrub.js: ה־slug
   הוא מפתח גישה. מקטע אחד בלבד (עוצר ב־/ ? # או רווח). */
const GROUP_SLUG_RE = /\/g\/[^/?#\s"'<>]+/g;

/** מנקה מחרוזת אחת: מיילים, טלפונים, טוקנים ופרמטרי סוד. */
export function sanitizeHbText(text) {
  let s = String(text ?? "");
  s = s.replace(GROUP_SLUG_RE, "/g/…");
  s = scrubAuthHeadersAndSchemes(s);
  s = scrubUrlUserinfoInText(s);
  /* תבניות טוקן חופשיות קודם, כדי ש־Authorization: Bearer … יימחק כיחידה
     אחת לפני ניקוי זוגות המפתח=ערך. */
  for (const re of TOKEN_PATTERNS) s = s.replace(re, REDACTED);
  s = scrubKvPairs(s);
  s = scrubFragmentParams(s);
  s = scrubRouteScopedQueryInText(s);
  s = scrubFreePaths(s);
  s = s.replace(EMAIL_RE, REDACTED);
  s = s.replace(NANP_PHONE_RE, REDACTED);
  s = s.replace(IL_PHONE_RE, REDACTED);
  return s;
}

/** מנקה ערך כלשהו רקורסיבית. מפתחות רגישים נמחקים לפי שם, בכל עומק. */
export function sanitizeHbValue(value, depth = 0) {
  /* פרימיטיבים ומחרוזות חוזרים לפני בדיקת העומק — ערך תמים בעומק 7
     אינו סוד; מכסת העומק חלה רק על אובייקטים/מערכים. */
  if (typeof value === "string") return sanitizeHbText(value);
  if (!value || typeof value !== "object") return value;
  if (depth > 6) return REDACTED;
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
