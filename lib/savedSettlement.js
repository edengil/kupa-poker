import { openingBalances, openingBalancesWithPot, applyManualPayment, settleFromBalances, routePotThroughEden, applyManualShortfall, editorBalancesWithPot, liveShortfallMap, shortfallCapForFrame, RESIDUAL_SINK_NAME } from "./manualSettlement";
import { normalizeBonuses, roundBonusesUp5, bonusStatus, applyBonuses } from "./bonusAssign";
import { ceil5 } from "./settlement";
import { r2 } from "./poker/helpers.js";
import { settleWithPot } from "./nightShare";

/**
 * עיגול ערכים ידניים למעלה לכפולת־5 (הכרעת עדן 25.11.2026, §8 — במקום
 * החסימה של §2.2/C5): סכום תשלום ידני וערך במפת חוסר ידנית שאינם כפולת־5
 * מתעגלים אוטומטית למעלה (13←15), וההפרש מזוכה לעדן כעודף שיורי נסתר
 * (ברמת הצפוי של המנהל בלבד — לא נראה לשחקנים ולא יוצר העברה לא־עגולה).
 * @returns {{ payments: object[], diff: number }}
 */
/* רק ערכים שלמים וסופיים מתעגלים — ערך שברי/לא־סופי עובר כמו שהוא,
   כדי שוולידציית applyManualPayment תמשיך לדחות אותו כמקודם. */
const roundableInt = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && Number.isInteger(n) ? n : null;
};

export function roundManualPaymentsUp5(manualPayments) {
  let diff = 0;
  const payments = (manualPayments || []).map((p) => {
    /* תשלום זוגי (joint/fromSplit) הוא רישום של חלוקה פנימית שבוצעה
       בפועל בין בני הזוג (למשל 6/4 על 10₪ בערב 10.10 האמיתי) — לא
       מעגלים אותו ולא את חלקיו; עיגול §8 חל על סכום תשלום יחיד. */
    if (p.fromSplit && typeof p.fromSplit === "object") return p;
    const n = roundableInt(p.amount);
    if (n == null) return p;
    const rounded = ceil5(n);
    diff += rounded - n;
    return { ...p, amount: rounded };
  });
  return { payments, diff };
}

/** מפת חוסר ידנית עם כל ערך מעוגל למעלה לכפולת־5 (§8). */
export function roundShortfallMapUp5(shortfallMap) {
  let diff = 0;
  const map = {};
  for (const [name, amt] of Object.entries(shortfallMap || {})) {
    const n = roundableInt(amt);
    if (n == null) {
      map[name] = amt;
      continue;
    }
    const rounded = ceil5(n);
    if (rounded > 0) map[name] = rounded;
    diff += rounded - n;
  }
  return { map, diff };
}

/**
 * מחיל תשלומים ידניים בזה אחר זה על יתרות ההתחלה. בכשל — לא זורק ולא
 * בולע בשקט: מחזיר דגל מפורש עם התשלום הכושל והשגיאה, והקורא מציג אותו
 * למנהל (ממצא ביקורת 3 — פעם catch ריק היה מחזיר חלוקה "נקייה" בלי
 * התשלומים הידניים ובלי מפת החוסר, ומי שסודר ידנית התבקש לשלם שוב).
 * בהצלחה מחזיר את היתרות שאחרי כל התשלומים.
 */
function applyManualsOrFlag(startBalances, manualPayments) {
  let balances = { ...startBalances };
  for (const payment of manualPayments || []) {
    try {
      balances = applyManualPayment(balances, payment);
    } catch (e) {
      return {
        balances: null,
        error: { message: e?.message || "תשלום ידני לא תקין", payment },
      };
    }
  }
  return { balances, error: null };
}

/**
 * יישום תשלומים ידניים במסלול הקופה, עם נגזרת «הפרשה לעדן» (הכרעת עדן
 * 1.1.2027): עדן מוריד לפעמים את קופת החיסכון (רשום ובפועל יחד) אחרי
 * שהחלוקה נשמרה והתשלום לקופה כבר בוצע בסכום המלא. התשלום השמור P אז
 * גדול מזכאות הכיור הנוכחית E — ופעם זה שבר את טעינת כל החלוקה
 * הידנית (manualError). מעכשיו הפער P−E הוא הפרשה מכוונת של עדן:
 * E הולך לקופה, וההפרש נרשם כהפרשה שלו (potAllocation בתוצאה) — בלי
 * לשנות שום נתון שמור, הנגזרת מחושבת בקריאה בלבד.
 *
 * התנאים לפיצול (אחרת — המסלול הרגיל, ושגיאה נשארת manualError):
 * • התשלום הוא לכיור הקופה, בלי fromSplit (תשלום זוגי לא מתפצל).
 * • עדן שחקן בערב (יש למי לזקוף את ההפרשה).
 * • חובו הנוכחי של המשלם מכסה את P במלואו — התשלום היה ניתן לביצוע
 *   כמות שהוא כשנשמר; תשלום שגם המשלם לא יכול היה לשלם הוא שגיאה
 *   אמיתית, לא הורדת קופה (כך תשלום־הדמה 500 על קופה של 70 משחקן
 *   שאינו חייב כלל ממשיך להידחות, כמו בטסטי שער ההתראות).
 *
 * חשבון היתרות בפיצול — לפי מסגרת הערב:
 * • עם מפת חוסר שמורה (המסגרת קפואה מול הקופה המקורית): המשלם מזוכה
 *   ב־P המלא (הוא שילם אותו בפועל — אחרת היה נשאר חייב את ההפרש
 *   בחלוקה), הכיור מזוכה ב־E, ויתרתו של עדן לא נגעת — ההפרש כבר
 *   זוכה לו דרך הזנת ההפקדה (potDepositFor: ההפרש נוחת על עדן דרך
 *   חשבון היתרות); חיוב נוסף כאן היה סופר אותו פעמיים. הפיצול גלוי
 *   ברשימת התשלומים: רגל קופה (E) + רגל הפרשה (P−E, מסומנת
 *   potAllocation) — וכשהמשלם הוא עדן עצמו אין רגל הפרשה (העברה
 *   עצמית), רק רגל הקופה והרישום.
 * • בלי מפה (המסגרת מחושבת מחדש מהערכים הנוכחיים): רק רגל הקופה
 *   מוחלת על היתרות — במסגרת הנוכחית חובו של המשלם מעולם לא כלל את
 *   ההפרש, וזיכוי מלא היה מחייב אותו פעמיים (ערב 17.11.2026:
 *   תשלומי עדן 292 מול חוב־מסגרת 290 מעידן טרום־החמישיות). ההפרשה
 *   שם היא עובדת פנקס היסטורית — נרשמת ב־potAllocation ומוצגת
 *   בדשבורד הקופה, בלי רגל בתוכנית החיה.
 * בכשל של כל תשלום אחר — אותה מדיניות כול־או־כלום כמו applyManualsOrFlag.
 */
