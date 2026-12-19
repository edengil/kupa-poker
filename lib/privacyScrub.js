/* ============================================================================
   מנקה הפרטיות המשותף של שני שירותי הניטור (Sentry ו־Honeybadger) —
   פריט 6 בתוכנית השיפורים: סגירת כפילות הניטור.

   עד האיחוד חיו שני מנקים כמעט־זהים (lib/sentryScrub.js ו־
   lib/honeybadgerSanitize.js, ~1,300 שורות כפולות), וכל תיקון פרטיות
   נאלץ להיכתב פעמיים (Issues #42/#44, PR #43) — עם סיכון קבוע שצד אחד
   יישאר דולף. מהיום מדיניות הניקוי חיה רק כאן; שני הקבצים הישנים הם
   מתאמים דקים שמייצאים את אותו API בדיוק מעל הליבה הזאת.

   המדיניות (אותה מדיניות לשני המסלולים):
     · כתובות מייל ומספרי טלפון (כולל פורמטים ישראליים) מוחלפים בסימן מחיקה.
     · כותרות Authorization ו־cookies נמחקות לפי שם המפתח, בכל עומק.
     · פרמטרי secret/token ב־URL־ים מוחלפים.
     · נתיב קבוצה /g/<slug> מקוצר כמו ב־diagSanitize — ה־slug הוא מפתח גישה.
   ההשמטות המבניות הייחודיות לכל SDK (גוף בקשה ו־cookies של Sentry,
   מבנה ה־notice השטוח של Honeybadger) נשארות במתאמים.

   המודול טהור: לא קורא סביבה ולא נוגע באף SDK, כדי שאפשר יהיה לבדוק
   אותו ביחידה בלי שום אתחול.
   ============================================================================ */

/** סימן המחיקה — אותו נוסח כמו ב־lib/diagSanitize.js. */
export const REDACTED = "[נמחק]";

/* החלקים חסומים באורך (64/253 לפי RFC) — בלי החסימה, רצף ארוך בלי @
   גורם ל־backtracking ריבועי של ה־+ הבלתי־חסום. */
const EMAIL_RE = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}/g;

/* מספרי טלפון: איחוד התבניות של שני המנקים הישנים (המחמיר מנצח).
   קודם הבינלאומי הישראלי (+972), אחר כך התבנית הישראלית המדויקת של
   מנקה Honeybadger (קיבוץ 3-4/4-3) וה־NANP שלו (+1-XXX-XXX-XXXX),
   אחר כך המקומי (נייד 05X וקווי 0X), ולבסוף כל רצף בינלאומי ארוך
   שמתחיל ב־+. הסדר חשוב — הרצף הכללי היה בולע גם את המקומי עם קידומת. */
