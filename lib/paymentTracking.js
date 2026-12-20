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
export { validateTransfers } from "./paymentValidation";
import { validateTransfers } from "./paymentValidation";
import { transferMarkKey, storedPlanTransfers, matchTransferIndexes, carryStoredPayments } from "./paymentTransferIdentity";
export { mergePotRows } from "./paymentPotRows";
import { mergePotRows, potUnderfundedFor } from "./paymentPotRows";
export { paymentPlan, withFrozenPot } from "./paymentPlanCore";
import { paymentPlan, withFrozenPot } from "./paymentPlanCore";
export { markTransfer, markReceipt, markPotPaid, markPaymentViaRpc } from "./paymentMarks";
export { saveManualPayments, markedTransfersBlockingSave, markedSaveBlockMessage } from "./paymentManualSave";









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
