import {
  playersFromSession,
  sessionHasBuyinChips,
  sessionHasPot,
  settlementPlayersFor,
  isLegacySettlement,
  edenNameIn,
  potRecordedFor,
  potActualFor,
  potPlanFor,
  potLegFor,
  nightGap,
  resolveSettlement,
  hasPaymentMarks,
  storedPlanTransfersList,
  POT_SINK_NAME,
} from "./nightShare";
import { CPS, netOf } from "./report";
import { savedSettlement, recordManualPayments } from "./savedSettlement";
import { sameShortfallAssign } from "./shortfallAssign";
import { sameBonuses } from "./bonusAssign";
import { canon, DEFAULT_ALIASES, r2 } from "./poker/helpers";

/**
 * ולידציה חשבונאית על רשימת ההעברות הסופית מול היתרות הצפויות.
 * תופס באגים מסוג "איציק משלם פחות / קובי מקבל פחות" (ערב 10.10.2026):
 * כל זוכה חייב לקבל מלא, כל חייב חייב לשלם מלא, סכומים שלמים, סה"כ מאוזן.
 * @param {{name: string, net: number}[]} expected - יתרות צפויות בשקלים
 * @param {object[]} transfers
 * @returns {string[]} רשימת בעיות (מערך ריק = תקין)
 */
export function validateTransfers(expected, transfers) {
  const problems = [];
  const paid = Object.create(null);
  const received = Object.create(null);
  let totalOut = 0;
  let totalIn = 0;
  for (const t of transfers || []) {
    const amt = Number(t.amount);
    if (!Number.isInteger(amt) || amt <= 0) {
      problems.push(`סכום לא תקין בהעברה: ${t.from || "?"} → ${t.to || "?"} (${t.amount})`);
      continue;
    }
    if (t.fromSplit && typeof t.fromSplit === "object") {
      /* אינוריאנט העברה זוגית (גל 4, שער 0.1): סכום ההעברה חייב להיות
         בדיוק סכום הפיצול — ניתוב־הקופה הקטין פעם את הסכום בלי לגעת
         בפיצול, והפער התגלה רק בעקיפין דרך סך התוכנית מול ההתחייבויות. */
      const splitSum = Object.values(t.fromSplit).reduce((s, a) => s + (Number(a) || 0), 0);
      if (Math.round(splitSum) !== amt) {
        problems.push(
          `פיצול לא מאוזן בהעברה: ${t.from || "?"} → ${t.to || "?"} (סכום ${amt}₪ מול פיצול ${Math.round(splitSum)}₪)`
        );
      }
      for (const [name, a] of Object.entries(t.fromSplit)) {
        paid[name] = (paid[name] || 0) + a;
        totalOut += a;
      }
    } else if (t.from) {
      paid[t.from] = (paid[t.from] || 0) + amt;
      totalOut += amt;
    }
    if (t.to) {
      received[t.to] = (received[t.to] || 0) + amt;
      totalIn += amt;
    }
  }
  if (totalOut !== totalIn) {
    problems.push(`סך ההעברות לא מאוזן: משולם ${totalOut}₪ מול מתקבל ${totalIn}₪`);
  }
  const TOL = 1; // טולרנטיות לעיגולים בלבד — לא להסתרת פערים אמיתיים
  for (const { name, net } of expected || []) {
    const n = Math.round(Number(net) || 0);
    const got = Math.round(received[name] || 0);
    const gave = Math.round(paid[name] || 0);
    /* בדיקת מעמד־נטו (הכרעת 19.11): מאז שהעודף מזוכה לעדן על שמו, אותו
       שחקן יכול גם לשלם וגם לקבל באותה תוכנית (עדן החייב מקבל שורות
       עודף מחייבים אחרים), ובדיקה חד־צדדית צועקת על תוכנית תקינה. מה
       שחייב להתאזן הוא המעמד נטו: קיבל − שילם = הצפוי. הבדיקה גם חזקה
       מהישנה — היא תופסת גם קבלת־יתר של חייב ותשלום־יתר של זוכה. */
    const netFlow = got - gave;
    if (Math.abs(netFlow - n) > TOL) {
      if (n > 0) {
        problems.push(`${name} אמור לקבל ${n}₪ אבל מקבל ${netFlow}₪ נטו (קיבל ${got}₪, שילם ${gave}₪)`);
      } else if (n < 0) {
        problems.push(`${name} אמור לשלם ${-n}₪ אבל משלם ${-netFlow}₪ נטו (שילם ${gave}₪, קיבל ${got}₪)`);
      } else {
        problems.push(`${name} אמור להיות מאוזן אבל הוא ${netFlow}₪ נטו (קיבל ${got}₪, שילם ${gave}₪)`);
      }
    }
  }
  return problems;
}

