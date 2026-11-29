/* ============================================================================
   מד מכסת Whapi — לוגיקה טהורה, בלי תלויות שרת (גם BotToggle משתמש).

   גל 5, פריט 5.6 (ממצא 20): עד היום גילו את קיר ה־Sandbox רק כששליחה
   נכשלה עליו (402). עכשיו כל שליחה שמדווחת ל־recordWaSend עם יעד
   נספרת ב־config.waQuota של הקבוצה (דרך אותו CAS של 5.7), והבעלים
   רואה את המד בבריאות הבוט לפני הקיר. מגבלות ה־Sandbox החינמי:
   150 הודעות ביום, 5 שיחות בחודש, 1,000 בקשות בחודש.
   הספירה היא מד־הערכה מקומי (שליחות שהבוט רשם), לא חיוב — Whapi
   סופר גם בקשות אחרות על הערוץ.
   ============================================================================ */

export const WHAPI_LIMITS = {
  sendsPerDay: 150,
  conversationsPerMonth: 5,
  requestsPerMonth: 1000,
};

/** מתחת לשארית הזו נדנודים לא־חיוניים מדלגים — שומרים מכסה לכסף. */
export const NUDGE_RESERVE_SENDS = 30;
const WARN_FRACTION = 0.8;
const REQUEST_RESERVE = 50;

export function jerusalemDayMonth(now) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jerusalem",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(now));
    const get = (t) => parts.find((p) => p.type === t)?.value || "";
    const day = `${get("year")}-${get("month")}-${get("day")}`;
    return { day, month: day.slice(0, 7) };
  } catch {
    const d = new Date(now);
    const day = d.toISOString().slice(0, 10);
    return { day, month: day.slice(0, 7) };
  }
}

export function emptyWaQuota() {
  return { day: null, sends: 0, month: null, requests: 0, chats: [] };
}

/**
 * מקפל שליחה אחת לתוך המד. chat = מפתח יעד סמלי ("group" / "dm" /
 * "chat") לספירת שיחות החודש. בקשה נספרת תמיד; הודעה — רק בהצלחה.
 */
export function applyQuotaSend(prev, { now = Date.now(), chat = null, ok = true } = {}) {
  const { day, month } = jerusalemDayMonth(now);
  const base = { ...emptyWaQuota(), ...(prev || {}) };
  const sameDay = base.day === day;
  const sameMonth = base.month === month;
  let chats = sameMonth && Array.isArray(base.chats) ? base.chats : [];
  if (chat && !chats.includes(chat)) chats = [...chats, chat].slice(0, 50);
  return {
    day,
    sends: (sameDay ? Number(base.sends) || 0 : 0) + (ok ? 1 : 0),
    month,
    requests: (sameMonth ? Number(base.requests) || 0 : 0) + 1,
    chats,
  };
}

/** תצוגת המד לבעלים + החלטת דילוג על נדנודים. */
export function waQuotaView(quota, now = Date.now()) {
  const { day, month } = jerusalemDayMonth(now);
  const q = { ...emptyWaQuota(), ...(quota || {}) };
  const sendsToday = q.day === day ? Number(q.sends) || 0 : 0;
  const requestsMonth = q.month === month ? Number(q.requests) || 0 : 0;
  const conversationsMonth =
    q.month === month && Array.isArray(q.chats) ? q.chats.length : 0;
  const full =
    sendsToday >= WHAPI_LIMITS.sendsPerDay ||
    requestsMonth >= WHAPI_LIMITS.requestsPerMonth ||
    conversationsMonth >= WHAPI_LIMITS.conversationsPerMonth;
  const near =
    full ||
    sendsToday >= WHAPI_LIMITS.sendsPerDay * WARN_FRACTION ||
    requestsMonth >= WHAPI_LIMITS.requestsPerMonth * WARN_FRACTION ||
    conversationsMonth >= WHAPI_LIMITS.conversationsPerMonth * WARN_FRACTION;
  return {
    sendsToday,
    sendsLimit: WHAPI_LIMITS.sendsPerDay,
    requestsMonth,
    requestsLimit: WHAPI_LIMITS.requestsPerMonth,
    conversationsMonth,
    conversationsLimit: WHAPI_LIMITS.conversationsPerMonth,
    level: full ? "full" : near ? "near" : "ok",
    /* נדנוד לא־חיוני מדלג כשהמכסה היומית קרובה לקיר (רזרבה לתזכורות
       כסף), כששיחות החודש נגמרו, או כשמרווח הבקשות האחרון נשמר. */
    nudgesBlocked:
      sendsToday >= WHAPI_LIMITS.sendsPerDay - NUDGE_RESERVE_SENDS ||
      conversationsMonth >= WHAPI_LIMITS.conversationsPerMonth ||
      requestsMonth >= WHAPI_LIMITS.requestsPerMonth - REQUEST_RESERVE,
  };
}

