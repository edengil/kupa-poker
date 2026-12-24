/* שמירת חלוקה ידנית ונעילת העברות מסומנות — חולץ
   מ־lib/paymentTracking.js (פריט C2, מנה 6 — מיצוי־בלבד, אפס שינוי
   התנהגות). מיוצא הלאה מ־paymentTracking.js, כך שאף יבואן לא השתנה. */
import {
  sessionHasBuyinChips,
  settlementPlayersFor,
  isLegacySettlement,
  edenNameIn,
  potPlanFor,
  potActualFor,
  potLegFor,
  POT_SINK_NAME,
} from "./nightShare";
import { CPS } from "./report";
import { fmtAmount } from "./poker/format.js";
import { savedSettlement, recordManualPayments } from "./savedSettlement";
import { sameShortfallAssign } from "./shortfallAssign";
import { sameBonuses } from "./bonusAssign";
import { paymentPlan, withFrozenPot } from "./paymentPlanCore";
import { transferMarkKey } from "./paymentTransferIdentity";

export function saveManualPayments(session, manualPayments, opts = {}) {
  const cps = sessionHasBuyinChips(session) ? (session.cps || CPS) : 1;
  // חובה להשתמש באותם שחקנים כמו paymentPlan/settlementTextForSession
  // (גולמיים, או הישנים כשה־basis ישן), אחרת ה-basis לא תואם והתשלומים
  // הידניים נזרקים בשקט.
  const players = settlementPlayersFor(session);
  const potOpts = isLegacySettlement(session)
    ? {}
    : {
        potAmount: potPlanFor(session),
        potLegAmount: potLegFor(session) ?? undefined,
        potDepositAmount: potActualFor(session),
        potSinkName: POT_SINK_NAME,
        edenName: edenNameIn(session),
      };
  const previous = paymentPlan(session);
  const currentSaved = savedSettlement(players, cps, session.manualSettlement, potOpts);
  const preferCreditors = Object.prototype.hasOwnProperty.call(opts, "preferCreditors")
    ? opts.preferCreditors
    : currentSaved.preferCreditors;
  const roundingDirs = Object.prototype.hasOwnProperty.call(opts, "roundingDirs")
    ? opts.roundingDirs
    : currentSaved.roundingDirs;
  /* שיוך חוסר ידני (בקשת עדן): מפה חדשה מגיעה ב־opts.shortfall — באותו
     דפוס של preferCreditors/roundingDirs; בלעדיה נשמרת המפה הקיימת. */
  const shortfall = Object.prototype.hasOwnProperty.call(opts, "shortfall")
    ? opts.shortfall
    : currentSaved.shortfall;
  /* תוספות־עדן (בקשת עדן): אותו דפוס בדיוק — opts.bonuses חדש, אחרת
     המפה הקיימת של הערב. כשהמפה לא השתנתה בשמירה הזו, נתיב הכתיבה
     לא חוסם עליה גם אם הפכה ללא־ממומנת באחסון (ממצא QA) — שמירה
     לא־קשורה תעבור, וה־resolver ימשיך לסמן bonusError עד לתיקון. */
  const bonuses = Object.prototype.hasOwnProperty.call(opts, "bonuses")
    ? opts.bonuses
    : currentSaved.bonuses;
  const bonusesChanged = !sameBonuses(currentSaved.bonuses, bonuses);
  const recorded = recordManualPayments(players, cps, manualPayments, {
    preferCreditors,
    roundingDirs,
    ...potOpts,
    shortfall,
    bonuses,
    validateBonuses: bonusesChanged,
  });
  const candidateSaved = savedSettlement(players, cps, recorded, potOpts);
  const paymentKey = (payment) => JSON.stringify([payment.from, payment.to, Math.round(+payment.amount || 0)]);
  const sameManualPayments =
    currentSaved.manualPayments.length === candidateSaved.manualPayments.length &&
    currentSaved.manualPayments.every((payment, index) => paymentKey(payment) === paymentKey(candidateSaved.manualPayments[index]));
  const samePreferCreditors =
    JSON.stringify(currentSaved.preferCreditors) === JSON.stringify(candidateSaved.preferCreditors);
  const sameRoundingDirs =
    JSON.stringify(currentSaved.roundingDirs || {}) === JSON.stringify(candidateSaved.roundingDirs || {});
  /* השוואת מפות השיוך על הצורה המנורמלת של ה־resolver (אחרי §8.5),
     בלי תלות בסדר המפתחות (תיקון QA): אותה מפה בסדר כתיבה הפוך היא
     אותה מפה — אחרת כל שמירה כזו הייתה מקדמת גרסת הסדר כוזבת. */
  const sameShortfall = sameShortfallAssign(currentSaved.shortfall, candidateSaved.shortfall);
  /* אותה השוואה מנורמלת ובלתי־תלוית־סדר גם למפת התוספות: אותה מפה
     בסדר כתיבה הפוך אינה שינוי ואינה מקדמת גרסה. */
  const sameBonusMap = sameBonuses(currentSaved.bonuses, candidateSaved.bonuses);
  const rawBasisChanged = Boolean(session.manualSettlement && session.manualSettlement.basis !== recorded.basis);

  if (session.manualSettlement && !rawBasisChanged && sameManualPayments && samePreferCreditors && sameRoundingDirs && sameShortfall && sameBonusMap) {
    return session;
  }

  const previousVersion = Number(session.manualSettlement?.settlementVersion);
  const settlementVersion =
    Number.isInteger(previousVersion) && previousVersion > 0 ? previousVersion + 1 : 2;
  const updatedDate = opts.now ? new Date(opts.now) : new Date();
  const settlementUpdatedAt = Number.isNaN(updatedDate.getTime())
    ? new Date().toISOString()
    : updatedDate.toISOString();
  const { shortfall: _recordedShortfall, bonuses: _recordedBonuses, ...recordedRest } = recorded;
  const next = {
    ...session,
    manualSettlement: {
      ...recordedRest,
      // מפת שיוך החוסר הנשמרת היא זו של המועמד (candidateSaved) — היא
      // כבר עברה את עיגול §8.5 של ה־resolver (roundShortfallMapUp5),
      // כך שהמפה הנשמרת מנורמלת לכפולות־5 מלכתחילה (נתיב־כתיבה נקי).
      // זה נכון גם למפה קיימת שנשמרה (בלי opts.shortfall) וגם למפה
      // חדשה שהעורך העביר. מפה ריקה לא נכתבת כלל — חזרה לאוטומטי.
      ...(candidateSaved.shortfall && Object.keys(candidateSaved.shortfall).length
        ? { shortfall: candidateSaved.shortfall }
        : {}),
      // מפת התוספות הנשמרת היא זו של המועמד — חיה ומעוגלת §8.5 כפי
      // שה־resolver צרך אותה; מפה ריקה לא נכתבת כלל.
      ...(candidateSaved.bonuses && Object.keys(candidateSaved.bonuses).length
        ? { bonuses: candidateSaved.bonuses }
        : {}),
      settlementVersion,
      settlementUpdatedAt,
    },
  };
  const plan = paymentPlan({ ...next, payments: undefined });
  const paid = {};
  const received = {};
  const confirmations = [];
  const key = transferMarkKey;
  const paidKeys = previous.transfers.filter((_, i) => previous.paid[i]).map(key);
  const receivedKeys = previous.transfers.filter((_, i) => previous.received[i]).map(key);
  plan.transfers.forEach((t, i) => {
    /* §7.5: שמירת העורך שומרת תוכנית בלבד — העברה ידנית חדשה לא מקבלת
       סימון ביצוע מעצם השמירה. רק סימונים קודמים על העברות זהות נישאים. */
    const match = paidKeys.indexOf(key(t));
    if (match !== -1) paid[i] = true;
    if (match !== -1) paidKeys.splice(match, 1);
    const got = receivedKeys.indexOf(key(t));
    if (got !== -1) received[i] = true;
    if (got !== -1) receivedKeys.splice(got, 1);
  });
  for (const event of previous.confirmations || []) {
    if (event?.pot || Number(event?.index) === -1) {
      confirmations.push({ ...event });
      continue;
    }
    const old = previous.transfers[event?.index];
    if (!old) continue;
    const idx = plan.transfers.findIndex((candidate) => key(candidate) === key(old));
    if (idx !== -1) confirmations.push({ ...event, index: idx });
  }
  const savedNext = {
    ...next,
    payments: {
      plan: plan.fingerprint,
      paid,
      received,
      ...(previous.potPaid ? { potPaid: true } : {}),
      confirmations,
    },
  };
  /* שמירת עורך ראשונה היא גם רגע הקפאה (Pot Boost): frozenPot נכתב
     מהסכום שהיה בתוכנית לפני השמירה, אם עוד לא נכתב. */
  return withFrozenPot(session, savedNext);
}