/** זהות של העברה לצורך סימונים: מי, למי, כמה — בלי דגלים.
    manual/pair אינם חלק מהזהות: אותה העברה מופיעה בתוכנית השמורה של
    24.10 כ־manual ובתוכנית המחושבת כ־pair, והסימון שייך להעברה עצמה.
    כשהדגל היה חלק מהמפתח, הסימונים על נתנאל→אופיר 150 אבדו בתצוגה
    ו־rpcMarkTarget החזיר null (פסילת בודק B, סבב 2). */
const transferMarkKey = (t) =>
  JSON.stringify([t?.from, t?.to, Math.round(Number(t?.amount) || 0)]);

/**
 * ההעברות של התוכנית השמורה ב־payments.plan — ה־fingerprint הוא ה־JSON
 * של רשימת ההעברות עצמה, אז אפשר לשחזר ממנו את התוכנית הישנה.
 * מחזיר null כשהמחרוזת השמורה אינה רשימת העברות (פורמט לא מוכר).
 */
function storedPlanTransfers(plan) {
  if (typeof plan !== "string" || !plan) return null;
  try {
    const parsed = JSON.parse(plan);
    if (!Array.isArray(parsed)) return null;
    const ok = parsed.every(
      (t) => t && typeof t === "object" && typeof t.from === "string" && typeof t.to === "string"
    );
    return ok ? parsed : null;
  } catch {
    return null;
  }
}

/** מיפוי אינדקס־בתוכנית־ישנה → אינדקס־בתוכנית־חדשה לפי זהות העברה; כל העברה נצרכת פעם אחת. */
function matchTransferIndexes(oldTransfers, newTransfers) {
  const queues = new Map();
  newTransfers.forEach((t, i) => {
    const k = transferMarkKey(t);
    if (!queues.has(k)) queues.set(k, []);
    queues.get(k).push(i);
  });
  const map = new Map();
  oldTransfers.forEach((t, i) => {
    const queue = queues.get(transferMarkKey(t));
    if (queue && queue.length) map.set(i, queue.shift());
  });
  return map;
}

/**
 * סימונים שמורים מתוכנית קודמת, מועברים לתוכנית הנוכחית לפי זהות העברה.
 * העברה זהה (from/to/amount) שומרת את ה־✓ שלה גם כשהתוכנית סביבה השתנתה
 * (תיקון קופה, מפת חוסר, שינוי בקוד החלוקה); העברה שונה לא מקבלת וי של אחרת.
 * תוכניות ישנות כוללות גם את העברת הקופה ברשימה — סימון עליה משוחזר
 * כ־potPaid (היא כבר לא חלק מרשימת ההעברות הקנונית). אירועי אישור של
 * הקופה (pot) עוברים כמו שהם.
 */
