/* ============================================================================
   שבר־הקופה וסטטיסטיקת «הרווחתי מול קופה» — הכרעות עדן 6.12.2026:
   1. (12:28, איחוד §8 — גובר על ניסוח 11:54) שבר העיגול של הקופה
      (מחושב מדויק − מופקד בפועל אחרי floor5; ב־5.12: ‏82.5 − 80 = 2.5)
      הוא שארית של עדן — גם בליל חוסר: החוסר מחושב מול הרשום המלא,
      החיתוך הכולל מקוונטט למעלה לחמישייה (47.5 ← 50), וכל השברים
      (שבר־הקופה 2.5 + שבר־הקוונטיזציה 2.5) מצטברים לשארית של עדן
      (צפוי 55 על מספרי 5.12). השבר לעולם לא נכנס ליתרת הקופה.
   2. יתרת הקופה מתאספת מההפקדות בפועל (savingsPotActual) בלבד.
   3. edenMoneyOverview מפריד: (א) רווח בפועל של עדן (נטו מערבים +
      שאריות שהתממשו, סה״כ ולפי חודשים) מול (ב) יתרת כספי הקופה שהוא
      מחזיק. כספי הקופה לעולם לא נספרים כרווח שלו.
   מקרה הבוחן: מספרי ערב 5.12.2026 האמיתיים (הפקדה 80; עדן בפועל
   יישב ידנית אחרת באותו לילה — שמר 50 — והערב סגור; הטסטים כאן הם
   על מודל האפליקציה מהערב הבא, לא על היישוב הידני).
   ============================================================================ */
import { describe, it, expect } from "vitest";
import { resolveSettlement, settleWithPot } from "../lib/nightShare.js";
import { potOverview, edenMoneyOverview } from "../lib/paymentTracking.js";

/* ערב 5.12.2026 — הנטו האמיתי של הערב (מהמקרה המתועד), עם שני מספרי
   הקופה כפי שהיו צריכים להישמר: רשום 82.5 מדויק, בפועל 80. */
const NIGHT_512 = {
  id: "case-20261205",
  iso: "2026-12-05",
  d: 5,
  mo: 12,
  y: 2026,
  entries: [
    { name: "עדן גיל", amount: 50 },
    { name: "אורן גיל", amount: -115 },
    { name: "דוד בני גיל", amount: -230 },
    { name: "איציק תפילין", amount: 200 },
    { name: "ירין מלאך", amount: 260 },
    { name: "קובי סעדה", amount: 300 },
    { name: "דן ינקלויץ", amount: -150 },
    { name: "דור לירז", amount: -200 },
    { name: "עדן לירז", amount: -150 },
  ],
  savingsPot: 82.5,
  savingsPotActual: 80,
};

/* ליל עודף סינתטי: החייב הפסיד 280, הזכיות 150, הקופה 82.5/80 —
   נשאר עודף מזומן שמזוכה לעדן כ־residual. */
const NIGHT_SURPLUS = {
  id: "case-surplus",
  iso: "2026-11-20",
  d: 20,
  mo: 11,
  y: 2026,
  entries: [
    { name: "עדן גיל", amount: 50 },
    { name: "קובי סעדה", amount: 100 },
    { name: "דוד בני גיל", amount: -280 },
  ],
  savingsPot: 82.5,
  savingsPotActual: 80,
};

/* ערב הפסד פשוט של עדן, בלי קופה — לבדיקת סכימת הרווח. */
const NIGHT_LOSS = {
  id: "case-loss",
  iso: "2026-11-05",
  d: 5,
  mo: 11,
  y: 2026,
  entries: [
    { name: "עדן גיל", amount: -100 },
    { name: "קובי סעדה", amount: 100 },
  ],
};

const edenExpected = (session) =>
  resolveSettlement(session).expected.find((e) => e.name === "עדן גיל")?.net;

describe("שבר הקופה בליל חוסר — מספרי 5.12 (החוסר מול הרשום, כל השברים לעדן)", () => {
  it("החוסר בתוכנית הוא 47.5 (מול הרשום 82.5), והרגל הממומנת היא 80", () => {
    const r = resolveSettlement(NIGHT_512);
    expect(r.shortfall).toBe(47.5);
    expect(r.result.potFunded).toBe(80);
    expect(r.result.potFraction).toBe(2.5);
    const potSum = r.transfers.filter((t) => t.pot).reduce((s, t) => s + t.amount, 0);
    expect(potSum).toBe(80);
  });

  it("החיתוך הכולל מהזוכים הוא 50 (ceil5 של 47.5), ועדן מקבל 55 — נטו 50 + שארית 5", () => {
    const r = resolveSettlement(NIGHT_512);
    expect(edenExpected(NIGHT_512)).toBe(55);
    const regularWinners = r.expected
      .filter((e) => ["איציק תפילין", "ירין מלאך", "קובי סעדה"].includes(e.name))
      .reduce((s, e) => s + e.net, 0);
    expect(regularWinners).toBe(710); // 760 זכאויות − 50 חיתוך כולל
    // סך הזוכים (כולל עדן): 765 = חובות 845 − רגל קופה 80
    expect(regularWinners + edenExpected(NIGHT_512)).toBe(765);
  });

  it("יתרת הקופה מהערב היא 80 (הבפועל) — השבר 2.5 לא נכנס אליה", () => {
    const o = potOverview({ sessions: [NIGHT_512] });
    expect(o.evenings[0].recorded).toBe(82.5);
    expect(o.evenings[0].actual).toBe(80);
    expect(o.totalRecorded).toBe(82.5);
    expect(o.totalActual).toBe(80);
    expect(o.balance).toBe(80);
  });

  it("משיכה נבדקת מול הבפועל: יתרה 80 − 30 = 50, לא 52.5 של הרשום", () => {
    const o = potOverview({
      sessions: [NIGHT_512],
      savingsWithdrawals: [{ amount: 30, reason: "x", at: "2026-12-06T00:00:00Z" }],
    });
    expect(o.balance).toBe(50);
  });
});

