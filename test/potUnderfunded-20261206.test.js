/* ============================================================================
   מימון־חסר של הקופה (potUnderfunded) — הכרעת עדן 6.12.2026:
   המנוע (settleWithPot) חושף רגל מתוכננת potPlanned = floor5(leg);
   paymentPlan מחזיר potUnderfunded: { funded, planned } | null, וההשוואה
   היחידה היא funded < planned. חוסר רגיל (shortfall) אינו מימון־חסר:
   כשהקופה מומנה במלוא הרגל המתוכננת — אין אינדיקציה, גם אם יש חוסר.
   טסטי QA (צוות של שלושה) — נכתבו מול המפרט, בלי שינוי קוד מקור.
   ============================================================================ */
import { describe, it, expect } from "vitest";
import {
  resolveSettlement,
  settleWithPot,
  playersFromSession,
  sessionFromLive,
} from "../lib/nightShare.js";
import {
  paymentPlan,
  saveManualPayments,
  projectPaymentsForViewer,
} from "../lib/paymentTracking.js";
import { snapshotForViewer } from "../lib/publicShare.js";
import { VIEWER_MANUAL_SETTLEMENT_STRIP_KEYS } from "../lib/viewerProjection.js";

/* פיקסצ'רת המפרט: חובות 40 בלבד מול קופה רשומה 500 — הרגל המתוכננת
   500, אבל בפועל רק 40 יכולים לממן אותה. */
const F1 = {
  iso: "2026-12-05",
  entries: [
    { name: "עדן גיל", amount: 0 },
    { name: "דן ינקלויץ", amount: -40 },
  ],
  savingsPot: 500,
};

/* ערב 5.12.2026 האמיתי (אותן רשומות כמו potDiffImmediate): חוסר 47.5,
   אבל רגל הקופה 80 מומנה במלואה (funded = planned = 80). */
