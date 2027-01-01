/* ============================================================================
   הפרשת הורדת־הקופה (הכרעת עדן 1.1.2027): «סדר את זה במערכת — שהורדה
   תירשם כהפרשה שלי», והוא מוריד את הרשום וה«בפועל» יחד.

   הרקע המוכח (חקירת עומק 1.1.2027): ב־6 ערבי ייצור עדן הוריד את קופת
   החיסכון אחרי שהחלוקה נשמרה והתשלום לקופה כבר בוצע בסכום המלא.
   התשלום השמור P נשאר גדול מזכאות הכיור הנוכחית E, וכל החלוקה
   הידנית הפסיקה להיטען (manualError, כול־או־כלום). ההפרש (95 ₪ סה"כ
   על פני השישה) נשאר אצלו בלי שום רישום.

   ההתנהגות החדשה — נגזרת בקריאה בלבד, בלי לשנות נתוני עבר:
   • החלוקה נטענת נקי: E לקופה, P−E נרשם כ־potAllocation של עדן.
   • ההפרשה גלויה בפנקס הקופה (potOverview/edenMoneyOverview) כשורת
     מנהל נפרדת — לא רווח, לא כסף של הקופה.
   • ביקורת־הערב לא מדגלת ערב שהפער בו מוסבר במלואו על ידי ההפרשה.
   • ערב שבור מסיבה אחרת נשאר שבור ומדוגל: 26.12 (תשלום לדוד בני גיל
     מעבר למגיע) ו־9.11 (אופיר→מייקי מעבר למגיע) — ההפרשה של 26.12
     עדיין מדווחת כעובדת פנקס, אבל החלוקה לא נטענת.
   • תשלום שמעולם לא היה ניתן לביצוע (המשלם לא חייב את P) אינו
     "הורדה" — נשאר manualError (נעילת שער ההתראות של ציד־הבאגים).
   ה־fixtures הם ערבי הייצור עצמם, כמות שהם במסד.
   ============================================================================ */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolveSettlement, settlementTextForSession, POT_SINK_NAME } from "../lib/nightShare.js";
import { paymentPlan } from "../lib/paymentTracking.js";
import { savedSettlement } from "../lib/savedSettlement.js";
import { potOverview, edenMoneyOverview } from "../lib/paymentPotOverview.js";
import { unpaidTransfers } from "../lib/paymentReminder.js";
import { auditSession } from "../scripts/audit-night.mjs";

const load = (iso) =>
  JSON.parse(readFileSync(new URL(`./fixtures/night-${iso}.json`, import.meta.url), "utf8"));

const NIGHTS = {
  "2026-11-09": load("2026-11-09"),
  "2026-11-17": load("2026-11-17"),
  "2026-11-24": load("2026-11-24"),
  "2026-12-15": load("2026-12-15"),
  "2026-12-19": load("2026-12-19"),
  "2026-12-26": load("2026-12-26"),
  "2026-12-30": load("2026-12-30"),
};
const EDEN = "עדן גיל";

