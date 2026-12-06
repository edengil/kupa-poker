/* ============================================================================
   שני עקרונות קבועים של עדן מהמקרה של 5.12 (הכרעות 6.12.2026):
   עיקרון 1 — קופה בפועל = floor5 של המחושב: ה«רשום» נשאר המחושב המדויק
   בפנקס (82.5), וברירת המחדל של ה«בפועל» באישור סוף־הערב היא עיגול למטה
   לכפולת־5 (82.5←80, 87←85, 80←80). עריכה ידנית של המנהל מנצחת תמיד.
   עיקרון 3 — מימון הקופה תמיד דרך עדן: בתצוגת המנהל רגל הקופה מוצגת
   כהעברה לעדן (הוא מקבל הקופה והכסף נשמר אצלו) כשהנושא הוא שחקן אחר;
   סכומי ההעברות בין השחקנים אינם משתנים — שינוי הצגה בלבד.
   ============================================================================ */
import { describe, it, expect } from "vitest";
import { effectivePot } from "../lib/liveView";
import { buildNightRecord } from "../components/poker/live/buildNightRecord.js";
import { sessionFromLive, potActualFor, potRecordedFor, POT_SINK_NAME } from "../lib/nightShare.js";
import { adminSessionConfirmations } from "../lib/nightConfirmations.js";
import { paymentPlan } from "../lib/paymentTracking.js";

function withOwnerConfirm(fn) {
  const prev = globalThis.confirm;
  globalThis.confirm = () => true;
  try {
    return fn();
  } finally {
    globalThis.confirm = prev;
  }
}

function buildRec({ savingsPot, potDraft = "", savings5 = true }) {
  const players = [
    { name: "עדן גיל", buyin: 100, cashout: "300", tipsGiven: 0, buyinEvents: [] },
    { name: "קובי סעדה", buyin: 100, cashout: "100", tipsGiven: 0, buyinEvents: [] },
  ];
  return withOwnerConfirm(() =>
    buildNightRecord({
      players,
      cps: 2,
      cashSumChips: 400,
      potChips: 0,
      startedAt: 1796495523554,
      planSnap: null,
      db: { sessions: [], roster: [] },
      aliases: [],
      tips: [],
      coupleFills: [],
      actionLog: [],
      handOfNight: "",
      savings5,
      savingsPot,
      potDraft,
      nowMs: () => 1796520000000,
    })
  );
}

describe("עיקרון 1 — ברירת־מחדל בפועל = floor5 של המחושב, הרשום מדויק", () => {
  it("effectivePot: 80→80, 82.5→80, 87→85", () => {
    expect(effectivePot(80, "")).toBe(80);
    expect(effectivePot(82.5, "")).toBe(80);
    expect(effectivePot(87, "")).toBe(85);
  });

  it("buildNightRecord: הרשום נשאר 82.5 מדויק, הבפועל 80", () => {
    const built = buildRec({ savingsPot: 82.5 });
    expect(built.status).toBe("ok");
    expect(built.rec.savingsPot).toBe(82.5);
    expect(built.rec.savingsPotActual).toBe(80);
    // וקוראי הפנקס קוראים את אותו זוג בדיוק
    expect(potRecordedFor(built.rec)).toBe(82.5);
    expect(potActualFor(built.rec)).toBe(80);
  });

  it("buildNightRecord: מחושב 87 → רשום 87, בפועל 85; מחושב 80 → 80/80", () => {
    const a = buildRec({ savingsPot: 87 });
    expect(a.rec.savingsPot).toBe(87);
    expect(a.rec.savingsPotActual).toBe(85);
    const b = buildRec({ savingsPot: 80 });
    expect(b.rec.savingsPot).toBe(80);
    expect(b.rec.savingsPotActual).toBe(80);
  });

  it("עריכת מנהל מנצחת: הטיוטה היא הבפועל, הרשום נשאר המחושב", () => {
    const built = buildRec({ savingsPot: 82.5, potDraft: "90" });
    expect(built.rec.savingsPot).toBe(82.5);
    expect(built.rec.savingsPotActual).toBe(90);
  });

  it("בלי קופה בערב — שני השדות נעדרים כמו קודם", () => {
    const built = buildRec({ savingsPot: 0, savings5: false });
    expect(built.rec.savingsPot).toBeUndefined();
    expect(built.rec.savingsPotActual).toBeUndefined();
  });

  it("sessionFromLive משקף את אותו מבנה (רשום מדויק, בפועל floor5/טיוטה)", () => {
    const base = {
      players: [{ name: "עדן גיל", buyin: 100, cashout: "300" }],
      startedAt: 1796495523554,
      savings5: true,
      savingsPot: 82.5,
      potDraft: "",
    };
    const s = sessionFromLive(base, { cps: 2, now: 1796520000000 });
    expect(s.savingsPot).toBe(82.5);
    expect(s.savingsPotActual).toBe(80);
    const edited = sessionFromLive({ ...base, potDraft: "90" }, { cps: 2, now: 1796520000000 });
    expect(edited.savingsPot).toBe(82.5);
    expect(edited.savingsPotActual).toBe(90);
  });
});

