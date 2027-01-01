/** מגביל מה שצופים רואים לפי הגדרת המנהל. */

import { sessionsForViewer } from "./lastSession.js";
import { projectPaymentsForViewer } from "./paymentTracking.js";
import { resolveCps } from "./report.js";
import {
  VIEWER_DATA_STRIP_KEYS,
  VIEWER_LIVE_STRIP_KEYS,
  VIEWER_MANUAL_SETTLEMENT_STRIP_KEYS,
  VIEWER_SESSION_STRIP_KEYS,
  manualPaymentsForViewer,
  stripKeys,
} from "./viewerProjection.js";

/**
 * ניקוי נתוני קופת החיסכון מערב לצופים (R4 — פרטיות קופה ברמת הנתונים):
 * שדות הקופה (savingsPot / savingsPotActual) הם נתוני מנהל בלבד, והעברת
 * הקופה מוקרנת החוצה גם מהתוכנית השמורה שב־payments. גם
 * manualSettlement.frozenActual מוסר — הוא סכום ה«בפועל» עצמו. ה־SQL
 * הציבורי מסיר את savingsPot; כאן מסירים את השאר בכל מצבי השיתוף, כדי
 * ששום סכום קופה לא יגיע למכשיר של צופה.
 */
/* מזהה החותמת הפנימי של הבוט (sid = מזהה הודעת וואטסאפ + אינדקס פקודה)
   חי על אירועי הקנייה באחסון, אבל הוא מזהה של הודעה חיצונית — לא נתון
   שצופה צריך לקבל. שאר שדות האירוע (סכום/זמן/סך/pot) כבר חשופים לצופה
   היום; רק ה־sid יוצא, בשחקני הלייב ובשורות הערבים השמורים. */
function stripEventSids(rows) {
  if (!Array.isArray(rows)) return rows;
  let changed = false;
  const out = rows.map((row) => {
    if (!row || typeof row !== "object" || !Array.isArray(row.buyinEvents)) return row;
    if (!row.buyinEvents.some((e) => e && typeof e === "object" && "sid" in e)) return row;
    changed = true;
    return {
      ...row,
      buyinEvents: row.buyinEvents.map((e) => {
        if (!e || typeof e !== "object" || !("sid" in e)) return e;
        const { sid, ...evRest } = e;
        return evRest;
      }),
    };
  });
  return changed ? out : rows;
}

function sessionForViewer(session) {
  if (!session || typeof session !== "object") return session;
  /* גל 7 (7.3): ההסרה מרשימת־ההסרה האחת ב־viewerProjection.js —
     coupleFills היא נתון מנהל ("לא לחשוף בקבוצה") ואסור שתגיע
     למכשיר צופה, גם לא בתוך ערב שמור, יחד עם שדות הקופה. */
  let out = stripKeys(session, VIEWER_SESSION_STRIP_KEYS);
  if (Array.isArray(out.entries)) out = { ...out, entries: stripEventSids(out.entries) };
  if (Array.isArray(out.players)) out = { ...out, players: stripEventSids(out.players) };
  /* frozenActual שב־manualSettlement הוא עצמו סכום הקופה בפועל — נתון
     מנהל שחייב להישאר מחוץ לנתוני הצופה (F4), וסימוני ההקפאה
     frozenReal/frozenAuto (גל 2) הם bookkeeping של המנהל בלבד. מפת
     החוסר הקפואה נשארת: היא נדרשת כדי שהצופה יחשב אותם סכומי שחקנים
     כמו המנהל, ואין בה סכום קופה. ההסרה — מרשימת־ההסרה האחת
     (viewerProjection.js); מיגרציית 202611090001 הביאה את צד ה־SQL
     לאותה רשימה בדיוק (גל 7, 7.3). */
  if (out.manualSettlement && typeof out.manualSettlement === "object") {
    let ms = stripKeys(out.manualSettlement, VIEWER_MANUAL_SETTLEMENT_STRIP_KEYS);
    /* שורת תשלום הקופה בתוך manualPayments (הכרעת עדן 1.1.2027):
       הרשימה עצמה נשארת לצופה (תשלומי שחקן־לשחקן הם חלק מהחלוקה
       שהוא רואה), אבל שורת הכיור חושפת מי מימן את הקופה ובאיזה
       סכום מלא — נתון מנהל, והיא מסוננת החוצה כאן וב־SQL
       (project_session_for_viewer, מיגרציה 202701010001) באותו
       תנאי בדיוק (manualPaymentsForViewer ב־viewerProjection.js). */
    const mp = manualPaymentsForViewer(ms.manualPayments);
    if (mp !== ms.manualPayments) ms = { ...ms, manualPayments: mp };
    if (ms !== out.manualSettlement) out = { ...out, manualSettlement: ms };
  }
  /* שער כלל 3 (25.11.2026): ערב שהמנהל עוד לא אישר לצפייה — הצופה לא
     מקבל את תוכנית החלוקה בכלל (payments יוצא מההקרנה). התאום ב־SQL:
     project_session_for_viewer ב־supabase/schema.sql. */
  if (!out.settlementApprovedAt && out.payments) {
    const { payments, ...rest } = out;
    return rest;
  }
  const payments = projectPaymentsForViewer(out.payments);
  return payments === out.payments ? out : { ...out, payments };
}