describe("שבר הקופה בליל עודף — השבר נשאר בצד של עדן, לא בקופה", () => {
  const W = (name, amount) => ({ name, buyin: 0, cashout: String(amount) });
  const D = (name, amount) => ({ name, buyin: amount, cashout: "0" });
  const players = [W("עדן גיל", 50), W("קובי סעדה", 100), D("דוד בני גיל", 280)];

  it("מנוע §8: מול קופה מלאה 82.5 — potFraction ‏2.5, הרגל המועברת 80, והעודף של עדן שלם", () => {
    const full = settleWithPot(players, 1, 82.5);
    expect(full.potFraction).toBe(2.5);
    expect(full.potFunded).toBe(80);
    expect(full.surplus).toBe(50);
    const edenRow = full.expected.find((e) => e.name === "עדן גיל");
    expect(edenRow.net).toBe(100); // 50 נטו + 50 residual — שום חלק ממנו לא נגרע לטובת שבר הקופה
  });

  it("מול הבפועל 80 — אותה תוצאה בדיוק: הרגל 80, העודף 50, בלי שבר", () => {
    const actual = settleWithPot(players, 1, 80);
    expect(actual.potFraction).toBe(0);
    expect(actual.potFunded).toBe(80);
    expect(actual.surplus).toBe(50);
  });

  it("ברמת הערב השמור: ה־residual זורם לעדן והקופה מקבלת 80 בלבד", () => {
    const r = resolveSettlement(NIGHT_SURPLUS);
    expect(r.result.potFunded).toBe(80);
    const residual = r.result.residualTransfers;
    expect(residual.length).toBeGreaterThan(0);
    expect(residual.every((t) => t.to === "עדן גיל")).toBe(true);
    expect(residual.reduce((s, t) => s + t.amount, 0)).toBe(50);
    expect(edenExpected(NIGHT_SURPLUS)).toBe(100); // 50 נטו + 50 שארית
  });
});

describe("edenMoneyOverview — הפרדה מלאה בין רווח בפועל לכספי קופה", () => {
  const db = { sessions: [NIGHT_512, NIGHT_SURPLUS, NIGHT_LOSS] };

  /* הכרעת עדן 6.12.2026, 14:14 (גוברת על הגדרת PR #34): הסטטיסטיקה היא
     רווח מהג'יטונים בלבד — הנטו הגולמי מה־entries, בלי שאריות. לכן
     המספרים כאן הם הגולמיים (50/50/−100), בעוד אסרטי החלוקה למעלה
     (צפוי 55/100, חיתוך 50) נשארים כמו שהם — המודל לא השתנה. */
  it("הרווח הכולל = הנטו הגולמי מהג'יטונים בלבד: ‎50 + 50 − 100 = 0, בלי שאריות ובלי שקל של קופה", () => {
    const m = edenMoneyOverview(db);
    expect(m.profit).toBe(0);
    // אילו כספי הקופה (160) דלפו לרווח, הסכום היה 160 — הוא לא
    expect(m.profit).not.toBe(160);
    // ואילו השאריות נספרו (כמו בהגדרת PR #34), הסכום היה 55 — הוא לא
    expect(m.profit).not.toBe(55);
  });

  it("פירוט לפי חודשים, מהחדש לישן, עם ספירת ערבים", () => {
    const m = edenMoneyOverview(db);
    expect(m.months).toEqual([
      { month: "2026-12", profit: 50, nights: 1 },
      { month: "2026-11", profit: -50, nights: 2 },
    ]);
  });

  it("צד הקופה: יתרה מההפקדות בפועל בלבד, עם הרשום מול המופקד", () => {
    const m = edenMoneyOverview(db);
    expect(m.pot.totalRecorded).toBe(165); // 82.5 + 82.5 + 0
    expect(m.pot.totalActual).toBe(160); // 80 + 80 + 0
    expect(m.pot.balance).toBe(160);
    expect(m.pot.withdrawn).toBe(0);
  });

  it("ערב 5.12 לבדו: רווח גולמי 50 (הנטו מהג'יטונים; שארית ה־5 מהשברים לא נספרת), קופה 80 (מה שהופקד) — שני מספרים נפרדים", () => {
    const m = edenMoneyOverview({ sessions: [NIGHT_512] });
    expect(m.profit).toBe(50);
    expect(m.pot.balance).toBe(80);
    expect(m.pot.totalRecorded).toBe(82.5);
  });
});