function applyManualsWithPotAllocation(startBalances, manualPayments, { potSinkName, edenName, frozenFrame }) {
  let balances = { ...startBalances };
  const payments = [];
  let allocationAmount = 0;
  let allocationFrom = null;
  let allocationMixed = false;
  for (const payment of manualPayments || []) {
    const isPotPayment =
      payment &&
      payment.to === potSinkName &&
      !(payment.fromSplit && typeof payment.fromSplit === "object");
    if (isPotPayment && edenName && payment.from !== potSinkName) {
      const due = Math.max(0, Math.round(+balances[potSinkName] || 0));
      const P = Math.round(+payment.amount || 0);
      const owe = Math.max(0, -Math.round(+balances[payment.from] || 0));
      if (P > due && owe >= P) {
        const diff = P - due;
        try {
          if (due > 0) {
            balances = applyManualPayment(balances, { ...payment, amount: due });
            payments.push({ ...payment, amount: due });
          }
          if (frozenFrame) {
            /* זיכוי המשלם על ההפרש: הוא שילם את P בפועל — היתרה מתקדמת
               במלוא הסכום, כשהכיור קיבל רק E. ההפרש הוא ההפרשה. */
            balances = { ...balances, [payment.from]: Math.round(+balances[payment.from] || 0) + diff };
            if (payment.from !== edenName) {
              payments.push({ from: payment.from, to: edenName, amount: diff, potAllocation: true });
            }
          }
          allocationAmount += diff;
          if (allocationFrom === null) allocationFrom = payment.from;
          else if (allocationFrom !== payment.from) allocationMixed = true;
          continue;
        } catch (e) {
          return {
            balances: null,
            payments: null,
            allocation: allocationAmount > 0 ? { amount: allocationAmount, from: allocationMixed ? null : allocationFrom } : null,
            error: { message: e?.message || "תשלום ידני לא תקין", payment },
          };
        }
      }
    }
    try {
      balances = applyManualPayment(balances, payment);
      payments.push(payment);
    } catch (e) {
      /* גם בכשל כול־או־כלום: הפרשה שכבר נגזרה מתשלום קופה קודם נשארת
         עובדת פנקס מדווחת (ערב 26.12.2026 — ההפרשה אמיתית, והערב שבור
         בגלל תשלום אחר) — רק התשלומים עצמם נזרקים, לא הרישום. */
      return {
        balances: null,
        payments: null,
        allocation:
          allocationAmount > 0
            ? { amount: allocationAmount, from: allocationMixed ? null : allocationFrom }
            : null,
        error: { message: e?.message || "תשלום ידני לא תקין", payment },
      };
    }
  }
  return {
    balances,
    payments,
    allocation:
      allocationAmount > 0
        ? { amount: allocationAmount, from: allocationMixed ? null : allocationFrom }
        : null,
    error: null,
  };
}

/**
 * עודף מזומן מעבר לכל התביעות (זוכים + קופה): החייבים שנותרו עם חוב אחרי
 * החלוקה האוטומטית "משלמים" אותו הלאה — כך כל חייב משלם את מלוא חובו
 * הגולמי והוולידטור רואה את התמונה המלאה.
 * היעד (הכרעת עדן 19.11.2026, מחליפה את כיור 25.10): כש־edenName ניתן
 * ועדן בין שחקני הערב — העודף מזוכה לו על שמו: שאריות של אחרים הן
 * העברות residual אליו, ושאריתו שלו נספגת (אין שורת העברה; היא נספרת
 * ב־total ומתווספת לשורת הצפוי שלו אצל הקורא). בלי עדן בערב — כיור
 * "עדן" כמקודם (נקרא "עודף ערב" עד הכרעת עדן 20.12.2026).
 * balancesAfter = יתרות אחרי תשלומים ידניים וקיצוץ חוסר, לפני החלוקה.
 * הפונקציה נוגעת רק בשורות המצורפות וב־total — לא ביתרות עצמן, לא
 * בתשלומים הידניים ולא בהעברות השחקנים, ולכן סימוני שולם/התקבל (שנקשרים
 * רק לרשימת השחקנים הקנונית) לא זזים ממנה בשום ערב, גם סגור ושולם.
 */
