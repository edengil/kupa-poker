import { paymentPlan } from "./paymentTracking";
import { fmtAmount } from "./poker/format.js";
import { withBotMark } from "./botMark";
import { settlementAppUrl } from "./settlementInvite";
import { latestSession } from "./lastSession";
import { formatPaymentDelay } from "./poker/paymentSpeed.js";
import { isSettlementApproved, isAmountsApproved } from "./settlementApproval";

/** שעת שליחה בכל בוקר שבו עדיין יש העברות פתוחות (שעון ישראל). */
export const PAYMENT_REMINDER_HOUR = 8;

/** משלם מהיר לפי ההיסטוריה: חציון עד 12 שעות, לפחות 2 אישורים. */
const FAST_PAYER_MAX_HOURS = 12;
/** משלם איטי כרוני: חציון של 3 ימים ומעלה. */
const LATE_PAYER_MIN_HOURS = 72;
/** ימי חסד לפני שמתחילים להזכיר כשכל החייבים מהירים היסטורית. */
const FAST_PAYER_GRACE_DAYS = 2;

function payerStat(paymentStats, name) {
  const raw = paymentStats?.[name];
  if (raw == null) return null;
  if (typeof raw === "number") return { medianHours: raw, samples: 99 };
  return raw;
}

function isFastPayer(stat) {
  return !!stat && stat.samples >= 2 && stat.medianHours <= FAST_PAYER_MAX_HOURS;
}

function isLatePayer(stat) {
  return !!stat && stat.samples >= 2 && stat.medianHours >= LATE_PAYER_MIN_HOURS;
}

/** תאריך YYYY-MM-DD לפי שעון ישראל. */
export function jerusalemYmd(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** שעה 0–23 לפי שעון ישראל. */
export function jerusalemHour(date = new Date()) {
  const raw = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jerusalem",
    hour: "numeric",
    hour12: false,
  }).format(date);
  const hour = Number(String(raw).replace(/\D/g, "").slice(0, 2));
  return Number.isFinite(hour) ? hour % 24 : NaN;
}

/** האם עכשיו בדיוק 08:00 ישראל. cron רץ ב־05 וב־06 UTC, ורק השעה 8 עוברת. */
export function isPaymentReminderWindow(date = new Date(), { force = false } = {}) {
  if (force) return true;
  return jerusalemHour(date) === PAYMENT_REMINDER_HOUR;
}