const NIGHT_512 = {
  id: "underfunded-20261205",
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

describe("מימון־חסר של הקופה — potUnderfunded (6.12.2026)", () => {
  it("(1) אוטומטי בסיסי: planned ‏500, funded ‏40 ← potUnderfunded ‏{40, 500}", () => {
    const engine = settleWithPot(playersFromSession(F1), 1, 500);
    expect(engine.potPlanned).toBe(500);
    expect(engine.potFunded).toBe(40);
    const r = resolveSettlement(F1);
    expect(r.result.potPlanned).toBe(500);
    expect(r.result.potFunded).toBe(40);
    const plan = paymentPlan(F1);
    expect(plan.potUnderfunded).toEqual({ funded: 40, planned: 500 });
    expect(plan.potTransfer?.amount).toBe(40);
  });

  it("(2) רגל ערוכה (רשום 500 / בפועל 100 / חובות 40): potUnderfunded ‏{40, 100}", () => {
    const edited = { ...F1, savingsPotActual: 100 };
    const r = resolveSettlement(edited);
    expect(r.result.potPlanned).toBe(100);
    expect(r.result.potFunded).toBe(40);
    expect(paymentPlan(edited).potUnderfunded).toEqual({ funded: 40, planned: 100 });
  });

  it("(3) אנטי־חיובית־שגויה: ערב 5.12 האמיתי — חוסר 47.5 אבל funded=80=planned ← null", () => {
    const r = resolveSettlement(NIGHT_512);
    expect(r.shortfall).toBe(47.5);
    expect(r.result.potFunded).toBe(80);
    expect(r.result.potPlanned).toBe(80);
    expect(paymentPlan(NIGHT_512).potUnderfunded).toBeNull();
  });

  it("(4) מנהל רואה את האינדיקציה; הקרנת צופה — לא potUnderfunded, לא frozenLeg, לא סכומי הקופה", () => {
    /* המנהל רואה */
    expect(paymentPlan(F1).potUnderfunded).toEqual({ funded: 40, planned: 500 });

    /* frozenLeg חייב להיות ברשימת־ההסרה האחת של הצופה */
    expect(VIEWER_MANUAL_SETTLEMENT_STRIP_KEYS).toContain("frozenLeg");

    const session = {
      ...F1,
      savingsPotActual: 100,
      settlementApprovedAt: "2026-12-06T00:00:00.000Z",
      manualSettlement: {
        basis: "x",
        manualPayments: [],
        frozenPot: 500,
        frozenLeg: 100,
      },
      payments: {
        plan: JSON.stringify([
          { from: "דן ינקלויץ", to: "עדן גיל", amount: 40 },
          { from: "דן ינקלויץ", to: "קופת חיסכון", amount: 40, pot: true },
        ]),
        paid: { 0: true },
        received: {},
        confirmations: [],
        potPaid: true,
        potUnderfunded: { funded: 40, planned: 100 },
      },
    };
    const snap = { id: "g1", data: { sessions: [session] }, config: { shareHistory: true } };
    const viewerSession = snapshotForViewer(snap).data.sessions[0];
    const serialized = JSON.stringify(viewerSession);
    expect(serialized).not.toContain("potUnderfunded");
    expect(serialized).not.toContain("frozenLeg");
    expect(serialized).not.toContain("frozenPot");
    /* סכומי הקופה של הפיקסצ'רה (רשום 500, רגל ערוכה 100) לא מופיעים
       בשום מקום בהקרנת הצופה — הרשומות עצמן הן 0 ו־40 בלבד */
    expect(serialized).not.toContain("500");
    expect(serialized).not.toContain("100");
    expect(viewerSession.manualSettlement).not.toHaveProperty("frozenLeg");
    /* מהקרנת הצופה אי אפשר לגזור שום מימון־חסר */
    expect(paymentPlan(viewerSession).potUnderfunded).toBeNull();

    /* גם הקרנת payments ישירה, בתוכנית בלי שורת קופה, לא מדליפה את השדה */
    const projected = projectPaymentsForViewer({
      plan: JSON.stringify([{ from: "דן ינקלויץ", to: "עדן גיל", amount: 40 }]),
      paid: { 0: true },
      received: {},
      confirmations: [],
      potUnderfunded: { funded: 40, planned: 500 },
    });
    expect(projected).not.toHaveProperty("potUnderfunded");
    expect(JSON.stringify(projected)).not.toContain("potUnderfunded");
    expect(JSON.stringify(projected)).not.toContain("500");
  });

  it("(5) מסלול ידני: דרך saveManualPayments, וגם עם מפת חוסר שמורה — {40, 500}", () => {
    const saved = saveManualPayments(F1, []);
    expect(saved.manualSettlement).toBeTruthy();
    expect(paymentPlan(saved).potUnderfunded).toEqual({ funded: 40, planned: 500 });

    const withMap = {
      ...saved,
      manualSettlement: {
        ...saved.manualSettlement,
        shortfall: { "דן ינקלויץ": 5 },
      },
    };
    expect(paymentPlan(withMap).potUnderfunded).toEqual({ funded: 40, planned: 500 });
  });

  it("(6) ערב מוקפא: האינדיקציה מה־potFunded האמיתי, לא מ־potTransfer.amount של התוכנית השמורה", () => {
    /* התוכנית השמורה נושאת שורת קופה מנופחת (999) — תצוגת התוכנית
       השמורה כמות שהיא, אבל המימון האמיתי מהחישוב הוא 40 בלבד */
    const frozen = {
      ...F1,
      payments: {
        plan: JSON.stringify([
          { from: "דן ינקלויץ", to: "עדן גיל", amount: 40 },
          { from: "דן ינקלויץ", to: "קופת חיסכון", amount: 999, pot: true },
        ]),
        paid: { 0: true },
        received: {},
        confirmations: [],
      },
    };
    const plan = paymentPlan(frozen);
    expect(plan.frozen).toBe(true);
    expect(plan.potTransfer?.amount).toBe(999);
    expect(resolveSettlement(frozen).result.potFunded).toBe(40);
    expect(plan.potUnderfunded).toEqual({ funded: 40, planned: 500 });
  });

  it("(7) נגזר מ־sessionFromLive: אותו ערב מבניית לייב — {40, 500}", () => {
    const live = {
      players: [
        { name: "עדן גיל", buyin: 50, cashout: "100" },
        { name: "דן ינקלויץ", buyin: 50, cashout: "20" },
      ],
      startedAt: new Date("2026-12-05T20:00:00+02:00").getTime(),
      savings5: true,
      savingsPot: 500,
    };
    const session = sessionFromLive(live, {
      cps: 2,
      now: new Date("2026-12-06T01:00:00+02:00").getTime(),
    });
    expect(session.iso).toBe("2026-12-05");
    expect(session.savingsPot).toBe(500);
    expect(session.entries.map((e) => e.amount)).toEqual([0, -40]);
    const r = resolveSettlement(session);
    expect(r.result.potPlanned).toBe(500);
    expect(r.result.potFunded).toBe(40);
    expect(paymentPlan(session).potUnderfunded).toEqual({ funded: 40, planned: 500 });
  });
});