describe("ערבי ההורדה האמיתיים — נטענים נקי עם הפרשה רשומה", () => {
  const cases = [
    // [iso, סכום ההפרשה, מי שילם את תשלום הקופה, רגל הקופה הידנית = הזכאות]
    ["2026-12-30", 5, "מייקי", 50],
    ["2026-12-15", 30, "עדן לירז", 60],
    ["2026-12-19", 10, "עדן גיל", 50],
    ["2026-11-17", 20, "עדן גיל", 60],
    ["2026-11-24", 20, "עדן גיל", 50],
  ];
  for (const [iso, amount, from, entitlement] of cases) {
    it(`${iso}: אין manualError, הפרשה ${amount} מ${from}, רגל הקופה הידנית ${entitlement}`, () => {
      const s = NIGHTS[iso];
      const r = resolveSettlement(s);
      expect(r.manualError).toBeNull();
      expect(r.potAllocation).toEqual({ amount, from });
      const manualPotLeg = (r.saved?.manualPayments || []).find((p) => p.to === POT_SINK_NAME);
      expect(manualPotLeg?.amount).toBe(entitlement);
      const plan = paymentPlan(s);
      expect(plan.problems).toEqual([]);
      expect(plan.manualError).toBeUndefined();
      expect(plan.potAllocation).toEqual({ amount, from });
    });
  }

  it("ערבי המפה (דצמבר): potFunded הוא בדיוק הזכאות — בלי מימון כפול", () => {
    /* בענף בלי־מפה (נובמבר) המנוע מוסיף רגל קופה משלו על רגל הידני —
       התנהגות ותיקה נעולה (potManualRecord: ידני + רגל מנוע), לא חלק
       מהמשימה הזו. בענף המפה הכיור הוא שחקן סינתטי והמימון מדויק. */
    for (const [iso, entitlement] of [["2026-12-30", 50], ["2026-12-15", 60], ["2026-12-19", 50]]) {
      expect(resolveSettlement(NIGHTS[iso]).potFunded, iso).toBe(entitlement);
    }
  });

  it("30.12: הפיצול גלוי בהעברות ה־resolver — רגל קופה 50 ורגל הפרשה 5 לעדן", () => {
    const r = resolveSettlement(NIGHTS["2026-12-30"]);
    const sink = r.transfers.filter((t) => t.to === POT_SINK_NAME);
    expect(sink).toEqual([
      expect.objectContaining({ from: "מייקי", amount: 50, pot: true }),
    ]);
    const alloc = r.transfers.filter((t) => t.potAllocation);
    expect(alloc).toEqual([
      expect.objectContaining({ from: "מייקי", to: EDEN, amount: 5, manual: true }),
    ]);
    /* שאר התשלומים הידניים של הערב חלים כמות שהם (דור 35 לאופיר). */
    expect(
      r.transfers.some((t) => t.from === "דור לירז" && t.to === "אופיר סנה" && t.amount === 35 && t.manual)
    ).toBe(true);
  });

  it("30.12: רגל ההפרשה לא בתוכנית השחקנים ולא בטקסט לקבוצה", () => {
    const s = NIGHTS["2026-12-30"];
    const { payments, ...noMarks } = s;
    const plan = paymentPlan(noMarks);
    expect(plan.transfers.some((t) => t.potAllocation)).toBe(false);
    expect(plan.transfers.some((t) => t.to === POT_SINK_NAME)).toBe(false);
    expect(plan.potTransfer).toEqual(
      expect.objectContaining({ from: "מייקי", amount: 50, pot: true })
    );
    const text = settlementTextForSession(s, { manager: true });
    expect(text).not.toContain("הפרשה");
  });

  it("19.12 (משלם = עדן עצמו): אין רגל הפרשה עצמית בהעברות, רק הרישום", () => {
    const r = resolveSettlement(NIGHTS["2026-12-19"]);
    expect(r.transfers.some((t) => t.potAllocation)).toBe(false);
    expect(r.potAllocation).toEqual({ amount: 10, from: EDEN });
  });

  it("15.12: הצפוי של עדן כולל את ההפרשה (395 = 365 של הבסיס + 30)", () => {
    const r = resolveSettlement(NIGHTS["2026-12-15"]);
    const edenRow = (r.expected || []).find((row) => row.name === EDEN);
    expect(edenRow.net).toBe(395);
  });
});

