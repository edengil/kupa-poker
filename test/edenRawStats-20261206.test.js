/* ============================================================================
   סטטיסטיקה גולמית של עדן — הכרעת עדן 6.12.2026:
   edenMoneyOverview מחשב profit ישירות מ־entries, בסמנטיקת דוח התקופה
   (נטו גולמי של הערב), ולא מהצפוי של החלוקה. לכן:
   • שארית (residual) שזוכתה לעדן בצפוי אינה רווח סטטיסטי;
   • שבר־הקופה אינו רווח סטטיסטי;
   • profit חסין לכל מוטציית קופה/הקפאה/חלוקה שמורה/סימון.
   צד הקופה (pot) נשאר נפרד ומבוסס־בפועל כמו קודם.
   טסטי QA (צוות של שלושה) — נכתבו מול המפרט, בלי שינוי קוד מקור.
   (מחליפים את ציפיות 55/0 הישנות של potFractionStats למספרי הגולמי:
   5.12 לבדו 50; שלוש הפיקסצ'רות יחד 0.)
   ============================================================================ */
import { describe, it, expect } from "vitest";
import { resolveSettlement } from "../lib/nightShare.js";
import {
  edenMoneyOverview,
  markTransfer,
  saveManualPayments,
} from "../lib/paymentTracking.js";

/* ערב 5.12.2026 האמיתי: עדן נטו גולמי +50 (הצפוי בחלוקה היה 55 —
   50 + שארית 5 מהשברים; הסטטיסטיקה הגולמית היא 50). */