const PHONE_RES = [
  /\+972(?:[\s.-]?\(0\))?(?:[\s.-]?\d){8,9}/g,
  /(?:\+972[- .]?(?:\(0\)[- .]?|0[- .]?)?|0)(?:5\d|[23489]|7\d)[- .]?\d{3,4}[- .]?\d{3,4}\b/g,
  /\+1[- .]?\(?\d{3}\)?[- .]\d{3}[- .]\d{4}\b/g,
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

/* שם מפתח שערכו לעולם לא יוצא: התאמה חלקית על השם, באותיות קטנות.
   ‏credential נוסף לפי memo של Issue #42 (היה חסר כאן). */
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
const SENSITIVE_KEY_SUBSTRING =
  /(secret|token|password|passwd|api[_-]?key|authorization|cookie|session|credential|private[_-]?key)/i;

/* פרמטר שאילתה חשוד — הערך מוחלף, שם הפרמטר נשאר לצורך אבחון.
   sig הוא שם פרמטר מדויק בלבד (לא תת־מחרוזת). */
const SENSITIVE_QUERY_RE =
  /([?&](?:[^=&#\s]*(?:secret|token|key|password|passwd|pwd|pass|auth|session|signature|otp)[^=&#\s]*|sig)=)[^&#\s]+/gi;

export function isSensitiveKey(key) {
  const parts = String(key)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((p) => p.toLowerCase());
  if (parts.some((p) => SENSITIVE_KEY_WORDS.has(p))) return true;
  return SENSITIVE_KEY_SUBSTRING.test(String(key));
}

/* שם פרמטר URL רגיש: רחב יותר ממפתח אובייקט — כל שם שמכיל key (כולל key
   לבדו ו־secret_key/access_key) נחשב רגיש כשהוא פרמטר שאילתה. */
const SENSITIVE_QUERY_NAME_RE =
  /secret|token|key|password|passwd|pwd|pass|auth|session|signature|otp/;

function isSensitiveQueryParam(key) {
  const k = String(key).toLowerCase();
  return k === "sig" || SENSITIVE_QUERY_NAME_RE.test(k);
}

/* --- זוגות מפתח=ערך בטקסט חופשי (Issue #42) --------------------------------
   עד כה נוקו רק פרמטרי שאילתה שאחרי ? או &, ולכן `password=hunter2` בתוך
   הודעת שגיאה דלף כמו שהוא. כאן מזהים זוגות בכל הצורות הנפוצות:
   `key=value`, ‏`key: value` ו־JSON ‏`"key": "value"` (מפתח ו/או ערך
   במרכאות). שם המפתח והמפריד נשמרים; רק הערך מוחלף בסימן המחיקה.

   אוצר המילים מדורג (memo של Senior #2, Issue #42):
   · מפתחות חזקים (password, ‏secret, ‏token, ‏authorization, ‏credential,
     וצורות צמודות כמו access_token, ‏client_secret, ‏private_key,
     ‏service_role_key) — נמחקים בכל צורה (=, ‏:, מרכאות).
   · מפתחות חלשים (key, ‏pass, ‏auth, ‏session, ‏code כשהם לבדם) — נמחקים
     רק בצורת JSON־מרכאות או בצורת =, ולעולם לא ב־`key: prose` בלי
     מרכאות, כי בעברית ובאנגלית של יומנים זה טקסט רגיל.
   ההתאמה היא לפי חלקי־מילה בלבד (פירוק לפי מפרידים וגבולות camelCase),
   לעולם לא לפי תת־מחרוזת — author/compass/passage אינם רגישים, בעוד
   user_password, ‏access_token, ‏client_secret ו־private_key כן.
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
     ה־x היא צורה חזקה מוכרת — חזק, כדי שגם צורת נקודתיים תימחק. */
  if (parts[0] === "x" && parts.length > 1) {
    const rest = parts.slice(1);
    if (rest.some((p) => KV_STRONG_PARTS.has(p))) return "strong";
    if (KV_STRONG_COMPACT.has(rest.join(""))) return "strong";
  }
  if (compact.startsWith("x") && KV_STRONG_COMPACT.has(compact.slice(1))) return "strong";
  if (parts.some((p) => KV_WEAK_PARTS.has(p))) return "weak";
  if (KV_WEAK_PARTS.has(compact)) return "weak";
  return null;
}

/** ערך שאינו סוד (מילת־מצב או סטטוס HTTP תלת־ספרתי) — לא נמחק לעולם. */
function isSkippableKvValue(value) {
  const v = String(value).trim().toLowerCase();
  return KV_SKIP_VALUES.has(v) || /^\d{3}$/.test(v);
}

/* code/state כפרמטרי שאילתה נמחקים רק בנתיבי /callback (כלל מצומצם של
   ה־memo); כזוג חופשי רגיל או בנתיב אחר הם נשמרים. ההקשר נבדק לפי
   התו שלפני ההתאמה (? או &) והטוקן שעד הרווח האחרון שלפניה. */
function isRouteScopedBlocked(key, full, offset) {
  const k = String(key).toLowerCase();
  if (k !== "code" && k !== "state") return false;
  const prev = full[offset - 1];
  if (prev !== "?" && prev !== "&") return false;
  /* הסריקה אחורה חסומה ל־512 תווים (תיקון QA, Issue #42): בלי החסימה,
     טוקן ארוך בלי רווחים (URL שלם בהודעת שגיאה) עם הרבה code=/state=
     עלה O(n²) והקפיא את המדווח עצמו לשניות. נתיב /callback אמיתי תמיד
     בתוך החלון הזה; מחוץ לו הזוג נשמר — פשרה מתועדת. */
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
   או טוקן מעורב ארוך — נמחק גם בלי מרכאות ובלי = (תיקון QA, Issue #42:
   ‏`session: abc123SESSIONID` ו־`code: 123456` דלפו). מילת פרוזה קצרה
   (pending, ‏active, ‏hunter2 בודד) אינה בצורה הזו ושורדת. */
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

/* ערך במרכאות קודם (יכול להכיל רווחים), אחר כך ערך בלי מרכאות. ערך רגיל
   נעצר ברווח, &, מרכאה, פסיק, נקודה־פסיק, סוגר סוגר או ? — העצירה ב־?
   חשובה: בלעדיה הזוג המזויף `https:` היה בולע לתוך ערכו את פרמטרי
   השאילתה האמיתיים של ה־URL. בלי backtracking קטסטרופלי: כל חלק חסום
   באורך או בקבוצת תווים מפורשת. סימן מחיקה קיים נתפס כערך שלם, כדי
   שמחיקה קודמת (למשל Bearer) לא תישבר. */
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
   שם רגיש בתוך הפרגמנט נמחק, שאר הפרגמנט נשמר. */
const FRAGMENT_PARAM_RE = /#([A-Za-z0-9_.\-]{1,64})=([^\s&"'<>]+)/g;

function scrubFragmentParams(s) {
  return s.replace(FRAGMENT_PARAM_RE, (m, key, val) => {
    if (!kvKeyTier(key) && !isSensitiveQueryParam(key) && !isSensitiveKey(key)) return m;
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
   מקטע מקודד־אחוזים (%) מדולג — הוא כבר עבר ניקוי (למשל /g/…).
   בנוסף, כללי שאילתה מצומצמי־נתיב בלבד: פרמטר t נמחק רק בנתיב שמסתיים
   ב־/api/rsvp-confirm, ופרמטרים code/state נמחקים רק בנתיב שמכיל
   /callback. פרמטרים תמימים (page, keep, force, live, a, q…) לא נוגעים. */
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
  if (!seg || seg.includes("%") || prevLower === "g") return seg;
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

/** מנקה את מקטעי הטוקן בנתיב (מחרוזת שמתחילה ב־/ או נתיב של URL). */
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

/* נתיב יחסי בתוך טקסט חופשי: רצף מקטעים שמתחיל ב־/. */
const FREE_PATH_RE = /(?:\/[^\s"'<>\/?#]+)+\/?/g;

function scrubFreePaths(s) {
  return s.replace(FREE_PATH_RE, (m) => scrubPathname(m));
}

/* כללי שאילתה מצומצמי־נתיב בתוך טקסט חופשי (ל־URL־ים יחסיים שלא עברו
   ב־scrubUrl): t רק אחרי /api/rsvp-confirm, ‏code/state רק
   בנתיב שמכיל /callback. שאר הפרמטרים באותם URL־ים לא נוגעים. */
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

/** מנקה URL יחיד: פרמטרים רגישים מוחלפים וה־slug של קבוצה מקוצר. */
export function scrubUrl(rawUrl) {
  const s = String(rawUrl ?? "");
  if (!s) return s;
  try {
    const u = new URL(s);
    /* userinfo (user:password@host) נושר לגמרי — הסיסמה לא שורדת
       וה־hostname נשמר. */
    if (u.username || u.password) {
      u.username = "";
      u.password = "";
    }
    for (const key of [...u.searchParams.keys()]) {
      if (isSensitiveQueryParam(key)) u.searchParams.set(key, REDACTED);
    }
    /* כללים מצומצמי־נתיב: t רק ב־/api/rsvp-confirm, ‏code/state רק ב־/callback */
    if (u.pathname.endsWith("/api/rsvp-confirm") && u.searchParams.has("t")) {
      u.searchParams.set("t", REDACTED);
    }
    if (u.pathname.includes("/callback")) {
      for (const key of ["code", "state"]) {
        if (u.searchParams.has(key)) u.searchParams.set(key, REDACTED);
      }
    }
    u.pathname = scrubPathname(u.pathname).replace(/\/g\/[^/]+/g, "/g/…");
    u.hash = "";
    return u.toString();
  } catch {
    const noHash = s.split("#")[0];
    const qIndex = noHash.indexOf("?");
    const pathPart = qIndex === -1 ? noHash : noHash.slice(0, qIndex);
    const queryPart = qIndex === -1 ? "" : noHash.slice(qIndex);
    const cleanedPath = scrubPathname(pathPart).replace(/\/g\/[^/?#\s]+/g, "/g/…");
    return scrubRouteScopedQueryInText(cleanedPath + queryPart).replace(
      SENSITIVE_QUERY_RE,
      `$1${REDACTED}`,
    );
  }
}

/* קיצור slug של קבוצה בכל מחרוזת — גם בנתיב יחסי ובטקסט חופשי, לא רק
   ב־URL מוחלט תקני. מקטע אחד בלבד (עוצר ב־/ ? # או רווח). */
const GROUP_SLUG_RE = /\/g\/[^/?#\s"'<>]+/g;

/** מנקה מחרוזת חופשית: URL־ים בתוכה, מיילים, טלפונים ותבניות סוד. */
export function scrubText(value) {
  let s = String(value ?? "");
  s = s.replace(GROUP_SLUG_RE, "/g/…");
  s = scrubAuthHeadersAndSchemes(s);
  s = scrubUrlUserinfoInText(s);
  s = s.replace(/https?:\/\/[^\s"'<>]+/g, (m) => scrubUrl(m));
  /* תבניות סוד חופשיות קודם, כדי ש־Authorization: Bearer … יימחק כיחידה
     אחת לפני ניקוי זוגות המפתח=ערך. */
  for (const re of SECRET_TEXT_RES) s = s.replace(re, REDACTED);
  s = scrubKvPairs(s);
  s = scrubFragmentParams(s);
  s = s.replace(SENSITIVE_QUERY_RE, `$1${REDACTED}`);
  s = scrubRouteScopedQueryInText(s);
  s = scrubFreePaths(s);
  s = s.replace(EMAIL_RE, REDACTED);
  for (const re of PHONE_RES) s = s.replace(re, REDACTED);
  return s;
}

/* ניקוי עמוק של כל ערך: מחרוזות מנוקות, וערך שמתחת למפתח רגיש מוחלף
   כולו — גם אם הוא אובייקט. עומק מוגבל ומעגלים נעצרים, כדי שמנקה לעולם
   לא יפיל את שליחת השגיאה עצמה.

   ההבדלים היחידים בין שני המסלולים הם פרמטרים, לא מדיניות:
     · maxDepth — מגבלת העומק של כל מתאם (Sentry: ‏8, ‏Honeybadger: ‏6).
     · errorFields — כש־true, ‏Error בתוך ערך מומר ל־{name, message, stack}
       מנוקים (התנהגות Honeybadger ההיסטורית); כש־false הוא מטופל כאובייקט
       רגיל (התנהגות Sentry ההיסטורית).
     · trackSeen — מעקב מעגלים ב־WeakSet עם שחרור בסיום (Sentry); בלעדיו
       מגבלת העומק לבדה עוצרת מעגלים (Honeybadger). */
export function scrubValueWithOptions(value, options = {}, depth = 0, seen = new WeakSet()) {
  const { maxDepth = 8, errorFields = false, trackSeen = true } = options;
  if (typeof value === "string") return scrubText(value);
  if (!value || typeof value !== "object") return value;
  /* בעומק־יתר לא מחזירים את הערך גולמי (הוא עלול להכיל סודות שלא נוקו) —
     מחזירים סמן מחיקה. */
  if (depth > maxDepth) return REDACTED;
  if (errorFields && value instanceof Error) {
    return {
      name: typeof value.name === "string" ? scrubText(value.name) : value.name,
      message: typeof value.message === "string" ? scrubText(value.message) : value.message,
      stack: typeof value.stack === "string" ? scrubText(value.stack) : value.stack,
    };
  }
  if (trackSeen) {
    if (seen.has(value)) return REDACTED;
    seen.add(value);
  }
  try {
    if (Array.isArray(value)) {
      return value.map((item) => scrubValueWithOptions(item, options, depth + 1, seen));
    }
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      out[key] = isSensitiveKey(key) ? REDACTED : scrubValueWithOptions(val, options, depth + 1, seen);
    }
    return out;
  } finally {
    /* הסרה אחרי הסיום: רק מעגל אמיתי (התייחסות עצמית תוך כדי עיבוד)
       נמחק; אובייקט משותף שמופיע שוב אחר כך מנוקה כרגיל. */
    if (trackSeen) seen.delete(value);
  }
}

/**
 * עותק מנוקה של Error (המקור לא משתנה): message, stack, name ושרשרת
 * ה־cause רקורסיבית (מוגבל עומק). לא־Error מוחזר כמו שהוא — ההמרה
 * ל־Error היא החלטת הקורא. ה־valueScrub מנקה cause שאינו Error ואינו
 * מחרוזת, כדי שכל מתאם ישתמש במנקה הערכים שלו.
 */
export function scrubErrorCopy(err, valueScrub, depth = 0) {
  if (!(err instanceof Error)) return err;
  const clean = new Error(typeof err.message === "string" ? scrubText(err.message) : err.message);
  if (typeof err.name === "string") clean.name = scrubText(err.name);
  if (typeof err.stack === "string") clean.stack = scrubText(err.stack);
  if (err.cause !== undefined && depth < 5) {
    clean.cause =
      err.cause instanceof Error
        ? scrubErrorCopy(err.cause, valueScrub, depth + 1)
        : typeof err.cause === "string"
          ? scrubText(err.cause)
          : valueScrub(err.cause);
  }
  return clean;
}