/** האם לדלג על נדנוד לא־חיוני לפי המד הנוכחי. */
export function shouldSkipNudge(quota, now = Date.now()) {
  return waQuotaView(quota, now).nudgesBlocked;
}

/* ============================================================================
   גל Whapi 4 — מד בקשות כולל (config.waRequests).

   waQuota שלמעלה סופר רק שליחות מדווחות (recordWaSend עם יעד), אבל Whapi
   סופר **בקשות** — גם נוכחות, פינים ובדיקות health שורפים מה־1,000 לחודש.
   המד הזה סופר כל סוג בקשה שהקוד יורה בפועל, כדי שהקיר ייראה במד לפני
   שמגיעים אליו:
   - send — מתקפל באותה כתיבת CAS של recordWaSend, על אותה אוכלוסייה
     בדיוק ש־waQuota.requests סופר (שליחות עם quotaChat). אין ספירה
     כפולה: total הוא סכום byKind, ו־send בתוכו = waQuota.requests.
   - presence — מתקפל על כתיבת ה־CAS של תביעת חותמת הנוכחות (גל 3),
     אפס כתיבות נוספות. נתיב ה־fail-open (התביעה נכשלה וה־PUT יוצא בלי
     חותמת) ונתיבים בלי presenceCtx (זיכרון בלבד / force) לא נספרים —
     תת־ספירה מתועדת וקטנה.
   - pin — כל קריאת pin/unpin שיוצאת מ־ensurePin כשמועבר meterCtx.
   - health — קריאות /api/health ל־Whapi, רק בפגיעת מטמון חסרה / ?live=1
     (2 קריאות: /health + /settings).
   - other — שמור לנתיבים עתידיים; listGroups/wa-scan/whapi-setup לא
     נספרים (אין להם תפר טבעי — הם לא טוענים את שורת הקבוצה).
   כל הכתיבות fail-open דרך updateGroupCas: כשל מד לעולם לא שובר זרימה.
   ============================================================================ */

export const WA_REQUEST_KINDS = ["send", "presence", "pin", "health", "other"];

export function emptyWaRequests() {
  return {
    month: null,
    total: 0,
    byKind: { send: 0, presence: 0, pin: 0, health: 0, other: 0 },
  };
}

/** מקפל בקשה אחת (או count בקשות) מסוג kind לתוך המד, עם גלגול חודש ירושלים. */
export function applyWaRequest(prev, kind, { now = Date.now(), count = 1 } = {}) {
  const { month } = jerusalemDayMonth(now);
  const base = { ...emptyWaRequests(), ...(prev || {}) };
  const sameMonth = base.month === month;
  const prevKinds =
    sameMonth && base.byKind && typeof base.byKind === "object" ? base.byKind : {};
  const byKind = {};
  for (const k of WA_REQUEST_KINDS) byKind[k] = Number(prevKinds[k]) || 0;
  const n = Number(count) > 0 ? Math.floor(Number(count)) : 0;
  const key = WA_REQUEST_KINDS.includes(kind) ? kind : "other";
  byKind[key] += n;
  return { month, total: (sameMonth ? Number(base.total) || 0 : 0) + n, byKind };
}

/** תצוגת מד הבקשות לבעלים — מול תקציב הבקשות החודשי של Whapi. */
export function waRequestsView(requests, now = Date.now()) {
  const { month } = jerusalemDayMonth(now);
  const r = { ...emptyWaRequests(), ...(requests || {}) };
  const current = r.month === month;
  const byKind = {};
  for (const k of WA_REQUEST_KINDS) {
    byKind[k] = current ? Number(r.byKind?.[k]) || 0 : 0;
  }
  const total = current ? Number(r.total) || 0 : 0;
  return {
    month,
    total,
    byKind,
    requestsLimit: WHAPI_LIMITS.requestsPerMonth,
    remaining: Math.max(0, WHAPI_LIMITS.requestsPerMonth - total),
    level:
      total >= WHAPI_LIMITS.requestsPerMonth
        ? "full"
        : total >= WHAPI_LIMITS.requestsPerMonth * WARN_FRACTION
          ? "near"
          : "ok",
  };
}