function residualFor(balancesAfter, autoTransfers, edenName) {
  const paidOut = Object.create(null);
  for (const t of autoTransfers || []) {
    if (t.fromSplit) {
      for (const [n, a] of Object.entries(t.fromSplit)) paidOut[n] = (paidOut[n] || 0) + a;
    } else if (t.from) {
      paidOut[t.from] = (paidOut[t.from] || 0) + t.amount;
    }
  }
  const creditEden =
    edenName && Object.prototype.hasOwnProperty.call(balancesAfter || {}, edenName)
      ? edenName
      : null;
  const transfers = [];
  let total = 0;
  for (const [name, bal] of Object.entries(balancesAfter || {})) {
    if (bal >= 0) continue;
    const leftover = -bal - (paidOut[name] || 0);
    if (leftover > 0) {
      total += leftover;
      if (creditEden && name === creditEden) continue; // שארית של עדן — נספגת
      transfers.push({
        from: name,
        to: creditEden || RESIDUAL_SINK_NAME,
        amount: leftover,
        residual: true,
      });
    }
  }
  return { transfers, total, creditedTo: creditEden };
}

/**
 * שורת הצפוי של יעד העודף ברשימת הפתיחה: בזיכוי לעדן — שורתו הקיימת
 * גדלה במלוא העודף (קיבל מאחרים + נספג מחובו), בלי שורת כיור; אחרת —
 * שורת הכיור הניטרלית כמקודם.
 */
function openingWithResidual(openingList, residual) {
  if (residual.total <= 0) return openingList;
  if (residual.creditedTo) {
    return openingList.map((row) =>
      row.name === residual.creditedTo ? { ...row, net: row.net + residual.total } : row
    );
  }
  return [...openingList, { name: RESIDUAL_SINK_NAME, net: residual.total }];
}

export const settlementBasis = (players, cps) => JSON.stringify([cps, players.map(({ name, buyin, cashout }) => ({ name, buyin, cashout }))]);

const normalizePreferCreditors = (names) => [
  ...new Set((Array.isArray(names) ? names : []).map((name) => String(name || "").trim()).filter(Boolean)),
];

/**
 * כיווני עיגול אישיים (הכרעת עדן 6.12.2026): מפה שם → "up"|"down" על
 * סכום ההעברה בפועל. רק ערכים תקינים נשמרים; "auto" (או כל ערך אחר)
 * לא נרשם — היעדר שם במפה הוא האוטומטי. מפה ריקה = התנהגות זהה לקודם.
 */
export const normalizeRoundingDirs = (dirs) => {
  const out = {};
  if (dirs && typeof dirs === "object") {
    for (const [name, dir] of Object.entries(dirs)) {
      const n = String(name || "").trim();
      if (n && (dir === "up" || dir === "down")) out[n] = dir;
    }
  }
  return out;
};

/** חוסר ידני: מפת שם → סכום מחיקה. זוכה מקבל פחות / חייב משלם פחות. */
const normalizeShortfall = (s) => {
  const out = {};
  if (s && typeof s === "object") {
    for (const [k, v] of Object.entries(s)) {
      const amt = Math.round(+v || 0);
      const name = String(k || "").trim();
      if (name && amt > 0) out[name] = amt;
    }
  }
  return out;
};

/**
 * מסלול קופה (ערבי קופת חיסכון, מודל 25.10): יתרות הפתיחה הן הנטו הגולמי
 * של השחקנים + כיור הקופה כזוכה מוגן. מפת החוסר הידנית חלה על זוכים בלבד
 * (הקופה לעולם לא נחתכת) וסכומה הוא החוסר עצמו — בלי החילוק ב־2 של המסלול
 * הישן, שם המפה הייתה דו־צדדית (זוכה מקבל פחות + חייב משלם פחות).
 */