function carryStoredPayments(storedPayments, newTransfers) {
  const paid = {};
  const received = {};
  const confirmations = [];
  let potPaid = false;
  const oldTransfers = storedPlanTransfers(storedPayments?.plan);
  if (!oldTransfers) return { paid, received, confirmations, potPaid };
  const indexMap = matchTransferIndexes(oldTransfers, newTransfers);
  oldTransfers.forEach((t, oldIndex) => {
    if (t?.pot && (storedPayments.paid?.[oldIndex] || storedPayments.received?.[oldIndex])) {
      potPaid = true;
    }
  });
  for (const [oldIndex, newIndex] of indexMap) {
    if (storedPayments.paid?.[oldIndex]) paid[newIndex] = true;
    if (storedPayments.received?.[oldIndex]) received[newIndex] = true;
  }
  for (const event of storedPayments.confirmations || []) {
    if (!event) continue;
    if (event.pot || Number(event.index) === -1) {
      confirmations.push({ ...event });
      continue;
    }
    /* אישור שנרשם על שורת הקופה בתוכנית ישנה כאינדקס רגיל (בלי דגל pot —
       כך שמרו ה־RPC והלקוחות שלפני המודל הנוכחי; בייצור 24.10: אירוע
       index 5) מומר לצורת הקופה הקנונית. הדגל potPaid שרד גם קודם דרך
       מפות ה־paid/received, אבל שורת המי/מתי נפלה כי לשורת הקופה אין
       אינדקס בתוכנית החדשה (ממצא בודק A). */
    if (oldTransfers[Number(event.index)]?.pot) {
      confirmations.push({ ...event, index: -1, pot: true });
      continue;
    }
    const newIndex = indexMap.get(Number(event.index));
    if (newIndex !== undefined) confirmations.push({ ...event, index: newIndex });
  }
  return { paid, received, confirmations, potPaid };
}

/* החלוקה נפתרת דרך resolveSettlement (מודל הקופה 25.10): חייבים משלמים
   מלא, זוכים מקבלים אחרי חלוקת חוסר יחסית, והקופה ממומנת במלואה דרך
   העברות פנימיות מסומנות (pot/residual) שאינן מוצגות לשחקנים.
   כשהתוכנית משתנה, סימוני «שולם»/«התקבל» על העברות זהות עוברים אליה
   (carryStoredPayments) — לא נמחקים, ולא מדביקים וי על העברות אחרות. */
/* כמה שורות קופה (כמה חייבים מממנים את הקופה ישירות) מתמזגות לשורת
   potTransfer קנונית אחת — עם fromSplit לפי נושא, כמו שורת הקופה
   הזוגית בייצור. שורה אחת חוזרת כמו שהיא. */
export function mergePotRows(rows) {
  if (!rows || rows.length === 0) return null;
  if (rows.length === 1) return rows[0];
  const fromSplit = {};
  for (const row of rows) {
    if (row.fromSplit) {
      for (const [name, part] of Object.entries(row.fromSplit)) {
        fromSplit[name] = (fromSplit[name] || 0) + part;
      }
    } else if (row.from) {
      fromSplit[row.from] = (fromSplit[row.from] || 0) + row.amount;
    }
  }
  const names = Object.keys(fromSplit);
  return {
    from: names.join(" ו"),
    to: rows[0].to,
    amount: rows.reduce((s, r) => s + r.amount, 0),
    pot: true,
    joint: true,
    fromSplit,
  };
}

/* מימון־חסר של הקופה (הכרעת עדן 6.12.2026, 14:14): כשהקופה בתוכנית
   מומנה בפועל פחות מהרגל המתוכננת (potFunded < potPlanned של ה־resolver)
   — מחזירים { funded, planned } לסימון מפורש למנהל בלבד; אחרת null
   ואין שום שינוי תצוגה. ההשוואה היא מול הרגל המתוכננת בלבד: shortfall
   בפני עצמו אינו מימון־חסר (ב־5.12 החוסר 47.5 אבל הקופה מומנה במלואה).
   נגזר תמיד מה־potFunded האמיתי של החישוב — לעולם לא מסכום שורת
   התצוגה potTransfer.amount, שבענף המוקפא משוחזרת מ־potActualFor. */
