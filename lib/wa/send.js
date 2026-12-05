/* שליחה ל-Whapi. תיקון שליחה או מכסת נוכחות נוגע רק בקובץ הזה. */

import { updateGroupCas } from "../groupCas.js";
import { applyWaRequest } from "./quota.js";

const WHAPI_BASE = "https://gate.whapi.cloud";

/* ---------------------------- שליחה ל-Whapi ---------------------------- */
export async function sendToGroup(text, { token, groupId, presenceCtx = null, mentions }) {
  const payload = { to: groupId, body: text };
  if (Array.isArray(mentions) && mentions.length) payload.mentions = mentions;
  const res = await fetch(`${WHAPI_BASE}/messages/text`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    const err = new Error(`Whapi send failed (${res.status}): ${detail.slice(0, 200)}`);
    /* סטטוס HTTP על השגיאה = Whapi החזיר תשובה. זה עדיין לא אומר
       שההודעה לא נמסרה (שגיאת שרת מאוחרת יכולה לחזור אחרי מסירה) —
       רק סטטוסי הדחייה־המוקדמת ב־sendToGroupMentionAll נחשבים
       "נדחה לפני שליחה". כשל רשת מגיע בלי סטטוס בכלל. */
    err.status = res.status;
    throw err;
  }
  const out = await res.json().catch(() => ({}));
  // שליחה עלולה לסמן online — מאפסים, אבל עם throttle גלובלי (ראו למטה).
  await setPresenceOffline(token, { presenceCtx });
  return out;
}

/* ------------------------------------------------------------------
   אזכור־כולם בהודעת קבוצה (תיעוד Whapi הרשמי, ‏POST /messages/text):
   הפרמטר ‏mentions: ["all"]‎ יחד עם הטוקן ‎@all‎ בגוף ההודעה מתייג את
   כל משתתפי הקבוצה. ‏Whapi פותר את "all" בצד השרת, ולכן אין צורך
   לשלוף את רשימת המשתתפים בכלל — במסלול המוצלח העלות היא אפס
   בקשות נוספות מול מכסת ה־API. משמש רק את הזמנת הערב המתוכנן
   (דרך /api/send).
   ------------------------------------------------------------------ */
export const MENTION_ALL_TOKEN = "@all";

/** מוסיף את טוקן האזכור לסוף הטקסט, אם אינו כבר שם (גם בצמידות לפיסוק). */
export function withMentionAll(text) {
  const t = String(text ?? "");
  if (!t.trim()) return t;
  return /(^|\s)@all(?=[\s!.,;:]|$)/.test(t) ? t : `${t}\n${MENTION_ALL_TOKEN}`;
}

/* סטטוסים שבהם Whapi דוחה את הבקשה לפני כל ניסיון מסירה (ולידציה,
   אימות, מכסה, לא־נמצא) — רק עליהם מותר לנסות שוב בלי אזכור. כל
   סטטוס אחר (408/429/5xx) עלול לחזור אחרי שההודעה כבר נמסרה, ולכן
   ניסיון חוזר שם היה שולח את ההזמנה פעמיים. */
const MENTION_RETRY_STATUSES = new Set([400, 401, 402, 403, 404, 422]);

/**
 * שליחה עם אזכור־כולם ונפילה רכה: אם Whapi דחה את הבקשה לפני שליחה
 * (סטטוס דחייה־מוקדמת), מנסים שוב מיד כהודעה רגילה בלי אזכור, כדי
 * שהאזכור לעולם לא יחסום שליחה — והנפילה נרשמת בלוג כדי שכשל אזכור
 * קבוע לא יישאר בלתי נראה. על כל כשל אחר (רשת, 408/429/5xx) לא
 * מנסים שוב: לא ידוע אם ההודעה נמסרה, וכפילות גרועה מאזכור חסר.
 * עלות מכסה: במסלול המוצלח אפס בקשות נוספות; במסלול הנפילה בקשה
 * אחת נוספת לאותה הזמנה.
 */
export async function sendToGroupMentionAll(text, { token, groupId, presenceCtx = null }) {
  try {
    return await sendToGroup(withMentionAll(text), { token, groupId, presenceCtx, mentions: ["all"] });
  } catch (e) {
    if (!MENTION_RETRY_STATUSES.has(e?.status)) throw e;
    console.warn(`mention-all rejected by Whapi (${e.status}) — sending plain invite instead`);
    return await sendToGroup(text, { token, groupId, presenceCtx });
  }
}

