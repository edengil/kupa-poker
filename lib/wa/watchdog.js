/* ============================================================================
   כלב־שמירה על משחק חי (גל Whapi 2 — עיצוב עדן, הוכרע 29.11.2026).

   משחק חי מוגבל ל־6 שעות מ־live.startedAt. רוכב על קצב ה־pg_cron של
   wa-reminders (כל 2 דקות) — אין שעון חדש. מצב הכלב נשמר ב־config
   (config.watchdog) כדי שכל מופעי ה־serverless יסכימו על אותו מצב.

   מהלך: בגיל ≥ 6 שעות — התראת WhatsApp אחת לקבוצה. חסד של 30 דקות
   בלי שום פעילות → השעיה: כל בלוב הלייב עובר ל־data.suspendedLive,
   הלייב מתנקה, botOn נכבה, ומצב הכלב מתנקה. פעילות בתוך החסד מבטלת
   את ההשעיה הממתינה; התראה חוזרת דורשת אז 30 דקות שקט נוספות.
   ניסיון ההתראה קובע את תחילת החסד — גם אם השליחה עצמה נכשלה
   (מכסה מתה: מייל הפרק של המפסק מגל 1 הוא הגיבוי).

   אות הפעילות: טביעת־אצבע של בלוב הלייב, בניכוי שדות התזכורות
   התנודתיים (חותמות/ניסיונות/מונה אפיזודה — כתיבת חותמת של הלולאה
   עצמה אינה פעילות) ובניכוי editedAt (סבב תיקוני שער): פתיחות/
   אימוצים פסיביים של האפליקציה כותבים editedAt מחדש בלי שום פעולת
   משתמש — כולל לולאה שבה חותמת הבוט עצמה גורמת לאפליקציה פתוחה
   לאמץ ולכתוב editedAt — ולכן editedAt לבדו אינו פעילות. עריכת
   משתמש אמיתית באפליקציה משנה שדות תוכן (שחקנים/קניות/יציאות) —
   והם כן בטביעה. כל שינוי אחר בלייב הוא בהכרח אחד משלושת סוגי
   הפעילות שעדן הגדיר: פקודת בוט (כותבת את הלייב דרך CAS), כתיבת
   אפליקציה ללייב (משנה תוכן), או פעולת אישור (משנה את
   pendingApprovals). הטביעה נשמרת במצב הכלב ומושווית בכל tick.
   ============================================================================ */

import { BOT_MARK } from "../botMark.js";
import { updateGroupCas } from "../groupCas.js";

export const WATCHDOG_ALERT_AFTER_MS = 6 * 60 * 60 * 1000;
export const WATCHDOG_GRACE_MS = 30 * 60 * 1000;
/** אחרי ביטול השעיה בגלל פעילות — התראה חוזרת רק אחרי שקט כזה. */
export const WATCHDOG_REALERT_IDLE_MS = 30 * 60 * 1000;

export const WATCHDOG_ALERT_TEXT = [
  `${BOT_MARK} המשחק פתוח כבר 6 שעות ⏰`,
  "",
  "אם לא תהיה פעילות בקבוצה או באפליקציה ב־30 הדקות הקרובות — המשחק יושעה, וכל הנתונים (שחקנים, כניסות, קופה וממתינים) יישמרו באפליקציה להמשך או לסגירה.",
].join("\n");

/* שדות שהלולאה עצמה כותבת על הלייב — שינוי בהם אינו פעילות משחק.
   editedAt כאן מאותה סיבה מורחבת: גם האפליקציה כותבת אותו מחדש
   באופן פסיבי (פתיחה/אימוץ), בלי פעולת משתמש. */
const NON_ACTIVITY_KEYS = new Set([
  "editedAt",
  "pendingRemindedAt",
  "pendingRemindAttemptAt",
  "pendingDmRemindedAt",
  "pendingDmRemindAttemptAt",
  "bitIdleRemindedAt",
  "bitIdleRemindAttemptAt",
  "bitIdleDmRemindedAt",
  "bitIdleDmRemindAttemptAt",
  "pendingEpisodeKey",
  "pendingRemindCount",
]);