function potUnderfundedFor(resolved) {
  const funded = resolved?.potFunded;
  const planned = resolved?.potPlanned;
  if (funded == null || planned == null) return null;
  return funded < planned ? { funded: r2(funded), planned: r2(planned) } : null;
}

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
      } catch { /* ערב חריג — התוכנית השמורה עדיין מוגשת */ }
      let potTransfer = mergePotRows(stored.filter((t) => t.pot));
      if (!potTransfer && sessionHasPot(session) && !isLegacySettlement(session) && potActualFor(session) > 0) {
        /* שורת הקופה אינה חלק מה־fingerprint הקנוני, לכן בתוכניות שמורות
           בפורמט הנוכחי אין שורה מסומנת — משחזרים אותה: הנושא מהחישוב
           החי (מי שמנתב את הקופה בערב הזה), והסכום הוא ה«בפועל» הנוכחי
           (שורת התצוגה של המנהל — עריכת בפועל אחרי הקפאה נראית רק בה,
           ולעולם לא בתוכנית השחקנים). */
        const bearer = resolvedForProblems?.transfers.find((t) => t.pot)?.from || null;
        const from = bearer || edenNameIn(session);
        if (from) potTransfer = { from, to: POT_SINK_NAME, amount: potActualFor(session), pot: true };
      }
      /* שורות זוגיות בתוכנית השמורה נשמרות בלי fromSplit (ה־fingerprint
         מוריד אותו), אבל התשלומים הידניים ב־manualSettlement נושאים אותו —
         משחזרים אותו מהם לפי זהות (from/to/amount), כדי שהתצוגה המוקפאת
         תהיה זהה למה שהיה לפני ההקפאה. סכומים לא משתנים. */
      const splitByKey = new Map();
      for (const p of session.manualSettlement?.manualPayments || []) {
        if (p?.fromSplit) splitByKey.set(JSON.stringify([p.from, p.to, p.amount]), p.fromSplit);
      }
      const enriched = stored.map((t) => {
        if (!t.joint || t.fromSplit) return t;
        const split = splitByKey.get(JSON.stringify([t.from, t.to, t.amount]));
        return split ? { ...t, fromSplit: { ...split } } : t;
      });
      /* שורת קופה מסומנת (pot:true) בתוך רשימה שמורה ישנה מופרדת החוצה
         ל־potTransfer — הצורה הקנונית של כל שאר המסלולים. שורת קופה לא
         מסומנת (פורמט 09.11/04.11) נשארת ברשימה, בדיוק כמו בהגשה הישנה. */
      const transfers = enriched.filter((t) => !t.pot);
      const storedPotIndex = stored.findIndex((t) => t.pot);
      return {
        transfers,
        potTransfer,
        /* potPaid מפורש, או הסימון ההיסטורי: paid על אינדקס שורת הקופה
           בתוכנית השמורה (הצורה שבה נשמר לפני שדה potPaid נפרד). */
        potPaid:
          Boolean(session.payments?.potPaid) ||
          (storedPotIndex >= 0 && Boolean(session.payments?.paid?.[storedPotIndex])),
        fingerprint: session.payments.plan,
        paid: { ...(session.payments.paid || {}) },
        received: { ...(session.payments.received || {}) },
        confirmations: Array.isArray(session.payments?.confirmations)
          ? session.payments.confirmations.map((event) => ({ ...event }))
          : [],
        problems,
        frozen: true,
        /* «הפרש קופה» בתצוגה מוקפאת: כשההפרדה עדיין נגזרת מהערב (ערב
           שסומן בלי הקפאת־בסיס, או הקפאה ששמרה frozenLeg) — אותו מספר
           כמו בתצוגה החיה, כדי שהשורה לא תיעלם בסימון; בהקפאה מלאה
           (frozenActual/מפה/הקפאה ישנה) — 0, ההפרש כבר בתוך הערכים. */
        potDiff: resolvedForProblems?.potDiff || 0,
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
  /* התוכנית הקנונית לסימונים = העברות־שחקנים בלבד. העברת הקופה והעברות
     ה"עודף" הפנימיות הן נתוני מנהל: הן לא חלק מה־fingerprint (שינוי סכום
     קופה לא פוסל סימונים — R3), לא נספרות בסגירת הערב אצל שחקנים, ולא
     יוצאות לצופים (R4). הקופה חוזרת בנפרד כ־potTransfer עם סימון משלה
     (potPaid) שרק המנהל רואה ומסמן. */
  const transfers = allTransfers.filter((t) => !t.pot && !t.residual);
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
  return { transfers, potTransfer, potPaid, fingerprint, paid, received, confirmations, problems, potDiff: resolved.potDiff || 0, potUnderfunded: potUnderfundedFor(resolved) };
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

function actorName(by) {
  const name = typeof by === "string" ? by.trim() : "";
  return name || null;
}

function rememberConfirmation(confirmations, index, action, by, enabled) {
  const list = Array.isArray(confirmations) ? [...confirmations] : [];
  const name = actorName(by);
  if (enabled && name) {
    list.push({ index, action, by: name, at: new Date().toISOString() });
  }
  return list;
}

export function markTransfer(session, index, isPaid, by = null) {
  const { transfers, fingerprint, paid, received, confirmations, potPaid } = paymentPlan(session);
  if (!transfers[index]) return session;
  /* §7.5: גם העברה ידנית מסומנת/מבוטלת כמו כל העברה — ביטול סימון לא
     מוחק יותר את התשלום הידני מהתוכנית (התוכנית והביצוע נפרדים). */
  const next = {
    ...session,
    payments: {
      plan: fingerprint,
      paid: { ...paid, [index]: isPaid },
      received,
      ...(potPaid ? { potPaid: true } : {}),
      confirmations: rememberConfirmation(confirmations, index, "paid", by, isPaid),
    },
  };
  return withFrozenPot(session, next);
}

/** סימון «התקבל» אצל מי שאמור לקבל — אותו אובייקט payments, מפה נפרדת. */
export function markReceipt(session, index, isReceived, by = null) {
  const { transfers, fingerprint, paid, received, confirmations, potPaid } = paymentPlan(session);
  if (!transfers[index]) return session;
  /* §7.5: גם להעברה ידנית מותר סימון "התקבל" מפורש — היא כבר לא חסומה
     ולא מסומנת מעצמה; הסימון הוא פעולת הביצוע הנפרדת. */
  const next = {
    ...session,
    payments: {
      plan: fingerprint,
      paid,
      received: { ...received, [index]: isReceived },
      ...(potPaid ? { potPaid: true } : {}),
      confirmations: rememberConfirmation(confirmations, index, "received", by, isReceived),
    },
  };
  return withFrozenPot(session, next);
}

/**
 * סימון ההפקדה לקופת החיסכון (מנהל בלבד). ההעברה לקופה אינה חלק מרשימת
 * ההעברות הקנונית, ולכן הסימון חי בשדה נפרד (payments.potPaid) עם אירוע
 * אישור משלו (pot: true) — לא תלוי באינדקסים של העברות השחקנים.
 */
export function markPotPaid(session, isPaid, by = null) {
  const plan = paymentPlan(session);
  if (!plan.potTransfer) return session;
  const name = actorName(by);
  const confirmations =
    isPaid && name
      ? [
          ...plan.confirmations,
          { index: -1, pot: true, action: "paid", by: name, at: new Date().toISOString() },
        ]
      : plan.confirmations;
  const next = {
    ...session,
    payments: {
      plan: plan.fingerprint,
      paid: plan.paid,
      received: plan.received,
      ...(isPaid ? { potPaid: true } : {}),
      confirmations,
    },
  };
  return withFrozenPot(session, next);
}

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
    .map((t) => `${t.from} אל ${t.to} · ${t.amount}₪`)
    .join(", ");
  return (
    `אי אפשר לשמור את החלוקה: ההעברות הבאות כבר סומנו כהועברו והן נעולות לעריכה — ${list}. ` +
    "כדי לערוך אותן, בטלו קודם את הסימון שלהן מכרטיס הערב או מכרטיס החלוקה, ואז ערכו שוב."
  );
}

