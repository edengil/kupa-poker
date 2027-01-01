/* ליבת תוכנית התשלום (paymentPlan) והקפאת הקופה (withFrozenPot) —
   חולץ מ־lib/paymentTracking.js (פריט C2, מנה 4 — מיצוי־בלבד, אפס
   שינוי התנהגות). מיוצא הלאה מ־paymentTracking.js, כך שאף יבואן
   לא השתנה. */
import {
  sessionHasPot,
  isLegacySettlement,
  edenNameIn,
  potActualFor,
  potPlanFor,
  potLegFor,
  resolveSettlement,
  hasPaymentMarks,
  storedPlanTransfersList,
  POT_SINK_NAME,
} from "./nightShare";
import { validateTransfers } from "./paymentValidation";
import { carryStoredPayments, matchTransferIndexes } from "./paymentTransferIdentity";
import { mergePotRows, potUnderfundedFor } from "./paymentPotRows";

/* החלוקה נפתרת דרך resolveSettlement (מודל הקופה 25.10): חייבים משלמים
   מלא, זוכים מקבלים אחרי חלוקת חוסר יחסית, והקופה ממומנת במלואה דרך
   העברות פנימיות מסומנות (pot/residual) שאינן מוצגות לשחקנים.
   כשהתוכנית משתנה, סימוני «שולם»/«התקבל» על העברות זהות עוברים אליה
   (carryStoredPayments) — לא נמחקים, ולא מדביקים וי על העברות אחרות. */
