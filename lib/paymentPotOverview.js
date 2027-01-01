/* דשבורד קופת החיסכון וסטטיסטיקת הכסף של עדן — חולץ
   מ־lib/paymentTracking.js (פריט C2, מנה 8 — מיצוי־בלבד, אפס שינוי
   התנהגות). מיוצא הלאה מ־paymentTracking.js, כך שאף יבואן לא השתנה. */
import {
  playersFromSession,
  sessionHasBuyinChips,
  potRecordedFor,
  potActualFor,
  nightGap,
  resolveSettlement,
} from "./nightShare";
import { CPS, netOf } from "./report";
import { canon, DEFAULT_ALIASES, r2 } from "./poker/helpers";

/**
 * נתוני דשבורד קופת החיסכון (אדמין בלבד) — מודל 25.10:
 * לכל ערב שני מספרי קופה נפרדים — "רשום" (ה־5% הרשמי, session.savingsPot)
 * ו"בפועל" (session.savingsPotActual, ברירת מחדל = הרשום) — ופער הערב
 * (סכום הנטו, כלל 6.12 — ראו nightGap) כשורה נפרדת בשמו, שלעולם
 * לא מתקזז מול הקופה.
 * היתרה הראשית (balance) עוקבת אחרי ה"בפועל"; balanceRecorded משנית.
 * edenPaid/edenWon נגזרים מתוכנית ההעברות בפועל (אחרי חלוקת החוסר).
 * potAllocation פר־ערב + totalPotAllocations: הפרשות הורדת־הקופה של
 * עדן (הכרעת 1.1.2027) — נגזרות מה־resolver, שורת פנקס נפרדת.
 * @returns {{ evenings, totalRecorded, totalActual, totalPotAllocations, withdrawn, balance, balanceRecorded }}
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
    /* הפרשת הורדת־הקופה של הערב (הכרעת עדן 1.1.2027): ההפרש בין תשלום
       הקופה הידני השמור לזכאות הנוכחית, כפי שה־resolver נגזר — שורת
       פנקס נפרדת למנהל, לא חלק מהיתרה ולא מהרווח. */
    let potAllocation = 0;
    let potAllocationFrom = null;
    try {
      const resolved = resolveSettlement(s);
      const edenExp = (resolved.expected || []).find(
        (p) => canon(p.name, DEFAULT_ALIASES) === "עדן גיל"
      );
      if (edenExp) {
        edenPaid = Math.max(0, Math.round(-edenExp.net));
        edenWon = Math.max(0, Math.round(edenExp.net));
      }
      if (resolved.potAllocation) {
        potAllocation = r2(resolved.potAllocation.amount || 0);
        potAllocationFrom = resolved.potAllocation.from || null;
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
      potAllocation,
      potAllocationFrom,
    };
  });
  const totalRecorded = evenings.reduce((s, e) => s + e.recorded, 0);
  const totalActual = evenings.reduce((s, e) => s + e.actual, 0);
  const totalPotAllocations = evenings.reduce((s, e) => s + e.potAllocation, 0);
  return {
    evenings,
    totalRecorded: r2(totalRecorded),
    totalActual: r2(totalActual),
    totalPotAllocations: r2(totalPotAllocations),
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
 * (ג) allocations — הפרשות הורדת־הקופה של עדן (הכרעת 1.1.2027): סך
 *     ההפרשים בין תשלומי קופה שמורים לזכאותם הנוכחית, כפי שנגזרו
 *     ב־resolver. שורת פנקס נפרדת — לא רווח (לא ב־profit) ולא כסף של
 *     הקופה (לא ביתרה); כסף שעדן הפריש לעצמו מהקופה בהורדה מכוונת.
 * months — פירוט הרווח לפי חודש (מהחדש לישן), לפי תאריך הערב.
 * @returns {{ profit, months: Array<{month, profit, nights}>, pot: { balance, totalRecorded, totalActual, withdrawn, allocations } }}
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
      allocations: o.totalPotAllocations,
    },
  };
}