/**
 * הקרנת payments לתצוגת צופה (R4): העברת הקופה וסכומיה הם נתוני מנהל —
 * הם לא יוצאים לצופים, גם לא בתוך מחרוזת התוכנית השמורה. מחזיר payments
 * עם plan מוקרן להעברות־שחקנים בלבד, סימונים ממופים מחדש לפי זהות העברה,
 * וללא potPaid ואירועי הקופה. payments בלי תוכנית שמורה / בלי קופה בתוכה
 * חוזר כמו שהוא (אותה הפניה).
 */
export function projectPaymentsForViewer(payments) {
  if (!payments || typeof payments !== "object") return payments;
  const stored = storedPlanTransfers(payments.plan);
  /* גל 7 (7.3) — כלל potPaid האחיד והמוצהר (lib/viewerProjection.js):
     potPaid נשמר באחסון תמיד, ומוסר מכל הקרנת צופה. עד הגל, payments
     בלי העברת pot/residual ב־plan חזר כאן כמו שהוא — ו־potPaid דלף
     דרכו לצופה (בצד ה־SQL ההסרה תמיד חלה). מעכשיו: גם בנתיב החזרה־
     כמו־שהוא, אם קיים potPaid הוא יוצא — בדיוק כמו ב־SQL. ההקרנה
     המלאה למטה (plan + סימונים) לא משתנה. */
  if (!stored || !stored.some((t) => t.pot || t.residual)) {
    /* אותו כלל גם לאירועי האישור: אירוע הקופה (pot / אינדקס ‎-1) הוא
       נתון קופה — ה־SQL מסנן אותו תמיד (project_payments_for_viewer),
       וגם כאן הוא לא יוצא לצופה. בלעדיו הדליפה הייתה: עצם הסימון,
       מי סימן ומתי. */
    const hasPotEvents = (payments.confirmations || []).some(
      (event) => event && (event.pot || Number(event.index) === -1)
    );
    /* potUnderfunded (הכרעות 6.12.2026): אינדיקציית מימון־החסר של הקופה
       היא נתון מנהל כמו potPaid — אם היא שמורה ב־payments היא יוצאת
       מההקרנה באותו כלל בדיוק, גם בנתיב החזרה־כמו־שהוא. בהקרנה המלאה
       למטה היא לא נכללת מלכתחילה (האובייקט נבנה משדות מפורשים). */
    if (!("potPaid" in payments) && !("potUnderfunded" in payments) && !hasPotEvents) return payments;
    const { potPaid, potUnderfunded, ...withoutPotPaid } = payments;
    if (hasPotEvents) {
      withoutPotPaid.confirmations = (payments.confirmations || []).filter(
        (event) => event && !event.pot && Number(event.index) !== -1
      );
    }
    return withoutPotPaid;
  }
  const projected = stored.filter((t) => !t.pot && !t.residual);
  const indexMap = matchTransferIndexes(stored, projected);
  const remap = (map) => {
    const out = {};
    for (const [oldIndex, newIndex] of indexMap) {
      if (map?.[oldIndex]) out[newIndex] = true;
    }
    return out;
  };
  return {
    plan: JSON.stringify(projected),
    paid: remap(payments.paid),
    received: remap(payments.received),
    confirmations: (payments.confirmations || [])
      .filter((event) => event && !event.pot && Number(event.index) !== -1)
      .map((event) => ({ ...event, index: indexMap.get(Number(event.index)) }))
      .filter((event) => event.index !== undefined),
  };
}