/** שליחת תמונה לקבוצה (PNG כ-base64). */
export async function sendImageToGroup(pngBuffer, { token, groupId, caption = "", fileName = "image.png", presenceCtx = null }) {
  const b64 = Buffer.isBuffer(pngBuffer) ? pngBuffer.toString("base64") : pngBuffer;
  const res = await fetch(`${WHAPI_BASE}/messages/image`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      to: groupId,
      media: `data:image/png;base64,${b64}`,
      caption,
      file_name: fileName,
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Whapi image send failed (${res.status}): ${detail.slice(0, 200)}`);
  }
  const out = await res.json().catch(() => ({}));
  await setPresenceOffline(token, { presenceCtx });
  return out;
}

/* ------------------------------------------------------------------
   סטטוס "לא מחובר" ל-WhatsApp.

   כשערוץ ה-API מדווח נוכחות online, וואטסאפ מניח שאתה פעיל במכשיר אחר
   ומפסיק לשלוח התראות דחיפה לטלפון.

   Sandbox של Whapi מוגבל ל־~1,000 קריאות API בחודש. בעבר כל שליחה של הבוט
   עשתה גם PUT /presences/me — בערב פעיל זה הכפיל את הצריכה ושרף את המכסה.
   עכשיו יש throttle גלובלי לכל הקוראים (שליחה + webhook + setup).

   גל Whapi 3: ה־throttle בזיכרון הוא פר־מופע serverless — כל מופע קר מתחיל
   מאפס ויורה איפוס משלו, כך שבפועל רצו הרבה יותר איפוסים מהמתוכנן. לכן
   נוספה חותמת מתמידה במסד: ‏config.presenceResetAt על שורת הקבוצה, והיא
   הסמכות בין מופעים. חותמת הזיכרון נשארת מסנן ראשון זול בתוך אותו מופע.
   ההקשר (presenceCtx: ‏{ supabase, groupId, config? }) מועבר רק מנתיבים
   שמחזיקים לקוח supabase ואת מזהה שורת הקבוצה (ה־webhook ונתיבי
   trackWaSend); בלעדיו — ההתנהגות של היום בדיוק (זיכרון בלבד). הכול
   fail-open: כל שגיאת מסד בדרך לחותמת מחזירה "error" וה־PUT יוצא כמו
   היום — חותמת לעולם לא חוסמת ולא מפילה שליחה.
   ------------------------------------------------------------------ */
let lastPresenceReset = 0;
/** מרווח מינימלי בין איפוסי נוכחות — חוסך מכסת API בלי לפגוע בהתראות. */
export const PRESENCE_THROTTLE_MS = 10 * 60 * 1000;

/** לטסטים בלבד — מאפס את שעון ה־throttle. */
export function resetPresenceThrottleForTests() {
  lastPresenceReset = 0;
}

/** חותמת presenceResetAt מה־config כ־ms. מקבל מספר, מחרוזת מספרית או ISO. */
function presenceStampMs(config) {
  const raw = config?.presenceResetAt;
  if (raw == null || raw === "") return null;
  const ms =
    typeof raw === "number"
      ? raw
      : /^\d+$/.test(String(raw).trim())
        ? Number(raw)
        : Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * תביעת חותמת הנוכחות במסד דרך CAS. מחזיר:
 * - "throttled" — החותמת במסד בתוך החלון (צילום ה־config של הקורא, או
 *   ה־config הטרי בתוך ה־build של ה־CAS): מדלגים על ה־PUT.
 * - "claimed" — החותמת שלנו נחתה ב־config; ה־PUT יוצא.
 * - "error" — התנגשות CAS שלא נפתרה או שגיאת מסד: fail-open, ה־PUT יוצא
 *   כמו היום. החמרה מודעת: בחלון הכשל שני מופעים עלולים לירות שני
 *   איפוסים — בדיוק ההתנהגות שלפני הגל, ולעולם לא פחות איפוסים מהיום.
 * לעולם לא זורק.
 */
async function claimPresenceStamp(ctx, now) {
  try {
    /* צילום שהקורא כבר טען (ה־webhook טוען את השורה בתחילת הבקשה) חוסך
       סיבוב מסד כשהוא כבר בתוך החלון. הסמכות הסופית היא בכל זאת ה־build
       של ה־CAS, שקורא את ה־config הטרי. */
    const snap = presenceStampMs(ctx.config);
    if (snap != null && now - snap < PRESENCE_THROTTLE_MS) {
      if (snap > lastPresenceReset) lastPresenceReset = snap;
      return "throttled";
    }
    let seen = null;
    const res = await updateGroupCas(
      ctx.supabase,
      ctx.groupId,
      (fresh) => {
        seen = presenceStampMs(fresh?.config);
        if (seen != null && now - seen < PRESENCE_THROTTLE_MS) return null;
        /* גל Whapi 4: מד הבקשות מתקפל על אותה כתיבת CAS בדיוק — תביעה
           שהצליחה = PUT אחד שיוצא מיד אחר כך, בעלות אפס כתיבות נוספות.
           נתיב ה־fail-open ("error") יורה PUT בלי חותמת ובלי ספירה —
           תת־ספירה מתועדת במד (lib/wa/quota.js). */
        return {
          config: {
            ...(fresh?.config || {}),
            presenceResetAt: now,
            waRequests: applyWaRequest(fresh?.config?.waRequests, "presence", { now }),
          },
        };
      },
      { columns: "id, config, updated_at", retries: 2 }
    );
    if (res?.skipped) {
      /* ה־build החזיר null — מופע אחר חתם בתוך החלון */
      if (seen != null && seen > lastPresenceReset) lastPresenceReset = seen;
      return "throttled";
    }
    if (!res?.ok) return "error";
    return "claimed";
  } catch {
    return "error";
  }
}

export async function setPresenceOffline(token, { force = false, presenceCtx = null } = {}) {
  if (!token) return { skipped: "no_token" };
  const now = Date.now();
  if (!force && now - lastPresenceReset < PRESENCE_THROTTLE_MS) {
    return { skipped: "throttled" };
  }
  if (!force && presenceCtx?.supabase && presenceCtx?.groupId) {
    const verdict = await claimPresenceStamp(presenceCtx, now);
    if (verdict === "throttled") return { skipped: "throttled-db" };
    /* "claimed" וגם "error" (fail-open) ממשיכים ל־PUT */
  }
  lastPresenceReset = now;
  try {
    const res = await fetch(`${WHAPI_BASE}/presences/me`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ presence: "offline" }),
    });
    return { ok: res.ok, status: res.status };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function listGroups(token) {
  const res = await fetch(`${WHAPI_BASE}/groups?count=100`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Whapi groups failed (${res.status})`);
  return res.json();
}