/**
 * נעילת עריכה על העברות מסומנות (החלטת עדן 4, 18.11): העברה שכבר נושאת
 * סימון «שולם»/«התקבל» נעולה — שמירת חלוקה ידנית שמשנה אותה (זהות
 * from/to/amount שלא תופיע בתוכנית החדשה) נחסמת, והמנהל מבטל קודם את
 * הסימון ואז עורך כרגיל. הבדיקה רצה מול התוכנית שהשמירה תייצר בפועל
 * (אותו חישוב של saveManualPayments), כך שהיא מדויקת גם כשהשינוי עקיף
 * (תשלום ידני חדש שמזיז את שאר החלוקה). העברות ידניות אינן "מסומנות"
 * לצורך הנעילה — הסימון שלהן הוא התשלום עצמו (כמו ב־settlementEditNotice).
 * השער חי בעורך (SavedSettlementEditor); saveManualPayments עצמו לא
 * נחסם, כדי שמסלול ביטול־הסימון של העברה ידנית ושחזורי ערבים היסטוריים
 * ימשיכו לעבוד בדיוק כמו היום.
 * @returns {{from: string, to: string, amount: number, paid: boolean, received: boolean}[]}
 */
export function markedTransfersBlockingSave(session, manualPayments, opts = {}) {
  const previous = paymentPlan(session);
  const marked = [];
  previous.transfers.forEach((t, i) => {
    /* §7.5: מאז שהתוכנית והביצוע נפרדים, גם העברה ידנית יכולה לשאת סימון
       ביצוע מפורש — וסימון כזה נועל אותה לעריכה כמו כל העברה מסומנת. */
    if (previous.paid[i] || previous.received[i]) {
      marked.push({
        from: t.from,
        to: t.to,
        amount: Math.round(Number(t.amount) || 0),
        paid: !!previous.paid[i],
        received: !!previous.received[i],
      });
    }
  });
  if (!marked.length) return [];
  const candidate = saveManualPayments(session, manualPayments, opts);
  if (candidate === session) return [];
  const candidatePlan = paymentPlan(candidate);
  const available = new Map();
  for (const t of candidatePlan.transfers) {
    const k = transferMarkKey(t);
    available.set(k, (available.get(k) || 0) + 1);
  }
  return marked.filter((m) => {
    const k = transferMarkKey(m);
    const left = available.get(k) || 0;
    if (left > 0) {
      available.set(k, left - 1);
      return false;
    }
    return true;
  });
}

/** נוסח הודעת החסימה של נעילת ההעברות המסומנות — מוצג בעורך החלוקה. */
export function markedSaveBlockMessage(blocked) {
  const list = (blocked || [])
    .map((t) => `${t.from} אל ${t.to} · ${fmtAmount(t.amount)}₪`)
    .join(", ");
  return (
    `אי אפשר לשמור את החלוקה: ההעברות הבאות כבר סומנו כהועברו והן נעולות לעריכה — ${list}. ` +
    "כדי לערוך אותן, בטלו קודם את הסימון שלהן מכרטיס הערב או מכרטיס החלוקה, ואז ערכו שוב."
  );
}
