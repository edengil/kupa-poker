/* ============================================================================
   הצלבה: סטטיסטיקת עדן מול דוח התקופה — הכרעת עדן 6.12.2026.
   שני המשטחים חייבים לדבר באותה סמנטיקה (נטו גולמי מ־entries):
   הפירוט החודשי של edenMoneyOverview == שורת עדן ב־buildPeriodReport
   לאותו חודש.
   טסט (13) הוא המקבילה העצמאית להרחבת בדיקת D של moneyModelAudit
   לערבי קופה ממשיים: קבצי טסט קיימים לא נערכים בצוות הזה, ולכן הבדיקה
   חיה כאן כטסט שווה־ערך (אותה טענה בדיוק, על ערבי 5.12/20.11 האמיתיים־
   במבנה, כולל שדות קופה ו־manualSettlement).
   טסטי QA (צוות של שלושה) — נכתבו מול המפרט, בלי שינוי קוד מקור.
   ============================================================================ */
import { describe, it, expect } from "vitest";
import { edenMoneyOverview } from "../lib/paymentTracking.js";
import { buildPeriodReport } from "../lib/summary.js";

const NIGHT_512 = {
  id: "x-20261205",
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

const NIGHT_SURPLUS = {
  id: "x-surplus",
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

const NIGHT_LOSS = {
  id: "x-loss",
  iso: "2026-11-05",
  d: 5,
  mo: 11,
  y: 2026,
  entries: [
    { name: "עדן גיל", amount: -100 },
    { name: "קובי סעדה", amount: 100 },
  ],
};

/** שורת עדן בדוח התקופה → הסכום החתום שלה (₪). הדוח מדפיס מינוס
    כ־"−" (U+2212) ופלוס כ־"+". */
function edenAmountFromReport(text) {
  const line = String(text || "")
    .split("\n")
    .find((l) => l.includes("עדן גיל"));
  expect(line, "שורת עדן גיל בדוח התקופה").toBeTruthy();
  const m = line.match(/([+−-])(\d+(?:\.\d+)?)₪/);
  expect(m, `סכום בשורת עדן: ${line}`).toBeTruthy();
  const n = Number(m[2]);
  return m[1] === "+" ? n : -n;
}

const repDec = { kind: "m", y: 2026, mo: 12, key: "m:2026-12" };
const repNov = { kind: "m", y: 2026, mo: 11, key: "m:2026-11" };

describe("הצלבה: edenMoneyOverview חודשי == buildPeriodReport (6.12.2026)", () => {
  it("(12) דצמבר 50 ונובמבר −50 — בשני המשטחים, ובסה״כ המשותף", () => {
    const db = { sessions: [NIGHT_512, NIGHT_SURPLUS, NIGHT_LOSS] };
    const overview = edenMoneyOverview(db);
    const byMonth = Object.fromEntries(overview.months.map((m) => [m.month, m.profit]));

    const decReport = buildPeriodReport({ sessions: [NIGHT_512] }, repDec);
    const novReport = buildPeriodReport({ sessions: [NIGHT_SURPLUS, NIGHT_LOSS] }, repNov);

    expect(edenAmountFromReport(decReport)).toBe(50);
    expect(edenAmountFromReport(novReport)).toBe(-50);
    expect(byMonth["2026-12"]).toBe(edenAmountFromReport(decReport));
    expect(byMonth["2026-11"]).toBe(edenAmountFromReport(novReport));
    expect(byMonth["2026-12"]).toBe(50);
    expect(byMonth["2026-11"]).toBe(-50);
    /* וגם הדוח על כל שלושת הערבים יחד (רבעון/תקופה מעורבת לא נדרש כאן) —
       הסכום החודשי הוא היחידה המשותפת, והסה״כ הוא סכום החודשים */
    expect(overview.profit).toBe(byMonth["2026-12"] + byMonth["2026-11"]);
  });

  it("(13) D מורחב לערבי קופה ממשיים: הדוח לא סופר כספי קופה כרווח, וזהה עם/בלי שדות קופה והקפאה", () => {
    for (const [session, rep, rawEden] of [
      [NIGHT_512, repDec, 50],
      [NIGHT_SURPLUS, repNov, 50],
    ]) {
      const withPot = buildPeriodReport({ sessions: [session] }, rep);
      const stripped = {
        ...session,
        savingsPot: undefined,
        savingsPotActual: undefined,
      };
      const withoutPot = buildPeriodReport({ sessions: [stripped] }, rep);
      expect(withPot).toBe(withoutPot);
      expect(withPot).not.toContain("קופת חיסכון");
      /* שורת עדן בדוח = הגולמי מהרשומות, וזה גם מה שהסטטיסטיקה מדווחת */
      expect(edenAmountFromReport(withPot)).toBe(rawEden);
      expect(edenMoneyOverview({ sessions: [session] }).profit).toBe(
        edenAmountFromReport(withPot)
      );
      /* גם הקפאת קופה על הערב לא מזיזה את שני המשטחים */
      const frozen = { ...session, manualSettlement: { frozenPot: 9999 } };
      expect(buildPeriodReport({ sessions: [frozen] }, rep)).toBe(withPot);
      expect(edenMoneyOverview({ sessions: [frozen] }).profit).toBe(rawEden);
    }
  });
});