describe("עיקרון 3 — רגל הקופה מוצגת למנהל כהעברה לעדן, הסכומים לא זזים", () => {
  // עדן זוכה בערב — הנושא של רגל הקופה הוא קובי (חייב), לא עדן
  const night = {
    id: "p3",
    iso: "2026-12-05",
    d: 5,
    mo: 12,
    y: 2026,
    entries: [
      { name: "עדן גיל", amount: 150 },
      { name: "קובי סעדה", amount: -200 },
      { name: "דור לירז", amount: 50 },
    ],
    savingsPot: 65,
  };

  it("שורת הקופה של המנהל: מקובי אל עדן גיל, בסכום רגל הקופה", () => {
    const view = adminSessionConfirmations(night);
    expect(view.potRow).toEqual(
      expect.objectContaining({ pot: true, from: "קובי סעדה", to: "עדן גיל", amount: 65 })
    );
  });

  it("הצגה בלבד: תוכנית התשלומים עצמה זהה — העברות השחקנים והקופה בסכומים המקוריים", () => {
    const plan = paymentPlan(night);
    expect(plan.potTransfer).toEqual(
      expect.objectContaining({ to: POT_SINK_NAME, amount: 65, pot: true })
    );
    const playerSum = plan.transfers.reduce((s, t) => s + t.amount, 0);
    // מלוא חובו של קובי (200) יוצא בהעברות־שחקנים (135) + רגל הקופה (65)
    expect(playerSum + plan.potTransfer.amount).toBe(200);
    const toEden = plan.transfers.filter((t) => t.to === "עדן גיל").reduce((s, t) => s + t.amount, 0);
    const toDor = plan.transfers.filter((t) => t.to === "דור לירז").reduce((s, t) => s + t.amount, 0);
    expect(toEden + toDor).toBe(135); // 200 − 65 של הקופה
  });

  it("כשהנושא הוא עדן עצמו — היעד נשאר הכיור (הפקדה עצמית לקופה שהוא מחזיק)", () => {
    const edenBearer = {
      id: "n1711",
      iso: "2026-11-17",
      d: 17,
      mo: 11,
      y: 2026,
      entries: [
        { name: "עדן גיל", amount: -200 },
        { name: "אופיר סנה", amount: 300 },
        { name: "קובי סעדה", amount: -150 },
        { name: "דור לירז", amount: 50 },
      ],
      savingsPot: 65,
    };
    const view = adminSessionConfirmations(edenBearer);
    expect(view.potRow.from).toBe("עדן גיל");
    expect(view.potRow.to).toBe(POT_SINK_NAME);
  });
});