function savedSettlementWithPot(players, cps, saved, { potAmount, potLegAmount, potDepositAmount, potSinkName, edenName, allowResidual }) {
  const basis = settlementBasis(players, cps);
  const preferCreditors = normalizePreferCreditors(saved?.preferCreditors);
  const roundingDirs = normalizeRoundingDirs(saved?.roundingDirs);
  const basisOk = saved?.basis === basis;
  const storedManual = basisOk ? (saved.manualPayments || []) : [];
  /* עיגול §8.5 במפת החוסר חל גם בקריאה (סבב תיקון, ממצא בודק 1): ערך
     ידני לא־עגול במפה שמורה מתעגל למעלה לכפולת־5 כשה־resolver צורך
     אותה (13←15), וההפרש מזוכה לעדן כ־hiddenResidualCredit. ערב שכבר
     סומן מוגן בכל מקרה — paymentPlan מגיש לו את התוכנית השמורה כמות
     שהיא ואינו מחשב מחדש, כך שאין שינוי בדיעבד לערבים סגורים. גם
     נתיב הכתיבה מנרמל (recordManualPayments/saveManualPayments),
     כך שמפות חדשות נשמרות נקיות מלכתחילה. */
  const rawShortfall = basisOk ? normalizeShortfall(saved?.shortfall) : {};
  const { map: roundedShortfall } = roundShortfallMapUp5(rawShortfall);
  /* סינון ערכים מתים (תיקון QA): ערך מפה על מי שאינו זוכה בפועל (חייב,
     כיור הקופה, שם לא קיים) אינרטי לחלוטין — הוא מסונן כאן בצריכה, כך
     שמפה שכולה ערכים מתים שקולה למפה ריקה ואינה מפעילה את מסלול־המפה
     כלל (hasStoredMap למטה נגזר מהמפה האפקטיבית בלבד). הזוכים נקבעים
     מיתרות הברוטו של השחקנים (בלי תלות בהזנת הקופה, שמשפיעה רק על
     הכיור). הפרש העיגול (§8.5) נספר רק על ערכים חיים. */
  const mapFrame = openingBalancesWithPot(players, cps, potAmount, potSinkName);
  const shortfall = liveShortfallMap(mapFrame.balances, roundedShortfall, potSinkName);
  /* תקרת החיתוך של המפה (תיקון QA, חוסם 1): ceil5 של החוסר במסגרת
     הרשום — המסגרת שהמפה נכתבה מולה — ולא של יתרות ההפקדה שמוזנות
     למטה, כדי שמפות הקפאה לגיטימיות (שסכומן כולל את הפרש הרשום↔בפועל
     ואת עיגול §8.5) לא ייחתכו, ושיוך עודף מעבר לחוסר לא ימחק כסף.
     ערכי־חייבים במפה לא מנפחים את התקרה בערב עם חוסר (חוסם QA 3 —
     ערך־חייב מת לחלוטין שם); ההיסט ההיסטורי נשמר רק לערב־עודף עם
     מפה דו־צדדית ישנה, חסום בעודף עצמו — ראו shortfallCapForFrame. */
  const shortfallCapAmount = shortfallCapForFrame(mapFrame, roundedShortfall, potSinkName);
  const shortfallRoundDiff = Object.keys(shortfall).reduce(
    (s, n) => s + (shortfall[n] - (rawShortfall[n] || 0)),
    0
  );
  const hasStoredMap = basisOk && Object.keys(shortfall).length > 0;

  // נקודת התחלה אחת עם העורך (ממצא ביקורת 2): editorBalancesWithPot מחיל
  // את מפת החוסר השמורה אם ניתנה, אחרת את חיתוך החוסר האוטומטי של
  // settle — תמיד לפני התשלומים הידניים, והקופה חסינה מהחיתוך.
  // unit5: היתרות מעוגלות לחמישיות במנוע האחד, כמו במסלול האוטומטי.
  /* הזנת הקופה ליתרות (הכרעת עדן 6.12.2026, איחוד §8): בלי מפה — הרשום
     המלא (potAmount מהקוראים), והמנוע למטה יוצר את השבר פעם אחת כעודף
     שיורי. עם מפה שמורה — המפה הקפיאה את צד השחקנים מול הרשום, ויתרת
     הכיור היא ההפקדה בפועל (potDepositAmount): ההפרש רשום↔בפועל נוחת
     על עדן דרך חשבון היתרות, וערב שמור לא מחושב מחדש (potModel it3). */
  const balancesFeed = hasStoredMap && potDepositAmount != null ? potDepositAmount : potAmount;
  const { balances: startBalances } = editorBalancesWithPot(players, cps, balancesFeed, potSinkName, {
    preferCreditors,
    shortfallMap: shortfall,
    shortfallCapAmount,
    unit5: true,
    roundingDirs,
  });
  /* תוספות־עדן ידניות (בקשת עדן): מפת bonuses שמורה מוחלת על יתרות
     הפתיחה — אחרי חלוקת החוסר והעיגול, לפני התשלומים הידניים והמנוע.
     עדן קטן בדיוק בסך התוספות וכל יעד גדל בסכומו, כך שסכום היתרות
     לא משתנה והחלוקה נשארת מאוזנת. כל ערך מתעגל למעלה לכפולת־5
     (§8.5, כמו מפת החוסר) ועדן מממן את הערך המעוגל בדיוק. מפה שלא
     ניתנת למימון (עדן לא בערב / הסך מעבר לזכאותו) לא מוחלת כלל —
     לא חיתוך חלקי ולא יתרה שלילית — ומסומנת בדגל bonusError מפורש
     למנהל, באותו דפוס של manualError. ערכים מתים (לא־שחקן/כיור/עדן
     עצמו) מסוננים בצריכה ומפה מתה שקולה לריקה. */
  const rawBonuses = basisOk ? normalizeBonuses(saved?.bonuses) : {};
  const { map: roundedBonuses } = roundBonusesUp5(rawBonuses);
  const bonusCheck = bonusStatus(startBalances, roundedBonuses, edenName, potSinkName);
  /* בסיס שהשתנה אחרי השמירה (תיקון קנייה/מזומן של שחקן) זורק את כל
     התוכן הידני השמור — תשלומים, מפת חוסר ותוספות. פעם זה קרה בשקט
     והמשטחים הגישו חלוקה אוטומטית כ"נקייה"; עכשיו דגל basisError
     מפורש למנהל, באותו דפוס של manualError/bonusError (ממצא
     ציד־באגים 4). בלי תוכן ידני שמור אין מה לזרוק — אין דגל והפלט
     זהה לקודם. */
  const basisError =
    !basisOk &&
    ((saved?.manualPayments || []).length > 0 ||
      Object.keys(normalizeShortfall(saved?.shortfall)).length > 0 ||
      Object.keys(normalizeBonuses(saved?.bonuses)).length > 0)
      ? { message: "בסיס הערב השתנה מאז שהחלוקה הידנית נשמרה" }
      : null;
  const bonusError = bonusCheck.ok ? null : { message: bonusCheck.error };
  const bonuses = bonusCheck.map;
  const bonusesTotal = bonusError ? 0 : bonusCheck.total;
  const balancesWithBonuses = bonusError
    ? startBalances
    : applyBonuses(startBalances, bonuses, edenName, potSinkName);
  // תשלום ידני שלא עובר ולידציה לא נזרק בשקט: החלוקה מחושבת בלעדיו
  // ובלי שאר הידניים (הכול־או־כלום), עם דגל מפורש למנהל (ממצא 3).
  // מפת החוסר נשארת מוחלת גם במקרה הזה. חריג אחד מכוון: תשלום קופה
  // שמור שגדול מזכאות הכיור הנוכחית כי עדן הוריד את הקופה אחרי
  // הביצוע — ההפרש נגזר כהפרשה שלו והתשלום נטען מפוצל, לא נזרק
  // (הכרעת עדן 1.1.2027; ראו applyManualsWithPotAllocation).
  const applied = applyManualsWithPotAllocation(balancesWithBonuses, storedManual, {
    potSinkName,
    edenName,
    frozenFrame: hasStoredMap,
  });
  const manualError = applied.error;
  const manualPayments = manualError ? [] : applied.payments;
  /* ההפרשה מדווחת גם כשהערב שבור בגלל תשלום אחר (26.12.2026): היא
     עובדת פנקס על תשלום הקופה, לא חלק מהחלוקה שנזרקה. */
  const potAllocation = applied.allocation;
  /* נפילת־הכשל של תשלום ידני חוזרת ליתרות שאחרי התוספות (נקודת ההתחלה
     של applyManualsOrFlag) — כמו מפת החוסר, שגם היא נשארת מוחלת בכשל
     ידני; אחרת bonusesTotal היה מדווח תוספת שלא הוחלה בתוכנית. */
  let balances = applied.balances || { ...balancesWithBonuses };
  /* היתרה שנשארה אחרי הידניים נפתרת במנוע החמישיות האחד (settleWithPot
     על שחקנים סינתטיים מהיתרות, cps=1): עיגול נטו, קיצוץ חוסר ביחידות־5,
     רגל קופה floor5, ניתוב קופה דרך עדן עם splitUnit5, ועודף לעדן —
     בדיוק כמו במסלול האוטומטי. זה התיקון לשורש 22.11: פעם המסלול הזה
     רץ על settle בלי שום עיגול וייצר 249/41 ופיצולי 23.
     חריגה אחת: כשיש מפת חוסר שמורה, היתרות כבר מקובעות על ידה (היא
     נגזרה בדיוק כדי לקבע את החלוקה מול שינויי קופה, R1+R3+R4) — אז
     המנוע נקרא עם potAmount=0 והכיור כשחקן סינתטי רגיל ביתרתו, כדי
     שלא יחתוך שוב לפי סכום הקופה הנוכחי (מנהל רואה בפועל, צופה בלי
     שדות קופה — ושניהם חייבים לקבל אותן העברות שחקנים). */
  const synthPlayers = Object.entries(balances)
    .filter(([name]) => !hasStoredMap || name !== potSinkName || (+balances[name] || 0) !== 0)
    .map(([name, net]) => {
      const n = Math.round(+net || 0);
      return n >= 0
        ? { name, buyin: 0, cashout: String(n) }
        : { name, buyin: -n, cashout: "0" };
    });
  const engine = hasStoredMap
    ? settleWithPot(synthPlayers, 1, 0, { preferCreditors, roundingDirs })
    : settleWithPot(
        synthPlayers.filter((p) => p.name !== potSinkName),
        1,
        potAmount,
        /* הפרדת הרגל מהבסיס (הכרעת עדן 6.12.2026, 13:07): בלי מפה, רגל
           הקופה במנוע היא ה«בפועל» הערוך (opts.potLegAmount מה־resolver)
           וההפרש נוצר פעם אחת כעודף שיורי במנוע — בדיוק כמו במסלול
           האוטומטי. בענף המפה ההפרש כבר נוחת על עדן דרך יתרת ההפקדה,
           ולכן שם ההפרדה לא מוחלת (זיכוי נוסף היה כפול). */
        { preferCreditors, roundingDirs, potLegAmount }
      );
  /* במסלול המפה: ניתוב הקופה דרך עדן כשהוא חייב (הכרעת 25.10, R3) —
     הקופה היא חובת ההפקדה שלו; הניתוב מחליף מקורות בלי לשנות סכומים. */
  const routedTransfers = hasStoredMap && edenName && (startBalances[edenName] ?? 0) < 0
    ? routePotThroughEden(engine.transfers, edenName, potSinkName, { splitUnit5: true }).transfers
    : engine.transfers;
  const flaggedTransfers = hasStoredMap
    ? routedTransfers.map((t) =>
        t.to === potSinkName && !t.manual && !t.pot ? { ...t, pot: true } : t
      )
    : routedTransfers;
  const engineTransfers = allowResidual === false
    ? flaggedTransfers.filter((t) => !t.residual)
    : flaggedTransfers;
  const remaining = {
    transfers: engineTransfers,
    shortfall: engine.shortfall,
    nets: engine.nets,
  };
  const shortfallTotal = Object.values(shortfall).reduce((s, v) => s + v, 0);
  /* ה־opening (expected) נבנה מזרימת־הנטו בפועל: זרימה ידנית + הצפוי של
     המנוע על היתרות — כך הוולידציה משווה מול ההתחייבות המעוגלת בדיוק,
     ושימור הנטו מחזיק לכל שחקן. */
  const manualFlow = Object.create(null);
  for (const p of manualPayments) {
    if (p.fromSplit) {
      for (const [n, a] of Object.entries(p.fromSplit)) manualFlow[n] = (manualFlow[n] || 0) - (+a || 0);
    } else if (p.from) {
      manualFlow[p.from] = (manualFlow[p.from] || 0) - (+p.amount || 0);
    }
    if (p.to) manualFlow[p.to] = (manualFlow[p.to] || 0) + (+p.amount || 0);
  }
  const engineExpected = Object.create(null);
  for (const row of engine.expected || []) engineExpected[row.name] = row.net;
  const openingList = Object.keys(startBalances).map((name) => {
    const net = (manualFlow[name] || 0) + (engineExpected[name] || 0);
    return { name, net };
  });
  const residual = {
    transfers: engineTransfers.filter((t) => t.residual),
    total: engineTransfers.filter((t) => t.residual).reduce((s, t) => s + t.amount, 0),
    creditedTo: edenName || null,
  };
  /* מימון הקופה בפועל מול המתוכנן (הכרעת עדן 6.12.2026, 14:14 — סימון
     מימון־חסר למנהל בלבד, נצרך דרך paymentPlan.potUnderfunded):
     funded = סכום כל ההעברות לכיור בתוכנית הסופית (ידניות + מנוע);
     planned = בלי מפה — רגל המנוע (floor5 של הרגל, כולל הפרדת «בפועל»);
     עם מפה שמורה — יתרת הכיור שהוזנה ליתרות (ההפקדה), שהמפה קיבעה את
     החלוקה מולה. */
  const potFundedTotal = r2(
    [...manualPayments, ...engineTransfers]
      .filter((t) => t.to === potSinkName)
      .reduce((s, t) => s + (+t.amount || 0), 0)
  );
  const potPlannedTotal = hasStoredMap
    ? r2(+startBalances[potSinkName] || 0)
    : engine.potPlanned ?? null;
  return {
    ...remaining,
    basis,
    manualPayments,
    ...(manualError ? { manualError, droppedManualPayments: storedManual } : {}),
    preferCreditors,
    roundingDirs,
    shortfall,
    shortfallTotal,
    /* תוספות־עדן כפי שנצרכו (חיות, מעוגלות §8.5); ב־bonusError המפה
       מדווחת כמות שהיא אך לא הוחלה — bonusesTotal הוא הסכום שמומן
       בפועל (0 כשלא הוחלה). מפה ריקה לא מוסיפה שדות כלל — פלט
       ה־resolver בלי תוספות זהה בייט־לבית לקודם (נעילת eraOpsMatrix). */
    ...(Object.keys(bonuses).length ? { bonuses, bonusesTotal } : {}),
    ...(bonusError ? { bonusError } : {}),
    ...(basisError ? { basisError } : {}),
    /* הפרשת הורדת־הקופה של עדן (הכרעת 1.1.2027): סך ההפרש בין תשלומי
       הקופה השמורים לזכאות הכיור הנוכחית, כפי שנגזר ביישום הידניים
       למעלה, ומי שילם (from יחיד; null כשמעורב). רק כשיש הפרשה בפועל —
       בלי הפרשה הפלט זהה לקודם (אותה נעילת־בייטים של eraOpsMatrix). */
    ...(potAllocation ? { potAllocation } : {}),
    balances,
    remaining,
    opening: openingList,
    potFunded: potFundedTotal,
    potPlanned: potPlannedTotal,
    potFraction: engine.potFraction || 0,
    /* ההפרש מעיגול־למעלה של מפת החוסר (§8.5): החיתוך הגדול ב־diff
       מקטין את זכאות הזוכים באותו סכום, והמנוע מחזיר אותו לעדן דרך
       שורות ה־residual/הצפוי — כאן הוא נחשף למנהל כזיכוי השיורי. */
    hiddenResidualCredit: shortfallRoundDiff,
    transfers: [
      ...manualPayments.map((p) => ({
        from: p.from,
        to: p.to,
        amount: p.amount,
        manual: true,
        /* תשלום ידני לכיור הוא העברת קופה לכל דבר — מסומן pot כמו שורת
           מנוע (באג 1.1.2027, ערב 30.12.2026): בלי הדגל הוא נכנס לתוכנית
           כשורת שחקן, שורת הקופה האמיתית לא זוהתה, והענף המוקפא שיחזר
           שורת קופה שנייה עם נושא מחישוב־רפאים. */
        ...(p.to === potSinkName ? { pot: true } : {}),
        /* רגל ההפרשה של הורדת־קופה (הכרעת עדן 1.1.2027): נתון מנהל
           פנימי כמו שורת הקופה — צרכני התוכנית מסננים אותה משורות
           השחקנים ומהטקסט לקבוצה. */
        ...(p.potAllocation ? { potAllocation: true } : {}),
        ...(p.joint ? { joint: true } : {}),
        ...(p.fromSplit ? { fromSplit: p.fromSplit } : {}),
      })),
      ...engineTransfers,
    ],
  };
}