export function paymentPlan(session) {
  /* הגנת הקפאה (B1, כלל ברזל 8 — 25.11.2026): ערב שכבר יש בו סימון
     תשלום כלשהו לעולם לא מחושב מחדש. התוכנית השמורה ב־payments.plan
     מוגשת כמות שהיא (העברות, טביעת־אצבע, סימונים, אישורים), כי הסימונים
     הם מפות־אינדקס עליה — חישוב מחדש יצמיד אותם להעברות אחרות וישנה
     ערב סגור בדיעבד. זה תופס גם את נתיב ה־RPC: mark_group_payment כותב
     את התוכנית והסימונים למסד, ומרגע שיש סימון כל לקוח מגיש את השמור —
     לכן ההקפאה לא דורשת שינוי סכמה/DDL. ה־problems היחידים שמוצגים
     למנהל במצב מוקפא הם של החלוקה הידנית שלא נטענה (manualError). */
  if (hasPaymentMarks(session)) {
    const stored = storedPlanTransfersList(session?.payments?.plan);
    if (stored) {
      const problems = [];
      let resolvedForProblems = null;
      try {
        resolvedForProblems = resolveSettlement(session);
        if (resolvedForProblems.manualError) {
          const p = resolvedForProblems.manualError.payment || {};
          problems.push(
            `החלוקה הידנית לא נטענה: התשלום ${p.from || "?"} → ${p.to || "?"} (${p.amount ?? "?"}₪) נדחה — ${resolvedForProblems.manualError.message} שאר התשלומים הידניים של הערב לא הופעלו; תקנו בעורך החלוקה.`
          );
        }
        if (resolvedForProblems.bonusError) {
          problems.push(
            `תוספות־עדן לא הוחלו: ${resolvedForProblems.bonusError.message} החלוקה מוצגת בלעדיהן; תקנו בעורך החלוקה.`
          );
        }
        if (resolvedForProblems.basisError) {
          problems.push(
            `החלוקה הידנית לא נטענה: ${resolvedForProblems.basisError.message} — התשלומים הידניים, מפת החוסר ותוספות־עדן השמורים לא הופעלו; תקנו בעורך החלוקה.`
          );
        }
      } catch { /* ערב חריג — התוכנית השמורה עדיין מוגשת */ }
      const legacyFrozen = isLegacySettlement(session);
      /* שורת קופה בתוכנית שמורה: שורה מסומנת (pot) — או, בערב לא־לגאסי,
         שורה שהיעד שלה הוא הכיור גם בלי דגל. תשלומים ידניים לקופה נשמרו
         בתוכניות בלי סימון pot (באג 1.1.2027, ערב 30.12.2026): השורה היא
         שורת הקופה של הערב, לא שורת שחקן — מחלצים אותה לכאן. בערבי לגאסי
         (פורמט 09.11/04.11) שורה לא־מסומנת נשארת ברשימה, בדיוק כמו בהגשה
         הישנה. */
      const isStoredPotRow = (t) => Boolean(t.pot) || (!legacyFrozen && t.to === POT_SINK_NAME);
      const storedPotRows = stored.filter(isStoredPotRow);
      const hasUnflaggedPotRow = storedPotRows.some((t) => !t.pot);
      let potTransfer = mergePotRows(storedPotRows.map((t) => (t.pot ? t : { ...t, pot: true })));
      if (!potTransfer && sessionHasPot(session) && !legacyFrozen && potActualFor(session) > 0) {
        /* שורת הקופה אינה חלק מה־fingerprint הקנוני, לכן בתוכניות שמורות
           בפורמט הנוכחי אין שורה מסומנת — משחזרים אותה: הנושא מהחישוב
           החי (מי שמנתב את הקופה בערב הזה), והסכום הוא ה«בפועל» הנוכחי
           (שורת התצוגה של המנהל — עריכת בפועל אחרי הקפאה נראית רק בה,
           ולעולם לא בתוכנית השחקנים). אבל הנושא נלקח מהחישוב רק כשהוא
           הצליח: ב־manualError החישוב החזיר תוכנית־רפאים (כל הידניים
           נזרקו והמנוע חילק מאפס), ושם מתוכה שייך לחלוקה שאיש לא אישר —
           נפילה לעדן, נושא ההפקדה לפי המודל (תיקון באג 1.1.2027). */
        const bearer = !resolvedForProblems?.manualError
          ? resolvedForProblems?.transfers.find((t) => t.pot)?.from || null
          : null;
        const from = bearer || edenNameIn(session);
        if (from) potTransfer = { from, to: POT_SINK_NAME, amount: potActualFor(session), pot: true };
      }
      /* שורות זוגיות בתוכנית השמורה נשמרות בלי fromSplit (ה־fingerprint
         מוריד אותו), אבל התשלומים הידניים ב־manualSettlement נושאים אותו —
         משחזרים אותו מהם לפי זהות (from/to/amount), כדי שהתצוגה המוקפאת
         תהיה זהה למה שהיה לפני ההקפאה. סכומים לא משתנים.
         הצריכה אחת־לאחת לפי סדר (תור לכל שלשה, כמו matchTransferIndexes):
         שתי שורות זוגיות זהות בשלשה עם פיצולים שונים — כל אחת מקבלת את
         הפיצול שלה, לא את האחרון במפה (ממצא ציד־באגים 3). */
      const splitQueues = new Map();
      for (const p of session.manualSettlement?.manualPayments || []) {
        if (!p?.fromSplit) continue;
        const k = JSON.stringify([p.from, p.to, p.amount]);
        if (!splitQueues.has(k)) splitQueues.set(k, []);
        splitQueues.get(k).push(p.fromSplit);
      }
      const enriched = stored.map((t) => {
        if (!t.joint || t.fromSplit) return t;
        const queue = splitQueues.get(JSON.stringify([t.from, t.to, t.amount]));
        const split = queue && queue.length ? queue.shift() : null;
        return split ? { ...t, fromSplit: { ...split } } : t;
      });
      /* שורת קופה בתוך רשימה שמורה מופרדת החוצה ל־potTransfer — הצורה
         הקנונית של כל שאר המסלולים. שורת קופה לא מסומנת נשארת ברשימה
         רק בערבי לגאסי (ראו isStoredPotRow למעלה). */
      const transfers = enriched.filter((t) => !isStoredPotRow(t));
      const storedPotIndex = stored.findIndex((t) => t.pot);
      let paid = { ...(session.payments.paid || {}) };
      let received = { ...(session.payments.received || {}) };
      let confirmations = Array.isArray(session.payments?.confirmations)
        ? session.payments.confirmations.map((event) => ({ ...event }))
        : [];
      let potPaidFromUnflaggedRow = false;
      if (hasUnflaggedPotRow) {
        /* חילוץ שורת כיור לא־מסומנת מתוך הרשימה מזיז את אינדקסי השורות
           שאחריה: הסימונים והאירועים ממופים מחדש לפי זהות העברה — אותו
           מנגנון כמו carryStoredPayments. סימון על שורת הקופה עצמה הופך
           ל־potPaid, ואירוע אישור עליה — לאירוע קופה קנוני (index ‎-1),
           בדיוק כמו אירוע על שורה מסומנת בתוכנית ישנה. */
        const keptStored = stored.filter((t) => !isStoredPotRow(t));
        const indexMap = matchTransferIndexes(stored, keptStored);
        const remapMarks = (map) => {
          const out = {};
          for (const [oldIndex, newIndex] of indexMap) {
            if (map?.[oldIndex]) out[newIndex] = true;
          }
          return out;
        };
        stored.forEach((t, i) => {
          if (isStoredPotRow(t) && !t.pot && (session.payments.paid?.[i] || session.payments.received?.[i])) {
            potPaidFromUnflaggedRow = true;
          }
        });
        paid = remapMarks(session.payments.paid);
        received = remapMarks(session.payments.received);
        confirmations = [];
        for (const event of session.payments.confirmations || []) {
          if (!event) continue;
          if (event.pot || Number(event.index) === -1) {
            confirmations.push({ ...event });
            continue;
          }
          const target = stored[Number(event.index)];
          if (target && isStoredPotRow(target)) {
            confirmations.push({ ...event, index: -1, pot: true });
            continue;
          }
          const newIndex = indexMap.get(Number(event.index));
          if (newIndex !== undefined) confirmations.push({ ...event, index: newIndex });
        }
      }
      return {
        transfers,
        potTransfer,
        /* potPaid מפורש, או הסימון ההיסטורי: paid על אינדקס שורת הקופה
           בתוכנית השמורה (הצורה שבה נשמר לפני שדה potPaid נפרד), או
           סימון על שורת הכיור הלא־מסומנת שחולצה למעלה. */
        potPaid:
          Boolean(session.payments?.potPaid) ||
          potPaidFromUnflaggedRow ||
          (storedPotIndex >= 0 && Boolean(session.payments?.paid?.[storedPotIndex])),
        fingerprint: session.payments.plan,
        paid,
        received,
        confirmations,
        problems,
        /* דגל מבני לשולחי הוראות־לשחקנים (התראות/תזכורות): חלוקה ידנית
           שבורה — אסור לשלוח מהתוכנית הזו הוראות תשלום (ממצא ציד־באגים 1). */
        ...(resolvedForProblems?.manualError ? { manualError: true } : {}),
        frozen: true,
        /* «הפרש קופה» בתצוגה מוקפאת: כשההפרדה עדיין נגזרת מהערב (ערב
           שסומן בלי הקפאת־בסיס, או הקפאה ששמרה frozenLeg) — אותו מספר
           כמו בתצוגה החיה, כדי שהשורה לא תיעלם בסימון; בהקפאה מלאה
           (frozenActual/מפה/הקפאה ישנה) — 0, ההפרש כבר בתוך הערכים. */
        potDiff: resolvedForProblems?.potDiff || 0,
        /* הפרשת הורדת־הקופה הנגזרת (הכרעת עדן 1.1.2027) — מהחישוב הטהור,
           לתצוגת המנהל; התוכנית השמורה עצמה מוגשת כמות שהיא. */
        potAllocation: resolvedForProblems?.potAllocation || null,
        /* מימון־חסר גם בענף המוקפא — מהחישוב הטהור (resolvedForProblems),
           לא משורת התצוגה המשוחזרת למעלה. */
        potUnderfunded: potUnderfundedFor(resolvedForProblems),
      };
    }
  }
  const resolved = resolveSettlement(session);
  const allTransfers = resolved.transfers;
  const expected = resolved.expected;
  // הוולידציה המחמירה חלה על ערבי קופה בלבד: בערבים שלפני 10.10.2026 עודף
  // ברישום הוא חלק מההיסטוריה (הכסף נסגר אז בפועל) — לא שגיאה לתפוס.
  const problems = sessionHasPot(session) ? validateTransfers(expected, allTransfers) : [];
  // חלוקה ידנית שלא נטענה (תשלום שמור שלא עובר ולידציה מול היתרות) —
  // מוצגת למנהל כבעיה מפורשת, לא כחלוקה "נקייה" (ממצא ביקורת 3).
  // problems נצרכים רק במסכי מנהל (LastSettlementCard תחת isAdmin).
  if (resolved.manualError) {
    const p = resolved.manualError.payment || {};
    problems.push(
      `החלוקה הידנית לא נטענה: התשלום ${p.from || "?"} → ${p.to || "?"} (${p.amount ?? "?"}₪) נדחה — ${resolved.manualError.message} שאר התשלומים הידניים של הערב לא הופעלו; תקנו בעורך החלוקה.`
    );
  }
  // תוספות־עדן שלא הוחלו (מפה שמורה מעבר לזמין / עדן לא בערב) — בעיה
  // מפורשת למנהל כמו manualError, לא חלוקה "נקייה" (ממצא QA).
  if (resolved.bonusError) {
    problems.push(
      `תוספות־עדן לא הוחלו: ${resolved.bonusError.message} החלוקה מוצגת בלעדיהן; תקנו בעורך החלוקה.`
    );
  }
  // בסיס שהשתנה אחרי שמירת החלוקה הידנית זרק את התוכן הידני השמור —
  // בעיה מפורשת למנהל כמו manualError, לא חלוקה אוטומטית "נקייה"
  // (ממצא ציד־באגים 4).
  if (resolved.basisError) {
    problems.push(
      `החלוקה הידנית לא נטענה: ${resolved.basisError.message} — התשלומים הידניים, מפת החוסר ותוספות־עדן השמורים לא הופעלו; תקנו בעורך החלוקה.`
    );
  }
  /* התוכנית הקנונית לסימונים = העברות־שחקנים בלבד. העברת הקופה והעברות
     ה"עודף" הפנימיות הן נתוני מנהל: הן לא חלק מה־fingerprint (שינוי סכום
     קופה לא פוסל סימונים — R3), לא נספרות בסגירת הערב אצל שחקנים, ולא
     יוצאות לצופים (R4). הקופה חוזרת בנפרד כ־potTransfer עם סימון משלה
     (potPaid) שרק המנהל רואה ומסמן. */
  /* רגל הפרשת הורדת־הקופה (potAllocation, הכרעת עדן 1.1.2027) היא נתון
     מנהל פנימי כמו שורת הקופה — לא שורת שחקן, לא חלק מה־fingerprint. */
  const transfers = allTransfers.filter((t) => !t.pot && !t.residual && !t.potAllocation);
  const potTransfer = mergePotRows(allTransfers.filter((t) => t.pot));
  // ה-fingerprint לא כולל fromSplit (מטא-דאטה פנימי) כדי לא לאפס סימוני «שולם» קיימים
  const fingerprint = JSON.stringify(transfers.map(({ fromSplit, ...rest }) => rest));
  const samePlan = session.payments?.plan === fingerprint;
  let paid;
  let received;
  let confirmations;
  let carriedPotPaid = false;
  if (samePlan) {
    paid = { ...(session.payments.paid || {}) };
    received = { ...(session.payments.received || {}) };
    confirmations = Array.isArray(session.payments?.confirmations)
      ? session.payments.confirmations.map((event) => ({ ...event }))
      : [];
  } else {
    ({ paid, received, confirmations, potPaid: carriedPotPaid } = carryStoredPayments(
      session.payments,
      transfers
    ));
  }
  const potPaid = Boolean(session.payments?.potPaid || carriedPotPaid);
  /* הכרעת עדן 25.11.2026 (§7.5): העברה ידנית בתוכנית היא תכנון בלבד —
     היא לא מסומנת "שולם/התקבל" מעצם היותה ידנית. פעם paymentPlan סימן
     כל העברה ידנית כמבוצעת, כך שבחירת מי־מעביר־למי בעורך נראתה כביצוע.
     סימון ביצוע הוא רק markTransfer/markReceipt/markPotPaid המפורשים. */
  /* potDiff (הכרעת עדן 6.12.2026, 13:07): הפרש רשום↔«בפועל» ערוך שזוכה
     לעדן בתוכנית הזו עצמה — לתצוגת המנהל בלבד (כרטיס החלוקה). */
  return { transfers, potTransfer, potPaid, fingerprint, paid, received, confirmations, problems, ...(resolved.manualError ? { manualError: true } : {}), potDiff: resolved.potDiff || 0, potAllocation: resolved.potAllocation || null, potUnderfunded: potUnderfundedFor(resolved) };
}