describe("ערבים שבורים מסיבה אחרת — נשארים שבורים ומדוגלים", () => {
  it("26.12: manualError על התשלום לדוד בני גיל נשאר; ההפרשה (10 מדן) מדווחת כעובדת פנקס", () => {
    const s = NIGHTS["2026-12-26"];
    const r = resolveSettlement(s);
    expect(r.manualError).not.toBeNull();
    expect(r.manualError.message).toContain("דוד בני גיל");
    expect(r.potAllocation).toEqual({ amount: 10, from: "דן ינקלויץ" });
    const plan = paymentPlan(s);
    expect(plan.manualError).toBe(true);
    /* שער ההתראות/תזכורות של ציד־הבאגים נשאר סגור על הערב הזה. */
    expect(unpaidTransfers(s)).toEqual([]);
  });

  it("9.11: manualError לא־קשור (אופיר→מייקי 36 מול 32) נשאר; אין הפרשה", () => {
    const r = resolveSettlement(NIGHTS["2026-11-09"]);
    expect(r.manualError).not.toBeNull();
    expect(r.manualError.message).toContain("מייקי");
    expect(r.potAllocation ?? null).toBeNull();
  });

  it("26.12 בלי שורת קופה שמורה: שחזור הנושא נופל לעדן (הגנת תוכנית־הרפאים)", () => {
    const s = NIGHTS["2026-12-26"];
    const stored = JSON.parse(s.payments.plan).filter((t) => t.to !== POT_SINK_NAME && !t.pot);
    const noPotRow = { ...s, payments: { ...s.payments, plan: JSON.stringify(stored) } };
    const plan = paymentPlan(noPotRow);
    expect(plan.potTransfer).toEqual(
      expect.objectContaining({ from: EDEN, to: POT_SINK_NAME, amount: 60, pot: true })
    );
  });
});

describe("פנקס הקופה — ההפרשה שורה נפרדת, לא רווח ולא יתרה", () => {
  const db = { sessions: Object.values(NIGHTS), savingsWithdrawals: [] };

  it("סך ההפרשות על שבעת הערבים: 95 ₪, פר־ערב כמו בחקירה", () => {
    const o = potOverview(db);
    expect(o.totalPotAllocations).toBe(95);
    const byIso = Object.fromEntries(o.evenings.map((e) => [e.iso, e.potAllocation]));
    expect(byIso).toEqual({
      "2026-11-09": 0,
      "2026-11-17": 20,
      "2026-11-24": 20,
      "2026-12-15": 30,
      "2026-12-19": 10,
      "2026-12-26": 10,
      "2026-12-30": 5,
    });
  });

  it("edenMoneyOverview: ההפרשות תחת pot.allocations; הרווח מהג'יטונים בלבד ולא זז", () => {
    const m = edenMoneyOverview(db);
    expect(m.pot.allocations).toBe(95);
    /* הרווח נגזר מה־entries בלבד (135 על שבעת הערבים האלה) — שדות
       הקופה וההפרשות לעולם לא מזיזים אותו. */
    expect(m.profit).toBe(135);
    expect(m.pot.balance).toBe(m.pot.totalActual - m.pot.withdrawn);
  });
});

describe("ביקורת־ערב — פער מוסבר אינו חריגה", () => {
  it("חמשת ערבי ההורדה הנקיים: אפס חריגות", () => {
    for (const iso of ["2026-11-17", "2026-11-24", "2026-12-15", "2026-12-19", "2026-12-30"]) {
      expect(auditSession(NIGHTS[iso]).anomalies, iso).toEqual([]);
    }
  });

  it("26.12: מדוגל רק על התשלום לדוד בני גיל — בלי חריגת פער קופה", () => {
    const { anomalies } = auditSession(NIGHTS["2026-12-26"]);
    expect(anomalies).toHaveLength(1);
    expect(anomalies[0]).toContain("דוד בני גיל");
  });

  it("9.11: מדוגל על השגיאה הלא־קשורה שלו", () => {
    const { anomalies } = auditSession(NIGHTS["2026-11-09"]);
    expect(anomalies.some((a) => a.includes("מייקי"))).toBe(true);
  });
});

/* ---------- מקרי קצה סינתטיים (savedSettlement ישירות) ---------- */

const PLAYERS = [
  { name: "אלון", buyin: 200, cashout: "0" },
  { name: "ברק", buyin: 100, cashout: "500" },
  { name: EDEN, buyin: 100, cashout: "300" },
];
const BASIS = JSON.stringify([1, PLAYERS.map(({ name, buyin, cashout }) => ({ name, buyin, cashout }))]);
const solve = (saved, opts = {}) =>
  savedSettlement(PLAYERS, 1, saved, {
    potSinkName: POT_SINK_NAME,
    edenName: EDEN,
    allowResidual: true,
    ...opts,
  });