export function savedSettlement(players, cps, saved, opts = {}) {
  /* גל Pot Boost: גם ערב־קופה עם קופה 0 עובר במנוע החמישיות — כלל 1
     ("כל העברה כפולת־5, תמיד") חל על כל ערב מעידן הקופה, לא רק כשיש
     קופה בפועל. הנתיב הישן נשאר לערבי טרום־קופה/לגאסי בלבד
     (allowResidual:false מפורש, או בלי potSinkName). */
  if (opts.potSinkName && (opts.potAmount > 0 || opts.allowResidual !== false)) {
    return savedSettlementWithPot(players, cps, saved, opts);
  }
  const basis = settlementBasis(players, cps);
  const preferCreditors = normalizePreferCreditors(saved?.preferCreditors);
  /* במסלול הלגאסי אין עיגול ×5 כלל — הכיוונים רק עוברים הלאה (round-trip)
     כדי ששמירה לא תמחק אותם מהרשומה. */
  const roundingDirs = normalizeRoundingDirs(saved?.roundingDirs);
  const storedManual = saved?.basis === basis ? (saved.manualPayments || []) : [];
  /* המסלול בלי־קופה (לגאסי, דו־צדדי) אינו חלק מממצא §8.5 — מפתו נצרכת
     כמות שהיא כמו תמיד; עיגול־הלמעלה חל במסלול הקופה בלבד (למעלה). */
  const shortfall = saved?.basis === basis ? normalizeShortfall(saved?.shortfall) : {};
  /* כמו במסלול הקופה: בסיס שהשתנה זורק תוכן ידני שמור — דגל, לא שקט
     (ממצא ציד־באגים 4). */
  const basisError =
    saved?.basis !== basis &&
    ((saved?.manualPayments || []).length > 0 ||
      Object.keys(normalizeShortfall(saved?.shortfall)).length > 0)
      ? { message: "בסיס הערב השתנה מאז שהחלוקה הידנית נשמרה" }
      : null;
  const opening = openingBalances(players, cps, { preferCreditors });
  // יתרות פתיחה אחרי חוסר ידני — זו ההתחייבות בפועל לוולידציה וליתרה.
  // אותה פונקציה (applyManualShortfall) משמשת גם את עורך החלוקה, כדי
  // שתקרות העורך יחושבו מול אותן יתרות בדיוק (ממצא ביקורת 3).
  const adjustedOpening = applyManualShortfall(opening.balances, shortfall);
  // כשל בתשלום ידני אחד לא מוחק בשקט את כולם: דגל מפורש למנהל, והמפה
  // נשארת מוחלת גם בחלוקה המחושבת בלעדיהם (ממצא ביקורת 3).
  const applied = applyManualsOrFlag(adjustedOpening, storedManual);
  const manualError = applied.error;
  const manualPayments = manualError ? [] : storedManual;
  let balances = applied.balances || { ...adjustedOpening };
  const remaining = settleFromBalances(balances, cps);
  // סך החוסר נטו (המפה כוללת שני צדדים, לכן חצי)
  const shortfallTotal = Math.round(
    Object.values(shortfall).reduce((s, v) => s + v, 0) / 2
  );
  const residual = opts.allowResidual === false ? { transfers: [], total: 0, creditedTo: null } : residualFor(balances, remaining.transfers, opts.edenName);
  // יתרות צפויות אחרי חוסר ידני (לפני תשלומים ידניים) — לוולידציה
  const openingList = openingWithResidual(
    Object.entries(adjustedOpening).map(([name, net]) => ({ name, net })),
    residual
  );
  return {
    ...remaining,
    basis,
    manualPayments,
    ...(manualError ? { manualError, droppedManualPayments: storedManual } : {}),
    ...(basisError ? { basisError } : {}),
    preferCreditors,
    roundingDirs,
    shortfall,
    shortfallTotal,
    balances,
    remaining,
    opening: openingList,
    transfers: [
      // תשלום ידני זוגי שומר joint/fromSplit כדי שהוולידטור והתצוגה יבינו אותו
      ...manualPayments.map((p) => ({
        from: p.from,
        to: p.to,
        amount: p.amount,
        manual: true,
        ...(p.joint ? { joint: true } : {}),
        ...(p.fromSplit ? { fromSplit: p.fromSplit } : {}),
      })),
      ...remaining.transfers,
      ...residual.transfers,
    ],
  };
}