/**
 * יעד הסימון ל־RPC של הלינק הציבורי. אם התוכנית השמורה שונה מהמחושבת,
 * מתרגמים את ההעברה שנלחצה לאינדקס שלה בתוכנית השמורה (לפי זהות
 * from/to/amount) ושולחים לשרת את מחרוזת התוכנית שהלקוח מחזיק; התצוגה
 * ממפה את הסימון חזרה לתוכנית הנוכחית דרך carryStoredPayments.
 * אצל צופה, המחרוזת שבידו היא ההקרנה של התוכנית השמורה (בלי שורת
 * הקופה — פרטיות מנהל): פונקציית השרת מזהה את ההקרנה מול התוכנית
 * הגולמית שבמסד, מתרגמת את האינדקס לקואורדינטות הגולמיות ושומרת את
 * המחרוזת הגולמית (ראה mark_group_payment ב־schema.sql) — כך סימון
 * ציבורי עובד גם בלי אימוץ מנהל קודם, והתוכנית הגולמית (עם סכום
 * הקופה) לעולם לא יוצאת לצופים.
 * מחזיר null כשההעברה לא קיימת בתוכנית השמורה — אין דרך לסמן אותה מהלינק
 * עד שהתוכנית החדשה תאומץ בשמירה של המנהל.
 */