function stableStringify(value) {
  if (value == null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
}

/** טביעת־אצבע יציבה של הלייב לצורכי זיהוי פעילות (ראו כותרת הקובץ). */
export function liveActivityFingerprint(live) {
  if (!live || typeof live !== "object") return null;
  const view = {};
  for (const [k, v] of Object.entries(live)) {
    if (!NON_ACTIVITY_KEYS.has(k)) view[k] = v;
  }
  return stableStringify(view);
}

/**
 * החלטת ה־tick — לוגיקה טהורה מול (live, watchdog, now).
 * מחזיר { action, state }:
 *  - "none"    — אין מה לעשות ואין מה לכתוב.
 *  - "state"   — רק לעדכן את מצב הכלב ב־config (בסיס טביעה / פעילות / ביטול).
 *  - "alert"   — לשלוח התראה ולשמור state (alertAt = רגע הניסיון).
 *  - "suspend" — להשעות עכשיו (המריץ מבצע את ההעברה בפועל).
 *  - "clear"   — אין משחק חי; לנקות מצב כלב שרידי.
 */
export function decideWatchdog({ live, watchdog, now }) {
  const wd = watchdog && typeof watchdog === "object" ? watchdog : null;
  const hasGame = Boolean(live && Array.isArray(live.players) && live.players.length > 0);
  if (!hasGame) {
    return wd ? { action: "clear", state: null } : { action: "none", state: null };
  }
  const startedAt = Number(live.startedAt) || 0;
  if (!startedAt) return { action: "none", state: wd };

  const fp = liveActivityFingerprint(live);
  let state = wd
    ? {
        fingerprint: wd.fingerprint ?? null,
        lastActivityAt: Number(wd.lastActivityAt) || startedAt,
        alertAt: Number(wd.alertAt) || null,
        alertCount: Number(wd.alertCount) || 0,
      }
    : { fingerprint: null, lastActivityAt: startedAt, alertAt: null, alertCount: 0 };
  let changed = false;

  if (state.fingerprint == null) {
    /* sighting ראשון של המשחק — בסיס הטביעה; הפעילות האחרונה הידועה
       היא פתיחת המשחק (או שינוי שכבר קרה לפני שהכלב התחיל לעקוב). */
    state = { ...state, fingerprint: fp };
    changed = true;
  } else if (state.fingerprint !== fp) {
    /* פעילות: פקודת בוט / כתיבת אפליקציה / פעולת אישור שינתה את הלייב. */
    state = { ...state, fingerprint: fp, lastActivityAt: now, alertAt: null };
    changed = true;
  }

  if (state.alertAt) {
    if (now - state.alertAt >= WATCHDOG_GRACE_MS) {
      return { action: "suspend", state };
    }
    return { action: changed ? "state" : "none", state };
  }

  const age = now - startedAt;
  const idleFor = now - state.lastActivityAt;
  const alertDue =
    age >= WATCHDOG_ALERT_AFTER_MS &&
    (state.alertCount === 0 || idleFor >= WATCHDOG_REALERT_IDLE_MS);
  if (alertDue) {
    return {
      action: "alert",
      state: { ...state, alertAt: now, alertCount: state.alertCount + 1 },
    };
  }
  return { action: changed ? "state" : "none", state };
}

async function persistWatchdogState(supabase, groupId, state) {
  const res = await updateGroupCas(
    supabase,
    groupId,
    (fresh) => {
      /* שומר התראה כפולה (סבב תיקוני שער): tick איטי ו־tick הבא עלולים
         שניהם להחליט "alert" מאותו מצב בסיס. אם ה־config הטרי כבר נושא
         alertAt לפרק הזה — הכתיבה מתבטלת (null), כדי שהמצב לא ייחתם
         פעמיים וה־tick הבא (שיקרא את ה־alertAt שכבר נחת) לא ישלח שוב. */
      if (state?.alertAt && fresh.config?.watchdog?.alertAt) return null;
      return { config: { ...(fresh.config || {}), watchdog: state } };
    },
    { columns: "id, config, updated_at" }
  ).catch(() => null);
  return Boolean(res?.ok && !res.skipped);
}

/* גיבוי זיכרון לניסיונות התראה (סבב תיקוני שער): persistWatchdogState
   עלול להיכשל שוב ושוב (קונפליקט CAS מתמשך) — ובלי גיבוי, כל tick של
   2 דקות היה שולח את ההתראה מחדש, כי alertAt מעולם לא נחת במסד.
   החותמת כאן היא פר־מופע בלבד (serverless): היא עוצרת את הלולאה בתוך
   אותו מופע, שהוא גם המופע שסביר שימשיך לקבל את ה־ticks הבאים; המגן
   העמיד בין מופעים הוא שומר ה־CAS למעלה + alertAt במסד. בכוונה קטן:
   מפתח = קבוצה+startedAt, חלון = החסד עצמו. */
const alertAttemptMemory = new Map();

/**
 * מריץ tick אחד של הכלב על שורת קבוצה שכבר נטענה.
 * sendAlert: פונקציה אסינכרונית ששולחת את התראת הקבוצה (זורקת על כשל) —
 * הניסיון נעשה בכל מקרה ומצב הכלב נשמר אחריו, כך שהחסד נמדד מהניסיון
 * גם כשהשליחה נכשלה. ההשעיה עצמה: צילום group_snapshots (אם ה־RPC
 * זמין) + כתיבת CAS אחת שמעבירה את הלייב ל־data.suspendedLive, מנקה
 * את הלייב, מכבה botOn ומנקה את מצב הכלב — עם שומרי מרוץ: אם הלייב
 * הטרי הוא כבר משחק אחר (startedAt שונה), או שהייתה פעילות באותו
 * משחק מאז ההחלטה (טביעת־האצבע שונה מזו שבמצב הכלב), ההשעיה מתבטלת.
 *
 * @returns {Promise<{ action: string, sent?: boolean, snapshotted?: boolean }>}
 */
export async function runWatchdog({ supabase, row, now = Date.now(), sendAlert }) {
  const live = row?.live || null;
  const decision = decideWatchdog({ live, watchdog: row?.config?.watchdog, now });

  if (decision.action === "none") return { action: "none" };

  if (decision.action === "clear" || decision.action === "state") {
    if (decision.action === "clear") alertAttemptMemory.delete(row.id);
    const okWrite = await persistWatchdogState(supabase, row.id, decision.state);
    return { action: decision.action, written: okWrite };
  }

  if (decision.action === "alert") {
    /* גיבוי הזיכרון: ניסיון קודם של אותו משחק באותו מופע בתוך חלון
       החסד — לא שולחים שוב, גם אם החתימה במסד נכשלה אז. עדיין מנסים
       לחתום את המצב (עם alertAt של הניסיון המקורי — החסד נמדד ממנו). */
    const mem = alertAttemptMemory.get(row.id);
    if (mem && mem.startedAt === Number(live.startedAt) && now - mem.at < WATCHDOG_GRACE_MS) {
      const okWrite = await persistWatchdogState(supabase, row.id, {
        ...decision.state,
        alertAt: mem.at,
      });
      return { action: "alert", sent: false, deduped: true, written: okWrite };
    }
    alertAttemptMemory.set(row.id, { startedAt: Number(live.startedAt), at: now });
    let sent = false;
    try {
      await sendAlert(WATCHDOG_ALERT_TEXT);
      sent = true;
    } catch {
      /* מכסה/ערוץ מת — מייל הפרק של המפסק הוא הגיבוי; החסד רץ מהניסיון. */
      sent = false;
    }
    const okWrite = await persistWatchdogState(supabase, row.id, decision.state);
    return { action: "alert", sent, written: okWrite };
  }

  /* suspend */
  let snapshotted = false;
  try {
    const { error } = await supabase.rpc("snapshot_group", {
      p_group_id: row.id,
      p_reason: "watchdog-suspend",
    });
    snapshotted = !error;
  } catch {
    snapshotted = false;
  }
  const res = await updateGroupCas(
    supabase,
    row.id,
    (fresh) => {
      if (!fresh.live || typeof fresh.live !== "object") return null;
      if (Number(fresh.live.startedAt) !== Number(live.startedAt)) return null;
      if (!Array.isArray(fresh.live.players) || !fresh.live.players.length) return null;
      /* בדיקת פעילות חוזרת בתוך ה־CAS (סבב תיקוני שער): פעילות באותו
         משחק בין ההחלטה לכתיבה (קנייה/יציאה/אישור ששינו תוכן) משנה את
         טביעת־האצבע מול זו שנשמרה במצב הכלב — ההשעיה מתבטלת, וה־tick
         הבא יאפס את alertAt דרך נתיב הפעילות הרגיל של decideWatchdog. */
      if (liveActivityFingerprint(fresh.live) !== decision.state.fingerprint) return null;
      return {
        data: {
          ...(fresh.data || {}),
          suspendedLive: { ...fresh.live, suspendedAt: now },
        },
        live: null,
        config: { ...(fresh.config || {}), botOn: false, watchdog: null },
      };
    },
    { columns: "id, data, config, live, updated_at" }
  ).catch(() => null);
  if (!res?.ok || res.skipped) return { action: "suspend-aborted", snapshotted };
  alertAttemptMemory.delete(row.id);
  return { action: "suspended", snapshotted };
}