/**
 * הקפאת Pot Boost בכתב: הסימון הראשון (או שמירת העורך הראשונה) על ערב
 * עם חלוקה שמורה כותב את frozenPot לתוך manualSettlement — סכום הקופה
 * שעליו נבנתה התוכנית המאושרת. מרגע זה potPlanFor משרת את המוקפא.
 * ערב בלי manualSettlement לא מקבל כאן מבנה חדש: ההקפאה שלו היא
 * התוכנית השמורה ב־payments.plan עצמה (ראו paymentPlan).
 */
export function withFrozenPot(session, nextSession) {
  const ms = nextSession?.manualSettlement;
  if (!ms || ms.frozenPot != null) return nextSession;
  if (!sessionHasPot(nextSession)) return nextSession;
  const pot = potPlanFor(session);
  if (!(pot > 0)) return nextSession;
  /* הפרדת הרגל (הכרעת עדן 6.12.2026, 13:07): אם ברגע ההקפאה ההפרדה
     פעילה (potLegFor על הערב הנוכחי), שומרים גם את הרגל שהוצגה
     (frozenLeg) — כך הערכים שהמנהל ראה לפני הסימון/שמירת־העורך הם
     בדיוק הערכים שאחריו, והחישוב החי ממשיך מהם גם אם הסימונים יוסרו.
     בלי הפרדה פעילה לא נכתב כלום נוסף — התנהגות ההקפאה כמקודם. */
  const leg = potLegFor(session);
  return {
    ...nextSession,
    manualSettlement: { ...ms, frozenPot: pot, ...(leg != null ? { frozenLeg: leg } : {}) },
  };
}