export function rpcMarkTarget(session, index) {
  const { transfers, fingerprint } = paymentPlan(session);
  if (!transfers[index]) return null;
  const storedPlan = session.payments?.plan;
  if (!storedPlan || storedPlan === fingerprint) return { fingerprint, index };
  const storedTransfers = storedPlanTransfers(storedPlan);
  if (!storedTransfers) return null;
  /* מיפוי מיקומי עם תור־צריכה (ממצא ביקורת 20): שתי העברות זהות
     (from/to/amount — למשל שני תשלומי ביט של אותו סכום) הן שתי העברות
     נפרדות. ההופעה ה־n של הזהות בתוכנית הנוכחית ממופה להופעה ה־n
     שלה בתוכנית השמורה, בדיוק כמו matchTransferIndexes המקומי;
     findIndex לפי זהות שלח כל סימון על ההופעה השנייה לראשונה, והשנייה
     לא סומנה דרך הצופה לעולם. (בשרת עצמו התרגום כבר מיקומי —
     mark_group_payment סופר עמדות בהקרנה, לא מחפש לפי זהות.) */
  const key = transferMarkKey(transfers[index]);
  let rank = 0;
  for (let i = 0; i <= index; i++) {
    if (transferMarkKey(transfers[i]) === key) rank++;
  }
  let seen = 0;
  let storedIndex = -1;
  for (let i = 0; i < storedTransfers.length; i++) {
    if (transferMarkKey(storedTransfers[i]) === key) {
      seen++;
      if (seen === rank) {
        storedIndex = i;
        break;
      }
    }
  }
  return storedIndex === -1 ? null : { fingerprint: storedPlan, index: storedIndex };
}

/**
 * סימון «שולם» מצופה — דרך RPC (אין כתיבה ישירה ל־groups).
 * מחזיר את ה־data המעודכן או null אם נכשל.
 */
export async function markPaymentViaRpc(supabase, { slug, sessionId, fingerprint, index, paid, field = "paid", by = null }) {
  const { data, error } = await supabase.rpc("mark_group_payment", {
    p_slug: slug,
    p_session_id: sessionId,
    p_fingerprint: fingerprint,
    p_index: index,
    p_paid: paid,
    p_field: field === "received" ? "received" : "paid",
    p_by: actorName(by),
  });
  if (error) {
    console.error("mark_group_payment failed:", error.message);
    return null;
  }
  return data;
}

/**
 * נתוני דשבורד קופת החיסכון (אדמין בלבד) — מודל 25.10:
 * לכל ערב שני מספרי קופה נפרדים — "רשום" (ה־5% הרשמי, session.savingsPot)
 * ו"בפועל" (session.savingsPotActual, ברירת מחדל = הרשום) — ופער הערב
 * (סכום הנטו, כלל 6.12 — ראו nightGap) כשורה נפרדת בשמו, שלעולם
 * לא מתקזז מול הקופה.
 * היתרה הראשית (balance) עוקבת אחרי ה"בפועל"; balanceRecorded משנית.
 * edenPaid/edenWon נגזרים מתוכנית ההעברות בפועל (אחרי חלוקת החוסר).
 * @returns {{ evenings, totalRecorded, totalActual, withdrawn, balance, balanceRecorded }}
 */
export function potOverview(db) {
  const sessions = [...(db?.sessions || [])].sort((a, b) =>
    String(b.iso || "").localeCompare(String(a.iso || ""))
  );
  const withdrawals = Array.isArray(db?.savingsWithdrawals) ? db.savingsWithdrawals : [];
  const withdrawn = withdrawals.reduce((s, w) => s + (Number(w.amount) || 0), 0);
  const evenings = sessions.map((s) => {
    const cps = sessionHasBuyinChips(s) ? s.cps || CPS : 1;
    const recorded = potRecordedFor(s);
    const actual = potActualFor(s);
    const gap = nightGap(s);
    const raw = playersFromSession(s);
    const rawEden = raw.find((p) => canon(p.name, DEFAULT_ALIASES) === "עדן גיל");
    const edenGross = rawEden ? Math.round(netOf(rawEden, cps)) : 0;
    let edenPaid = Math.max(0, -edenGross);
    let edenWon = Math.max(0, edenGross);
    try {
      const resolved = resolveSettlement(s);
      const edenExp = (resolved.expected || []).find(
        (p) => canon(p.name, DEFAULT_ALIASES) === "עדן גיל"
      );
      if (edenExp) {
        edenPaid = Math.max(0, Math.round(-edenExp.net));
        edenWon = Math.max(0, Math.round(edenExp.net));
      }
    } catch {
      /* ערב ישן/חריג — נשארים עם הגולמי */
    }
    return {
      id: s.id,
      iso: s.iso || "",
      date: `${s.d}.${s.mo}.${s.y}`,
      recorded,
      actual,
      gap,
      edenGross,
      edenPaid,
      edenWon,
    };
  });
  const totalRecorded = evenings.reduce((s, e) => s + e.recorded, 0);
  const totalActual = evenings.reduce((s, e) => s + e.actual, 0);
  return {
    evenings,
    totalRecorded: r2(totalRecorded),
    totalActual: r2(totalActual),
    withdrawn: r2(withdrawn),
    balance: r2(totalActual - withdrawn),
    balanceRecorded: r2(totalRecorded - withdrawn),
  };
}