/** חיבור ימים לתאריך ISO (לוח גרגוריאני, בלי אזור זמן). */
export function addDaysIso(iso, days) {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/** העברות שאף צד לא סגר: לא «שולם» ולא «התקבל». */
export function unpaidTransfers(session) {
  const plan = paymentPlan(session);
  /* חלוקה ידנית שבורה (manualError פעיל): התוכנית היא תוכנית־רפאים
     מחושבת־מחדש — לא מחזירים ממנה העברות לתזכורת, כדי שהקבוצה לא
     תקבל הוראות תשלום שלא מהחלוקה השמורה (ממצא ציד־באגים 1). */
  if (plan.manualError) return [];
  const { transfers, paid, received } = plan;
  return transfers
    .map((t, i) => ({ ...t, index: i }))
    .filter((t) => !paid[t.index] && !received[t.index]);
}

/**
 * האם לשלוח תזכורת אישור העברות לערב הזה.
 * מהבוקר שאחרי הערב, בכל בוקר, כל עוד נשארו העברות פתוחות.
 * שליחה שהצליחה היום לא נשלחת שוב באותו בוקר.
 */
export function paymentReminderDue(session, todayYmd, { force = false, alreadySent = {}, paymentStats = null } = {}) {
  if (!session?.id || !session?.iso) return { due: false, reason: "no session" };
  /* שער כלל 3 (25.11.2026): טקסט/קישור חלוקה לקבוצה — רק אחרי אישור
     צפייה של המנהל. בלי האישור אין מה לשלוח לקבוצה כלל, והשער חל גם
     בהרצת force (force נועד לתזמון, לא לעקיפת פרטיות). */
  if (!isSettlementApproved(session)) return { due: false, reason: "settlement not approved" };
  if (!force && alreadySent[session.id] === todayYmd) return { due: false, reason: "already sent" };
  const morningAfter = addDaysIso(session.iso, 1);
  if (!morningAfter) return { due: false, reason: "bad iso" };
  if (!force && todayYmd < morningAfter) return { due: false, reason: "not morning after" };
  const unpaid = unpaidTransfers(session);
  if (!unpaid.length) return { due: false, reason: "nothing open" };
  /* התאמה אישית: אם כל החייבים מהירים היסטורית — לא מציקים מיד.
     הם כמעט תמיד סוגרים לבד תוך שעות, אז התזכורת מתחילה רק אחרי ימי חסד.
     חייב איטי כרוני אחד — התזכורת יוצאת כרגיל מהבוקר הראשון (מוקדם ככל
     שהמסלול הקיים מאפשר), והטקסט מסמן אותו. */
  if (!force && paymentStats) {
    const payers = [...new Set(unpaid.map((t) => t.from))];
    const allFast = payers.length > 0 && payers.every((name) => isFastPayer(payerStat(paymentStats, name)));
    if (allFast) {
      const graceUntil = addDaysIso(morningAfter, FAST_PAYER_GRACE_DAYS);
      if (graceUntil && todayYmd < graceUntil) {
        return { due: false, reason: "fast payers grace", unpaid };
      }
    }
  }
  return { due: true, unpaid, morningAfter };
}

/**
 * תזכורת היום: הערב האחרון, וגם ערב שכבר נשלחה עליו תזכורת ועדיין פתוח.
 * ערבים ישנים בלי סדרה לא נכנסים — אין להם סימון «שולם», והקבוצה הייתה מקבלת מאות הודעות.
 */
export function sessionsDueForPaymentReminder(sessions, todayYmd, opts = {}) {
  const list = Array.isArray(sessions) ? sessions.filter(Boolean) : [];
  const latestId = latestSession(list)?.id ?? null;
  const alreadySent = opts.alreadySent || {};
  return list
    .map((session) => ({ session, check: paymentReminderDue(session, todayYmd, opts) }))
    .filter((x) => x.check.due)
    .filter((x) => x.session.id === latestId || Boolean(alreadySent[x.session.id]));
}

/**
 * שורות הומור ניטרליות־רבים לסיום תזכורת התשלום, מדורגות לפי הימים
 * שעברו מהערב: יום 1 עדין, 2–3 בינוני, 4–6 חד יותר, 7+ «הביט הוכרז
 * כנעדר». בתוך דרגה — סיבוב לפי יום (יציב בתוך אותו יום).
 */
export const PAYMENT_REMINDER_JOKE_TIERS = {
  gentle: [
    "רק מזכירים בעדינות — הביט מחכה, והוא טיפוס סבלני",
    "ההעברה לוקחת פחות זמן מהקפה של הבוקר ☕",
    "שלוש שניות בביט, וכולם רגועים עד הערב הבא",
  ],
  medium: [
    "הביט שלכם עוד בדרך? הוא יצא לפני יומיים — תנו לו ווייז 🧭",
    "הכסף לא נעלם — הוא פשוט עוד נהנה מהדרך",
    "הארנק כבר פתוח מהערב — נשאר רק ללחוץ «אישור»",
  ],
  sharp: [
    "עברו כמה ימים — הביט כבר הספיק להתגעגע הביתה",
    "ההעברה הזו רצה מרתון, או שהיא פשוט מחכה שתלחצו?",
    "מי שמעביר עכשיו נכנס להיכל התהילה של המשלמים המהירים 🏆",
  ],
  missing: [
    "הביט הוכרז כנעדר — מי שראה אותו מתבקש לדווח לקבוצה",
    "שבוע עבר — פתחנו תיק נעדר להעברה אחת",
    "הביט יצא לדרך לפני שבוע וטרם הגיע — החיפושים נמשכים",
  ],
};

/** דרגת ההומור לפי ימים שעברו מהערב. */
export function paymentReminderTierFor(days) {
  if (!(days >= 2)) return "gentle";
  if (days <= 3) return "medium";
  if (days <= 6) return "sharp";
  return "missing";
}

/** ימים שלמים בין תאריך הערב (session.iso) להיום בשעון ישראל. */
export function daysSinceNight(session, now = Date.now()) {
  const m = String(session?.iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return 0;
  const [ty, tm, td] = jerusalemYmd(new Date(now)).split("-").map(Number);
  const nightUtc = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const todayUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((todayUtc - nightUtc) / 86_400_000);
}

/** שורת ההומור לתזכורת: מהשקית של דרגת הימים, יציבה בתוך אותו יום. */
export function paymentReminderJokeFor(session, now = Date.now()) {
  const bag = PAYMENT_REMINDER_JOKE_TIERS[paymentReminderTierFor(daysSinceNight(session, now))];
  const [y, m, d] = jerusalemYmd(new Date(now)).split("-").map(Number);
  const dayIndex = Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
  return bag[dayIndex % bag.length];
}

/** טקסט לוואטסאפ — לינק לחלוקה אם עדיין לא כולם סימנו שולם. */
export function buildPaymentReminderText(session, unpaid, { siteUrl, slug, paymentStats = null, now = Date.now() } = {}) {
  const dateLabel =
    session?.d != null && session?.mo != null
      ? `${session.d}.${session.mo}`
      : String(session?.iso || "");
  const openCount = (unpaid || []).length;
  const url = settlementAppUrl({ siteUrl, slug, sessionId: session?.id });
  const lines = [
    `בוקר טוב — חלוקת ערב ${dateLabel}`,
    "",
    openCount
      ? `לא כולם עדיין העבירו (${openCount} פתוחות). נא לאשר בלינק:`
      : "נראה שהכול סומן — כדאי לוודא באפליקציה:",
    url || "(לינק לא מוגדר)",
  ];
  /* שורה אישית לכל חייב עם היסטוריית תשלום — שהקבוצה תראה למי באמת צריך להזכיר.
     סכום ההעברה מופיע רק אם המנהל אישר הצגת סכומים לערב (כלל 3 — אישור
     סכומים נפרד); בלעדיו השורה מציינת מי חייב למי, בלי הסכום. */
  const amountsApproved = isAmountsApproved(session);
  const named = (unpaid || []).filter((t) => payerStat(paymentStats, t.from));
  if (named.length) {
    lines.push("", "מי עדיין פתוח:");
    for (const t of named.slice(0, 8)) {
      const stat = payerStat(paymentStats, t.from);
      const habit = isLatePayer(stat)
        ? `בדרך כלל לוקח לו ${formatPaymentDelay(stat.medianHours)} — שווה להזכיר מוקדם`
        : `בדרך כלל משלם תוך ${formatPaymentDelay(stat.medianHours)}`;
      lines.push(`• ${t.from} ← ${t.to}${amountsApproved ? ` · ${fmtAmount(t.amount)}₪` : ""} (${habit})`);
    }
  }
  lines.push("", "בלינק רואים מי כבר העביר ומי עדיין ממתין.");
  /* שורת הומור אחת לסיום — רק כשיש העברות פתוחות, מדורגת לפי גיל החוב */
  if (openCount > 0) lines.push(paymentReminderJokeFor(session, now));
  return withBotMark(lines.join("\n"));
}

export function siteUrlFromEnv() {
  return (
    process.env.NEXT_PUBLIC_SITE_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : null)
  );
}