/**
 * הקרנת הלייב לצופה (גל 1): עד היום ההקרנה נגעה רק ב־data, והלייב הגולמי —
 * כולל coupleFills ושדות הקופה — עבר לצופה כמו שהוא ונשמר במכשירו. מעכשיו
 * גם הלייב מוקרן: שדות הקופה ומפת המילויים הזוגיים יוצאים, כל השאר נשאר
 * (שחקנים, cps, מצב המשחק).
 * גם applied יוצא כולו (גל 2ב סבב 5): זה יומן הביטולים הפנימי של הבוט —
 * רשומות לפי מזהה הודעת וואטסאפ, עם צילומי ev שנושאים sid. לצופה אין בו
 * שום שימוש, ואסור שמזהי ההודעות יגיעו למכשירו. הלייב הגולמי באחסון שומר
 * את applied — הבוט צריך אותו למסירות חוזרות; רק ההקרנה מסירה.
 */
function liveForViewer(live) {
  if (!live || typeof live !== "object") return live;
  /* גל 7 (7.3): ההסרה מרשימת־ההסרה האחת של ה־live — כולל potPaid
     לפי הכלל האחיד (נשמר באחסון, מוסר מכל הקרנת צופה). */
  const rest = stripKeys(live, VIEWER_LIVE_STRIP_KEYS);
  if (Array.isArray(rest.players)) return { ...rest, players: stripEventSids(rest.players) };
  return rest;
}

export function snapshotForViewer(snap) {
  if (!snap) return snap;
  const withLive = (out) => ("live" in snap ? { ...out, live: liveForViewer(snap.live) } : out);
  const shareHistory = snap.config?.shareHistory !== false;
  if (shareHistory) {
    /* גל 7 (7.3): הסרת שורש־הנתונים מרשימת־ההסרה האחת. */
    const dataRest = stripKeys(snap.data || {}, VIEWER_DATA_STRIP_KEYS);
    return withLive({
      ...snap,
      data: {
        ...dataRest,
        sessions: (snap.data?.sessions || []).map(sessionForViewer),
      },
    });
  }
  return withLive({
    ...snap,
    data: {
      plan: snap.data?.plan ?? null,
      roster: [],
      /* כינויים נשארים כדי לזהות את הצופה מול שמות בחלוקה */
      aliases: snap.data?.aliases && typeof snap.data.aliases === "object" ? snap.data.aliases : {},
      sessions: sessionsForViewer(snap.data?.sessions, { shareHistory: false }).map(sessionForViewer),
      yearly: [],
      monthly: [],
    },
  });
}

/* שער הג׳יטונים של הצופה = resolveCps האחד (גל 4, ממצא 13):
   לייב ← הגדרות ← ברירת מחדל. נשמר השם ההיסטורי לצרכנים ולבדיקות. */
export function viewerCps(snap, live) {
  return resolveCps(live, snap?.config);
}