/**
 * סטטיסטיקת הכסף של עדן (אדמין בלבד) — שני מספרים מופרדים לחלוטין,
 * שלעולם לא מתערבבים זה בזה:
 * (א) profit — רווח מהג'יטונים בלבד (הכרעת עדן 6.12.2026, 14:14, גוברת
 *     על הגדרת PR #34 שספרה גם שאריות): הנטו הגולמי של עדן מה־entries
 *     של כל ערב — סכום amount של כל הרשומות ששמן מתקנן ל«עדן גיל»,
 *     באותה סמנטיקה בדיוק של דוח התקופה (reportTotalsAndNights), כך
 *     שהפירוט החודשי כאן והדוח החודשי חייבים להתאים. שאריות, שברי
 *     עיגול ושבר־קופה שהוא מקבל בחלוקה אינם נספרים כאן: זה כסף שהוא
 *     מקבל, לא רווח מהמשחק. תוצאת לוואי מכוונת של ההגדרה: עריכת שדות
 *     קופה (savingsPot / savingsPotActual / frozenPot /
 *     manualSettlement) לעולם לא מזיזה את המספר — הוא נגזר מה־entries
 *     בלבד. שורת־הערב בדשבורד (edenWon/edenPaid/edenGross של
 *     potOverview) נשארת מבוססת־חלוקה במכוון — היא צפוי החלוקה, לא
 *     הסטטיסטיקה.
 * (ב) pot — כספי הקופה שהוא מחזיק בנאמנות בצד: היתרה מההפקדות בפועל
 *     בלבד (potOverview.balance), עם סך הרשום מול סך המופקד.
 * months — פירוט הרווח לפי חודש (מהחדש לישן), לפי תאריך הערב.
 * @returns {{ profit, months: Array<{month, profit, nights}>, pot: { balance, totalRecorded, totalActual, withdrawn } }}
 */
export function edenMoneyOverview(db) {
  const o = potOverview(db);
  const byMonth = new Map();
  let profit = 0;
  /* איטרציה ישירה על הערבים (לא דרך potOverview ולא לפי מזהה): הנטו
     הגולמי מחושב מכל ערב עצמו, כך שערבים בלי id או עם id כפול לא
     יכולים להתנגש זה בזה (ממצא QA, 6.12.2026). מבנה החודשים זהה
     לזה של potOverview — כל ערב עם iso נספר בלילה בחודשו. */
  for (const s of db?.sessions || []) {
    /* הנטו הגולמי של עדן מה־entries של הערב: בלי Math.round ובלי
       find — כל רשומה מתקננת נסכמת (גם שתיים באותו ערב), והעיגול
       היחיד הוא r2 על סכום הערב. */
    let sum = 0;
    for (const e of s?.entries || []) {
      if (canon(String(e?.name ?? "").trim(), DEFAULT_ALIASES) === "עדן גיל") {
        const amt = Number(e?.amount);
        if (Number.isFinite(amt)) sum += amt;
      }
    }
    const net = r2(sum);
    profit += net;
    const key = String(s?.iso || "").slice(0, 7);
    if (key) {
      const m = byMonth.get(key) || { month: key, profit: 0, nights: 0 };
      m.profit += net;
      m.nights += 1;
      byMonth.set(key, m);
    }
  }
  const months = [...byMonth.values()]
    .sort((a, b) => b.month.localeCompare(a.month))
    .map((m) => ({ month: m.month, profit: r2(m.profit), nights: m.nights }));
  return {
    profit: r2(profit),
    months,
    pot: {
      balance: o.balance,
      totalRecorded: o.totalRecorded,
      totalActual: o.totalActual,
      withdrawn: o.withdrawn,
    },
  };
}