const NIGHT_512 = {
  id: "raw-20261205",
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

/* ליל עודף 20.11: עדן גולמי +50, ובחלוקה עוד 50 שארית (צפוי 100). */
const NIGHT_SURPLUS = {
  id: "raw-surplus",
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

/* ערב הפסד 5.11, בלי קופה: עדן −100. */
const NIGHT_LOSS = {
  id: "raw-loss",
  iso: "2026-11-05",
  d: 5,
  mo: 11,
  y: 2026,
  entries: [
    { name: "עדן גיל", amount: -100 },
    { name: "קובי סעדה", amount: 100 },
  ],
};

describe("edenMoneyOverview — profit גולמי מ־entries (6.12.2026)", () => {
  it("(8) ערב 5.12 לבדו: profit ‏= 50 (לא 55 של הצפוי), ויתרת הקופה 80 בנפרד", () => {
    /* שפיות: הצפוי בחלוקה עדיין 55 — רק הסטטיסטיקה משתנה */
    expect(
      resolveSettlement(NIGHT_512).expected.find((e) => e.name === "עדן גיל")?.net
    ).toBe(55);
    const m = edenMoneyOverview({ sessions: [NIGHT_512] });
    expect(m.profit).toBe(50);
    expect(m.months).toEqual([{ month: "2026-12", profit: 50, nights: 1 }]);
    /* צד הקופה לא זז: בפועל בלבד, בנפרד מהרווח */
    expect(m.pot.balance).toBe(80);
    expect(m.pot.totalActual).toBe(80);
    expect(m.pot.totalRecorded).toBe(82.5);
  });

  it("(9) שלוש הפיקסצ'רות יחד: סה״כ 0; חודשים 2026-12 ‏= 50, ‏2026-11 ‏= −50", () => {
    const m = edenMoneyOverview({ sessions: [NIGHT_512, NIGHT_SURPLUS, NIGHT_LOSS] });
    expect(m.profit).toBe(0);
    expect(m.months).toEqual([
      { month: "2026-12", profit: 50, nights: 1 },
      { month: "2026-11", profit: -50, nights: 2 },
    ]);
  });

  it("(10) residual־בלבד ← profit ‏0; ובערב residualToEden הסטטיסטיקה −100 בעוד הצפוי נשאר −40", () => {
    /* ערב שבו עדן גולמי 0 וכל ה"רווח" שלו הוא שארית מחייב אחר */
    const residualOnly = {
      iso: "2026-10-10",
      entries: [
        { name: "עדן גיל", amount: 0 },
        { name: "אבי כהן", amount: -100 },
        { name: "דן ינקלויץ", amount: 70 },
      ],
    };
    const r = resolveSettlement(residualOnly);
    expect(r.transfers.filter((t) => t.residual)).toEqual([
      { from: "אבי כהן", to: "עדן גיל", amount: 30, residual: true },
    ]);
    expect(r.expected.find((e) => e.name === "עדן גיל")?.net).toBe(30);
    const m0 = edenMoneyOverview({ sessions: [residualOnly] });
    expect(m0.profit).toBe(0);
    expect(m0.months).toEqual([{ month: "2026-10", profit: 0, nights: 1 }]);

    /* הפיקסצ'רה של residualToEden.test.js: גולמי −100, צפוי −40
       (זיכוי עודף 57 + שבר־קופה 3) — הסטטיסטיקה היא הגולמי */
    const night = {
      iso: "2026-10-24",
      cps: 1,
      savings5: true,
      savingsPot: 93,
      entries: [
        { name: "עדן גיל", amount: -100 },
        { name: "אבי כהן", amount: -300 },
        { name: "דן ינקלויץ", amount: 250 },
      ],
    };
    expect(
      resolveSettlement(night).expected.find((e) => e.name === "עדן גיל")?.net
    ).toBe(-40);
    expect(edenMoneyOverview({ sessions: [night] }).profit).toBe(-100);
  });

  it("(11) profit לא זז תחת שום מוטציית קופה/הקפאה/חלוקה/סימון — מסומן ולא־מסומן", () => {
    const marked = markTransfer(NIGHT_512, 0, true, "עדן גיל");
    const manual = saveManualPayments(NIGHT_512, []);
    const manualMarked = markTransfer(manual, 0, true, "עדן גיל");
    const variants = [
      ["savingsPot מנופח", { ...NIGHT_512, savingsPot: 9999 }],
      ["savingsPotActual ‏0", { ...NIGHT_512, savingsPotActual: 0 }],
      ["savingsPotActual מנופח", { ...NIGHT_512, savingsPotActual: 9999 }],
      ["בלי שדות קופה כלל", { ...NIGHT_512, savingsPot: undefined, savingsPotActual: undefined }],
      ["frozenPot מנופח", { ...NIGHT_512, manualSettlement: { frozenPot: 9999 } }],
      [
        "כל מוטציות הקופה יחד",
        { ...NIGHT_512, savingsPot: 1, savingsPotActual: 1, manualSettlement: { frozenPot: 1 } },
      ],
      ["חלוקה ידנית שמורה (saveManualPayments)", manual],
      ["ערב מסומן (markTransfer)", marked],
      ["ידני + מסומן", manualMarked],
    ];
    for (const [label, session] of variants) {
      const m = edenMoneyOverview({ sessions: [session] });
      expect(m.profit, label).toBe(50);
      expect(m.months, label).toEqual([{ month: "2026-12", profit: 50, nights: 1 }]);
    }
  });
});

/* רגרסיית ממצא QA (6.12.2026): ערבים בלי id (או עם id כפול) לא מתנגשים —
   הגולמי מחושב מכל ערב עצמו, לא דרך מפה לפי מזהה. */
describe("edenMoneyOverview — ערבים בלי id לא מתנגשים (רגרסיית QA)", () => {
  it("שני ערבים בלי id: ‎+50 בדצמבר, ‎−100 בנובמבר ← profit ‎−50 וחודשים נכונים", () => {
    const db = {
      sessions: [
        { iso: "2026-12-05", d: 5, mo: 12, y: 2026, entries: [{ name: "עדן גיל", amount: 50 }] },
        { iso: "2026-11-05", d: 5, mo: 11, y: 2026, entries: [{ name: "עדן גיל", amount: -100 }] },
      ],
    };
    const m = edenMoneyOverview(db);
    expect(m.profit).toBe(-50);
    expect(m.months).toEqual([
      { month: "2026-12", profit: 50, nights: 1 },
      { month: "2026-11", profit: -100, nights: 1 },
    ]);
  });
});
