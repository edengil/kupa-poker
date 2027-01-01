/* ============================================================================
   תיקוני ציד־הבאגים (1.1.2027, אישור עדן) — ממצאים 1, 3, 4, 5 מדוח הציד:
   שולחי הוראות־לשחקנים לא יוצאים מתוכנית־רפאים (manualError), שחזור
   fromSplit בצריכה אחת־לאחת, שינוי בסיס לא זורק חלוקה ידנית בשקט,
   וטקסט השיתוף של ערב מסומן מדווח את החוסר האמיתי.
   ============================================================================ */
import { describe, it, expect } from "vitest";
import { NIGHT_24_10 } from "./fixtures/night-2026-10-24.js";
import { resolveSettlement, settlementTextForSession, POT_SINK_NAME } from "../lib/nightShare.js";
import { paymentPlan } from "../lib/paymentTracking.js";
import { savedSettlement } from "../lib/savedSettlement.js";
import { unpaidTransfers, paymentReminderDue } from "../lib/paymentReminder.js";

/* חלוקה ידנית שבורה על ערב 24.10: תשלום ידני לקופה מעבר לזכאות —
   ה־resolver דוחה את כל הידניים (manualError) ומחשב תוכנית־רפאים. */
const FAILING_MS = {
  ...NIGHT_24_10.manualSettlement,
  manualPayments: [{ from: "דור לירז", to: POT_SINK_NAME, amount: 500 }],
};
const APPROVED = { settlementApprovedAt: "2026-10-25T00:00:00.000Z" };

describe("ממצא 1 — תזכורת לא יוצאת מתוכנית־רפאים (manualError)", () => {
  it("ערב מסומן עם manualError: אין העברות לתזכורת ואין תזכורת", () => {
    const session = { ...NIGHT_24_10, ...APPROVED, manualSettlement: FAILING_MS };
    expect(paymentPlan(session).manualError).toBe(true);
    expect(unpaidTransfers(session)).toEqual([]);
    const due = paymentReminderDue(session, "2026-10-25");
    expect(due.due).toBe(false);
    expect(due.reason).toBe("nothing open");
  });

  it("ערב לא־מסומן עם manualError: אין העברות לתזכורת", () => {
    const session = { ...NIGHT_24_10, ...APPROVED, manualSettlement: FAILING_MS, payments: undefined };
    expect(paymentPlan(session).manualError).toBe(true);
    expect(unpaidTransfers(session)).toEqual([]);
  });

  it("ערב תקין: התזכורת מתנהגת כרגיל", () => {
    const session = { ...NIGHT_24_10, ...APPROVED };
    expect(paymentPlan(session).manualError).toBeUndefined();
    expect(unpaidTransfers(session).length).toBeGreaterThan(0);
    const due = paymentReminderDue(session, "2026-10-25");
    expect(due.due).toBe(true);
    expect(due.unpaid.length).toBeGreaterThan(0);
  });
});

describe("ממצא 3 — שחזור fromSplit בצריכה אחת־לאחת לפי סדר", () => {
  it("שתי שורות זוגיות זהות בשלשה מקבלות כל אחת את הפיצול שלה", () => {
    const row = { from: "דור לירז", to: "אופיר סנה", amount: 100, joint: true };
    const session = {
      ...NIGHT_24_10,
      manualSettlement: {
        ...NIGHT_24_10.manualSettlement,
        manualPayments: [
          { from: "דור לירז", to: "אופיר סנה", amount: 100, joint: true, fromSplit: { "דור לירז": 60, "עדן לירז": 40 } },
          { from: "דור לירז", to: "אופיר סנה", amount: 100, joint: true, fromSplit: { "דור לירז": 30, "עדן לירז": 70 } },
        ],
      },
      payments: { plan: JSON.stringify([row, row]), paid: { 0: true } },
    };
    const plan = paymentPlan(session);
    expect(plan.transfers[0].fromSplit).toEqual({ "דור לירז": 60, "עדן לירז": 40 });
    expect(plan.transfers[1].fromSplit).toEqual({ "דור לירז": 30, "עדן לירז": 70 });
  });
});

describe("ממצא 4 — שינוי בסיס לא זורק חלוקה ידנית בשקט", () => {
  it("שינוי buyin אחרי שמירה: basisError ב־resolver ובעיה גלויה בתוכנית", () => {
    const changed = {
      ...NIGHT_24_10,
      entries: NIGHT_24_10.entries.map((e) =>
        e.name === "קובי סעדה" ? { ...e, buyin: e.buyin + 50 } : e
      ),
    };
    const r = resolveSettlement(changed);
    expect(r.basisError).toBeTruthy();
    expect(r.basisError.message).toContain("בסיס הערב השתנה");
    const plan = paymentPlan(changed);
    expect(plan.problems.some((p) => p.includes("החלוקה הידנית לא נטענה") && p.includes("בסיס הערב השתנה"))).toBe(true);
  });

  it("בסיס תואם: אין basisError ואין בעיית בסיס", () => {
    const r = resolveSettlement(NIGHT_24_10);
    expect(r.basisError).toBeNull();
    const plan = paymentPlan(NIGHT_24_10);
    expect(plan.problems.some((p) => p.includes("בסיס הערב השתנה"))).toBe(false);
  });

  it("savedSettlement: בסיס שגוי עם תוכן ידני — דגל; בלי תוכן ידני — אין דגל", () => {
    const players = [
      { name: "א", buyin: 100, cashout: "0" },
      { name: "ב", buyin: 0, cashout: "100" },
    ];
    const opts = { potSinkName: POT_SINK_NAME, potAmount: 10, edenName: "א", allowResidual: true };
    const withContent = savedSettlement(players, 1, {
      basis: "stale-basis",
      manualPayments: [{ from: "א", to: "ב", amount: 5 }],
    }, opts);
    expect(withContent.basisError).toBeTruthy();
    const noContent = savedSettlement(players, 1, { basis: "stale-basis" }, opts);
    expect(noContent.basisError).toBeUndefined();
  });
});

describe("ממצא 5 — טקסט שיתוף של ערב מסומן מדווח את החוסר האמיתי", () => {
  it("ערב 24.10 (מסומן, חוסר אפקטיבי 60): שורת החוסר מופיעה עם הסכום הנכון", () => {
    const text = settlementTextForSession({ ...NIGHT_24_10, ...APPROVED });
    expect(text).toContain("⚠️ חסרו 60₪ · חולקו בין המרוויחים לפי גודל הזכייה");
  });

  it("ערב מסומן בלי חוסר: אין שורת חוסר", () => {
    const session = {
      id: "s-marked-balanced",
      iso: "2026-11-05",
      d: 5,
      mo: 11,
      y: 2026,
      cps: 1,
      ...APPROVED,
      entries: [
        { name: "א", amount: 100 },
        { name: "ב", amount: -100 },
      ],
      payments: {
        plan: JSON.stringify([{ from: "ב", to: "א", amount: 100 }]),
        paid: { 0: true },
      },
    };
    const text = settlementTextForSession(session);
    expect(text).toContain("ב מעביר 100 לא");
    expect(text).not.toContain("חסרו");
  });
});
