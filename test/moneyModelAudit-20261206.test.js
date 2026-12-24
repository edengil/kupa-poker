/* ============================================================================
   טסטי חורים מביקורת מודל הכסף המקיפה (6.12.2026) — תאים שהמטריצה סימנה
   כלא־מכוסים: נתיב הבוט מקצה־לקצה (C), טקסט קבוצה (G), דוח תקופה (D),
   והקרנת צופה לשארית (H). כל המספרים נמדדו בפרוב על הפונקציות האמיתיות
   לפני שננעלו כאן.
   ============================================================================ */
import { describe, it, expect } from "vitest";
import {
  sessionFromLive,
  resolveSettlement,
  settlementTextForSession,
} from "../lib/nightShare.js";
import { buildPeriodReport } from "../lib/summary.js";
import { projectPaymentsForViewer } from "../lib/paymentTracking.js";

/* ערב בוט מאוזן (cps=2): קניות 450 → קופה רשומה 22.5, בפועל 20.
   נטו: עדן +50, אורן −100, קובי +150, דן −100. חובות 200, תביעות 222.5,
   חוסר 22.5, חיתוך 25, רגל קופה 20, שארית 5 לעדן. */
const BOT_LIVE = {
  players: [
    { name: "עדן גיל", buyin: 100, cashout: "300" },
    { name: "אורן", buyin: 100, cashout: "0" },
    { name: "קובי סעדה", buyin: 100, cashout: "500" },
    { name: "דן ינקלוביץ", buyin: 150, cashout: "100" },
  ],
  startedAt: 1796495523554,
  savings5: true,
  savingsPot: 22.5,
  potDraft: "",
};

describe("C — ערב שנסגר בבוט, מקצה לקצה (sessionFromLive → resolveSettlement)", () => {
  const session = sessionFromLive(BOT_LIVE, { cps: 2, now: 1796520000000 });
  const r = resolveSettlement(session);

  it("מבנה הקופה נשמר: רשום מדויק 22.5, בפועל floor5 ‏= 20", () => {
    expect(session.iso).toBe("2026-12-05");
    expect(session.savingsPot).toBe(22.5);
    expect(session.savingsPotActual).toBe(20);
  });

  it("החלוקה: חוסר 22.5, רגל קופה 20, שארית 5 לעדן בשם, הכול כפולות־5 וסכום ההעברות = החובות", () => {
    expect(r.mode).toBe("pot");
    expect(r.shortfall).toBe(22.5);
    const potLeg = r.transfers.find((t) => t.pot);
    expect(potLeg.amount).toBe(20);
    const residual = r.transfers.find((t) => t.residual);
    expect(residual).toEqual(
      expect.objectContaining({ to: "עדן גיל", amount: 5 })
    );
    for (const t of r.transfers) {
      expect(t.amount).toBeGreaterThan(0);
      expect(t.amount % 5).toBe(0);
    }
    const totalOut = r.transfers.reduce((s, t) => s + t.amount, 0);
    expect(totalOut).toBe(200);
  });
});

describe("G — טקסט חלוקה לקבוצה (settlementTextForSession)", () => {
  const session = sessionFromLive(BOT_LIVE, { cps: 2, now: 1796520000000 });
  const approved = { ...session, settlementApprovedAt: "2026-12-06T00:00:00.000Z" };

  it("בלי אישור צפייה — אין טקסט כלל", () => {
    expect(settlementTextForSession(session)).toBe("");
  });

  it("הטקסט מציג העברות שחקנים ושורת חוסר — בלי קופה, בלי שארית, בלי סכומי כיור", () => {
    const text = settlementTextForSession(approved);
    expect(text).toContain("אורן מעבירה 45 לעדן גיל");
    expect(text).toContain("דן ינקלוביץ מעביר 100 לקובי סעדה");
    expect(text).toContain("חסרו 22.50₪");
    expect(text).not.toContain("קופת חיסכון");
    /* כיור השאריות נקרא «עדן» (20.12.2026) — שם שהוא תת־מחרוזת של שם השחקן
       "עדן גיל", ולכן הבדיקה היא על נמען מדויק: שורת העברה אל "עדן" לבדו
       (לא "עדן גיל") אסורה בטקסט לקבוצה. */
    expect(text).not.toMatch(/לעדן(?! גיל)/);
    expect(text).not.toContain("עודף ערב");
    /* רגל הקופה (20) והשארית (5) לא מופיעות כשורות העברה בטקסט */
    expect(text).not.toMatch(/מעביר.*\b20₪/);
    expect(text).not.toMatch(/מעביר.*\b5₪/);
  });
});

describe("D — דוח תקופה לא סופר כספי קופה כרווח שחקן", () => {
  const rep = { kind: "m", y: 2026, mo: 7, key: "m:2026-07" };
  const base = {
    sessions: [
      { y: 2026, mo: 7, d: 5, entries: [{ name: "עדן", amount: 100 }, { name: "אורן", amount: -100 }] },
      { y: 2026, mo: 7, d: 20, entries: [{ name: "עדן", amount: 50 }, { name: "דן", amount: -50 }] },
    ],
  };
  const withPot = {
    sessions: base.sessions.map((s) => ({ ...s, savingsPot: 40, savingsPotActual: 40 })),
  };

  it("הדוח זהה עם ובלי שדות קופה על הערבים — הסכומים הם נטו גולמי בלבד", () => {
    const plain = buildPeriodReport(base, rep);
    const pot = buildPeriodReport(withPot, rep);
    expect(pot).toBe(plain);
    expect(plain).toContain("+150₪");
    expect(plain).not.toContain("קופת חיסכון");
  });
});

describe("H — הקרנת צופה מסירה שורת שארית כמו שורת קופה", () => {
  it("projectPaymentsForViewer מסנן pot ו־residual וממפה סימונים מחדש", () => {
    const payments = {
      plan: JSON.stringify([
        { from: "אורן", to: "עדן גיל", amount: 45 },
        { from: "אורן", to: "קופת חיסכון", amount: 20, pot: true },
        { from: "אורן", to: "עדן גיל", amount: 5, residual: true },
        { from: "דן ינקלוביץ", to: "קובי סעדה", amount: 100 },
      ]),
      paid: { 0: true, 3: true },
      received: {},
      confirmations: [
        { index: 3, action: "paid", by: "דן ינקלוביץ", at: "2026-12-06T00:00:00.000Z" },
        { index: -1, action: "paid", by: "עדן גיל", at: "2026-12-06T00:00:00.000Z", pot: true },
      ],
      potPaid: true,
    };
    const projected = projectPaymentsForViewer(payments);
    const plan = JSON.parse(projected.plan);
    expect(plan).toEqual([
      { from: "אורן", to: "עדן גיל", amount: 45 },
      { from: "דן ינקלוביץ", to: "קובי סעדה", amount: 100 },
    ]);
    expect(projected.plan).not.toContain("קופת חיסכון");
    expect(projected.plan).not.toContain("עודף");
    expect(projected.paid).toEqual({ 0: true, 1: true });
    expect(projected.confirmations).toEqual([
      { index: 1, action: "paid", by: "דן ינקלוביץ", at: "2026-12-06T00:00:00.000Z" },
    ]);
    expect("potPaid" in projected).toBe(false);
  });
});