export function recordManualPayments(players, cps, manualPaymentsIn, opts = {}) {
  /* §8: גם בנתיב הרישום של העורך — סכומים ידניים מתעגלים למעלה לכפולת־5
     לפני הוולידציה, כדי שהערך השמור, המוצג והמחושב יהיו אותו ערך. */
  const potEra = Boolean(opts.potSinkName) && (opts.potAmount > 0 || opts.allowResidual !== false);
  const manualPayments = potEra
    ? roundManualPaymentsUp5(manualPaymentsIn).payments
    : manualPaymentsIn;
  let balances;
  if (potEra) {
    // ערבי קופה: הוולידציה חייבת לרוץ מול אותן יתרות התחלה שה־resolver
    // והעורך משתמשים בהן — editorBalancesWithPot: כיור הקופה כזוכה +
    // מפת החוסר השמורה אם יש (הכיור מוגן), אחרת חיתוך החוסר האוטומטי.
    // בלי הכיור כל תשלום ידני לקופה נדחה ("לא אמור לקבל יותר"); בלי
    // החיתוך האוטומטי הוולידציה אישרה תשלומים מעבר לזכאות הנטו —
    // שה־resolver היה זורק אחר כך (ממצאי ביקורת 2+3).
    /* אותה הזנה כמו ב־resolver (הכרעת עדן 6.12.2026): עם מפת חוסר —
       ההפקדה בפועל; בלעדיה — הרשום המלא. יתרות הוולידציה חייבות להיות
       אותן יתרות שה־resolver מחיל, אחרת הוולידציה מאשרת תשלום שהחלוקה
       תזרוק (או להפך). */
    /* גם בנתיב הכתיבה: ערכים מתים (לא־זוכה/כיור/לא־קיים) מסוננים, כך
       שמפה שכולה מתה לא מפעילה את הזנת ההפקדה ולא את מסלול־המפה. */
    const validationFrame = openingBalancesWithPot(players, cps, opts.potAmount, opts.potSinkName);
    const roundedValidationMap = roundShortfallMapUp5(normalizeShortfall(opts.shortfall)).map;
    const validationMap = liveShortfallMap(
      validationFrame.balances,
      roundedValidationMap,
      opts.potSinkName
    );
    const balancesFeed =
      Object.keys(validationMap).length > 0 && opts.potDepositAmount != null
        ? opts.potDepositAmount
        : opts.potAmount;
    balances = editorBalancesWithPot(players, cps, balancesFeed, opts.potSinkName, {
      preferCreditors: opts.preferCreditors,
      /* נתיב כתיבה (§8.5): מפת החוסר מנורמלת מעוגלת־למעלה כבר כאן,
         כדי שהוולידציה תרוץ מול אותה מפה שה־resolver יצרוך. */
      shortfallMap: validationMap,
      /* אותה תקרת חיתוך כמו ב־resolver (shortfallCapForFrame על אותה
         מסגרת): בערב עם חוסר — ceil5 של החוסר בלבד, וערך־חייב במפה מת
         לחלוטין (חוסם QA 3). */
      shortfallCapAmount: shortfallCapForFrame(validationFrame, roundedValidationMap, opts.potSinkName),
      unit5: true,
      /* כיווני עיגול אישיים (6.12.2026): הוולידציה רצה מול אותן יתרות
         מעוגלות־בכיוון שה־resolver יחיל. */
      roundingDirs: normalizeRoundingDirs(opts.roundingDirs),
    }).balances;
    /* תוספות־עדן (נתיב כתיבה): הוולידציה רצה מול אותן יתרות פתיחה
       שה־resolver מחיל עליהן את התוספות (אחרי מפת החוסר והעיגול).
       מפה חיה שלא ניתנת למימון חוסמת את השמירה בשגיאה מפורשת — לא
       נשמרת "כדי שה־resolver יתעלם"; ערכים מתים אינרטיים ולא חוסמים
       (ה־resolver מסנן אותם בצריכה, והשמירה כותבת רק את החיים).
       חריג אחד (ממצא QA): opts.validateBonuses=false — כשהמפה לא
       השתנתה בשמירה הזו (נישאת מהאחסון כמות שהיא), שמירה לא־קשורה
       לא נחסמת עליה; ה־resolver ימשיך לסמן אותה ב־bonusError עד
       שתתוקן. מפה תקינה מוחלת על יתרות הוולידציה עצמן, כדי שתשלומים
       ידניים ייבדקו מול אותן יתרות שה־resolver מחיל בפועל. */
    const bonusesCheck = bonusStatus(
      balances,
      roundBonusesUp5(normalizeBonuses(opts.bonuses)).map,
      opts.edenName,
      opts.potSinkName
    );
    if (!bonusesCheck.ok && opts.validateBonuses !== false) {
      throw new Error(bonusesCheck.error);
    }
    if (bonusesCheck.ok && bonusesCheck.total > 0) {
      balances = applyBonuses(balances, bonusesCheck.map, opts.edenName, opts.potSinkName);
    }
    /* התאמת־השבר הידנית שהייתה כאן (כיור→floor5, שבר→עדן) הוסרה באיחוד
       6.12.2026: במסלול unit5 בלי מפה יתרת הכיור כבר נגזרת מ־floor5 של
       ההזנה בתוך editorBalancesWithPot, והשבר עצמו נוצר פעם אחת בלבד
       כעודף שיורי במנוע — זיכוי נוסף כאן היה מזכה אותו פעמיים ובסכום
       מעוגל־לשקלים (3 במקום 2.5). */
  } else {
    balances = openingBalances(players, cps, { preferCreditors: opts.preferCreditors }).balances;
  }
  for (const payment of manualPayments) balances = applyManualPayment(balances, payment);
  return {
    basis: settlementBasis(players, cps),
    manualPayments,
    preferCreditors: normalizePreferCreditors(opts.preferCreditors),
    roundingDirs: normalizeRoundingDirs(opts.roundingDirs),
    /* מפת שיוך החוסר הידני (בקשת עדן): עוברת ברשומה כמו preferCreditors/
       roundingDirs — מנורמלת כאן, ונצרכת על ידי ה־resolver כמות שהיא
       (עם עיגול־הלמעלה §8.5 בקריאה). בלי opts.shortfall — מפה ריקה,
       כלומר ההתנהגות האוטומטית, בדיוק כמקודם. */
    shortfall: normalizeShortfall(opts.shortfall),
    /* מפת תוספות־עדן (בקשת עדן): אותו דפוס בדיוק — מנורמלת כאן,
       נצרכת על ידי ה־resolver (עם עיגול־הלמעלה §8.5 בקריאה, בעידן־
       הקופה). בלי opts.bonuses — מפה ריקה, התנהגות זהה לקודם. */
    bonuses: normalizeBonuses(opts.bonuses),
  };
}

/** תווית גרסת החלוקה לכרטיס הצופה — רק אחרי עריכה אחת לפחות. */
export function settlementVersionLabel(session) {
  const saved = session?.manualSettlement;
  const version = Number(saved?.settlementVersion);
  if (!Number.isInteger(version) || version <= 1) return "";
  const updatedAt = saved?.settlementUpdatedAt ? new Date(saved.settlementUpdatedAt) : null;
  const time =
    updatedAt && !Number.isNaN(updatedAt.getTime())
      ? updatedAt.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })
      : "";
  return time ? `עודכן ${time} · גרסה ${version}` : `גרסה ${version}`;
}