describe("מקרי קצה", () => {
  it("P = E: תשלום קופה רגיל — אין שדה הפרשה, אין שינוי התנהגות", () => {
    const r = solve(
      { basis: BASIS, manualPayments: [{ from: "אלון", to: POT_SINK_NAME, amount: 40 }] },
      { potAmount: 40 }
    );
    expect(r.manualError).toBeUndefined();
    expect(r.potAllocation).toBeUndefined();
    /* רגל הקופה הידנית היא 40 כמות שהיא (סך ההעברות לכיור כולל גם את
       רגל המנוע של הענף בלי־מפה — התנהגות ותיקה, ראו potManualRecord). */
    expect(r.manualPayments.find((p) => p.to === POT_SINK_NAME)?.amount).toBe(40);
  });

  it("P < E: התשלום חל כמות שהוא, בלי הפרשה", () => {
    const r = solve(
      { basis: BASIS, manualPayments: [{ from: "אלון", to: POT_SINK_NAME, amount: 25 }] },
      { potAmount: 40 }
    );
    expect(r.manualError).toBeUndefined();
    expect(r.potAllocation).toBeUndefined();
  });

  it("אין תשלום קופה בכלל: אין הפרשה", () => {
    const r = solve(
      { basis: BASIS, manualPayments: [{ from: "אלון", to: "ברק", amount: 50 }] },
      { potAmount: 40 }
    );
    expect(r.manualError).toBeUndefined();
    expect(r.potAllocation).toBeUndefined();
  });

  it("בלי מפה, משלם אחר: ההפרשה נרשמת בפנקס, בלי רגל בתוכנית החיה", () => {
    /* potAmount=15 הוא הזכאות הנוכחית (אחרי הורדה מ־40); התשלום השמור 40. */
    const r = solve(
      { basis: BASIS, manualPayments: [{ from: "אלון", to: POT_SINK_NAME, amount: 40 }] },
      { potAmount: 15, potDepositAmount: 15 }
    );
    expect(r.manualError).toBeUndefined();
    expect(r.potAllocation).toEqual({ amount: 25, from: "אלון" });
    expect(r.transfers.some((t) => t.potAllocation)).toBe(false);
    const sinkLeg = r.manualPayments.find((p) => p.to === POT_SINK_NAME);
    expect(sinkLeg.amount).toBe(15);
  });

  it("תשלום קופה זוגי (fromSplit) מעבר לזכאות: לא מתפצל — נשאר manualError", () => {
    const r = solve(
      {
        basis: BASIS,
        manualPayments: [
          { from: "אלון", to: POT_SINK_NAME, amount: 90, joint: true, fromSplit: { "אלון": 90 } },
        ],
      },
      { potAmount: 40 }
    );
    expect(r.manualError).toBeTruthy();
    expect(r.potAllocation).toBeUndefined();
  });

  it("תשלום שהמשלם לא חייב כלל (צורת שער ההתראות): לא 'הורדה' — manualError נשאר", () => {
    /* ברק זוכה בערב הזה; "תשלום" של 500 ממנו לקופה של 40 מעולם לא היה
       ניתן לביצוע — זו שגיאה אמיתית, לא הורדת קופה של עדן. */
    const r = solve(
      { basis: BASIS, manualPayments: [{ from: "ברק", to: POT_SINK_NAME, amount: 500 }] },
      { potAmount: 40 }
    );
    expect(r.manualError).toBeTruthy();
    expect(r.potAllocation).toBeUndefined();
  });

  it("עדן לא בערב: אין למי לזקוף הפרשה — manualError נשאר", () => {
    const r = savedSettlement(PLAYERS, 1, {
      basis: BASIS,
      manualPayments: [{ from: "אלון", to: POT_SINK_NAME, amount: 90 }],
    }, { potSinkName: POT_SINK_NAME, potAmount: 40, allowResidual: true });
    expect(r.manualError).toBeTruthy();
    expect(r.potAllocation).toBeUndefined();
  });
});
