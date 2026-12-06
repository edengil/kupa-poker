/* ============================================================================
   כיוון עיגול אישי — הכרעת עדן 6.12.2026.
   לכל שחקן בערב: אוטומטי / למעלה / למטה — על הסכום שהוא מעביר בפועל:
   · למעלה = הסכום מתעגל לכפולת־5 הבאה (זוכה מקבל יותר, חייב משלם יותר)
   · למטה = הסכום מתעגל לכפולת־5 שלפניו (זוכה מקבל פחות, חייב משלם פחות)
   · אוטומטי = הכלל הקנוני: עדן/אורן לטובתם, השאר לרעתם.
   במנוע (נטו חתום): זוכה+למעלה = נטו למעלה; חייב+למעלה = נטו שלילי יותר.
   ההפרשים נספגים בשארית של עדן לשני הכיוונים.
   הקובץ נועל גם את חלק א׳: טבלת ה־42 המלאה (42→40/45 בכל תא) ברמת
   היחידה, במסלול האוטומטי ובמסלול הידני, כולל זוגות ושארית.
   ============================================================================ */
import React from "react";
import { renderToString } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";

vi.mock("../lib/postToGroup", () => ({ postToGroup: async () => {} }));

import { roundNetTo5, roundNetTo5Mode, ceil5, floor5 } from "../lib/settlement";
import { settleWithPot, POT_SINK_NAME, RESIDUAL_SINK_NAME } from "../lib/nightShare.js";
import {
  roundBalancesTo5,
  editorBalancesWithPot,
} from "../lib/manualSettlement.js";
import {
  savedSettlement,
  recordManualPayments,
  settlementBasis,
  normalizeRoundingDirs,
} from "../lib/savedSettlement.js";
import { saveManualPayments, paymentPlan } from "../lib/paymentTracking.js";
import { LiveSettlementBuilder } from "../components/poker/LiveSettlementBuilder.jsx";

const W = (name, amount) => ({ name, buyin: 0, cashout: String(amount) });
const D = (name, amount) => ({ name, buyin: amount, cashout: "0" });
const Z = (name) => ({ name, buyin: 0, cashout: "0" });

const sums = (transfers) => {
  const got = {}, gave = {};
  for (const t of transfers) {
    got[t.to] = (got[t.to] || 0) + t.amount;
    if (t.fromSplit) for (const [n, a] of Object.entries(t.fromSplit)) gave[n] = (gave[n] || 0) + a;
    else gave[t.from] = (gave[t.from] || 0) + t.amount;
  }
  return { got, gave };
};

/* ============================ חלק א׳ — טבלת ה־42 ============================ */

describe("חלק א׳ · roundNetTo5 — טבלת ה־42 המלאה (יחידה)", () => {
  it("זכאות 42: עדן/אורן (מועדף) ← 45; רגיל ← 40", () => {
    expect(roundNetTo5(42, true)).toBe(45);
    expect(roundNetTo5(42, false)).toBe(40);
  });
  it("חוב 42 (נטו −42): עדן/אורן ← −40 (משלם 40); רגיל ← −45 (משלם 45)", () => {
    expect(roundNetTo5(-42, true)).toBe(-40);
    expect(roundNetTo5(-42, false)).toBe(-45);
  });
  it("אפס נשאר אפס; כפולות־5 לא זזות; הסימן לא מתהפך", () => {
    for (const priv of [true, false]) {
      expect(roundNetTo5(0, priv)).toBe(0);
      expect(roundNetTo5(40, priv)).toBe(40);
      expect(roundNetTo5(45, priv)).toBe(45);
      expect(roundNetTo5(-40, priv)).toBe(-40);
      expect(roundNetTo5(-45, priv)).toBe(-45);
      expect(roundNetTo5(3, priv)).not.toBeLessThan(0);
      expect(roundNetTo5(-3, priv)).not.toBeGreaterThan(0);
    }
  });
});

describe("חלק א׳ · roundBalancesTo5 — אותה טבלה על מפת יתרות (המסלול הידני)", () => {
  it("42 בכל התאים + כיור הקופה לא מעוגל", () => {
    const out = roundBalancesTo5(
      {
        "עדן גיל": 42,
        "אורן גיל": -42,
        "דן ינקלויץ": 42,
        "קובי סעדה": -42,
        [POT_SINK_NAME]: 83,
      },
      POT_SINK_NAME
    );
    expect(out["עדן גיל"]).toBe(45); // מועדף זוכה ← למעלה
    expect(out["אורן גיל"]).toBe(-40); // מועדפת חייבת ← משלמת פחות
    expect(out["דן ינקלויץ"]).toBe(40); // רגיל זוכה ← למטה
    expect(out["קובי סעדה"]).toBe(-45); // רגיל חייב ← משלם יותר
    expect(out[POT_SINK_NAME]).toBe(83); // הכיור מדויק, לא מעוגל כאן
  });
});

describe("חלק א׳ · settleWithPot — 42 בכל התאים (אינטגרציה)", () => {
  it("זוכה רגיל 42 ← מקבל 40", () => {
    const res = settleWithPot([W("דן ינקלויץ", 42), D("קובי סעדה", 45)], 1, 0);
    expect(sums(res.transfers).got["דן ינקלויץ"]).toBe(40);
  });
  it("זוכה עדן 42 ← מקבל 45; זוכה אורן 42 ← מקבלת 45", () => {
    const eden = settleWithPot([W("עדן גיל", 42), D("קובי סעדה", 45)], 1, 0);
    expect(sums(eden.transfers).got["עדן גיל"]).toBe(45);
    const oren = settleWithPot([W("אורן גיל", 42), D("קובי סעדה", 45)], 1, 0);
    expect(sums(oren.transfers).got["אורן גיל"]).toBe(45);
  });
  it("חייב רגיל 42 ← משלם 45", () => {
    const res = settleWithPot([D("קובי סעדה", 42), W("דן ינקלויץ", 45)], 1, 0);
    expect(sums(res.transfers).gave["קובי סעדה"]).toBe(45);
    expect(sums(res.transfers).got["דן ינקלויץ"]).toBe(45);
  });
  it("חייב עדן 42 ← משלם 40; חייבת אורן 42 ← משלמת 40", () => {
    const eden = settleWithPot([D("עדן גיל", 42), W("דן ינקלויץ", 40)], 1, 0);
    expect(sums(eden.transfers).gave["עדן גיל"]).toBe(40);
    const oren = settleWithPot([D("אורן גיל", 42), W("דן ינקלויץ", 40)], 1, 0);
    expect(sums(oren.transfers).gave["אורן גיל"]).toBe(40);
  });
});

describe("חלק א׳ · זוגות — הכיסוי הפנימי והפיצול שומרים על כיוון כל בן זוג", () => {
  it("זוג רגיל (דור + עדן לירז) חייב 42/38 ← משלמים 45/40 בהעברה משותפת", () => {
    const res = settleWithPot(
      [D("דור לירז", 42), D("עדן לירז", 38), W("דן ינקלויץ", 87)],
      1,
      0
    );
    const joints = res.transfers.filter((t) => t.joint);
    expect(joints).toHaveLength(1);
    expect(joints[0].amount).toBe(85);
    expect(joints[0].fromSplit).toEqual({ "דור לירז": 45, "עדן לירז": 40 });
    const { got, gave } = sums(res.transfers);
    expect(gave["דור לירז"]).toBe(45); // 42 ← 45 (רגיל חייב, למעלה)
    expect(gave["עדן לירז"]).toBe(40); // 38 ← 40 (רגיל חייב, למעלה)
    expect(got["דן ינקלויץ"]).toBe(85); // 87 ← 85 (רגיל זוכה, למטה)
  });

  it("זוג מועדף (עדן חייב 42, אורן זוכה 42): כיסוי זוגי 40, אורן מקבלת 45 בסך הכול", () => {
    const res = settleWithPot(
      [D("עדן גיל", 42), W("אורן גיל", 42), D("קובי סעדה", 45)],
      1,
      0
    );
    const { got, gave } = sums(res.transfers);
    // עדן משלם 40 בלבד (42 ← 40, מועדף חייב) — כולו בכיסוי הזוגי לאורן
    const edenDirect = res.transfers
      .filter((t) => t.from === "עדן גיל" && !t.residual)
      .reduce((s, t) => s + t.amount, 0);
    expect(edenDirect).toBe(40);
    expect(got["אורן גיל"]).toBe(45); // 42 ← 45 (מועדפת זוכה)
    // יתרת חובו של קובי (45 − 5 לאורן) היא שארית לעדן
    expect(res.residualTransfers).toEqual([
      { from: "קובי סעדה", to: "עדן גיל", amount: 40, residual: true },
    ]);
    expect(gave["קובי סעדה"]).toBe(45);
  });
});

/* ============================ חלק ב׳ — כיוונים ============================ */

describe("חלק ב׳ · roundNetTo5Mode — מיפוי כיוון־הסכום לנטו חתום", () => {
  it("זוכה: למעלה = נטו למעלה, למטה = נטו למטה — בלי תלות ב־priv", () => {
    for (const priv of [true, false]) {
      expect(roundNetTo5Mode(42, "up", priv)).toBe(45);
      expect(roundNetTo5Mode(42, "down", priv)).toBe(40);
    }
  });
  it("חייב: למעלה = משלם יותר (נטו שלילי יותר), למטה = משלם פחות (נטו קרוב לאפס)", () => {
    for (const priv of [true, false]) {
      expect(roundNetTo5Mode(-42, "up", priv)).toBe(-45);
      expect(roundNetTo5Mode(-42, "down", priv)).toBe(-40);
    }
  });
  it("אוטומטי ≡ roundNetTo5 הקנוני על כל הערכים", () => {
    for (let net = -197; net <= 197; net++) {
      for (const priv of [true, false]) {
        expect(roundNetTo5Mode(net, "auto", priv)).toBe(roundNetTo5(net, priv));
      }
    }
    expect(roundNetTo5Mode(0, "up", false)).toBe(0);
    expect(roundNetTo5Mode(0, "down", true)).toBe(0);
  });
});

describe("חלק ב׳ · settleWithPot עם roundingDirs", () => {
  it("בלי סימון (או עם ערכי auto/זבל) — התוצאה זהה בייטית להיום", () => {
    const players = [W("ירין מלאך", 42), D("קובי סעדה", 137), W("עדן גיל", 13), D("דור לירז", 62)];
    const base = JSON.stringify(settleWithPot(players, 1, 20));
    expect(JSON.stringify(settleWithPot(players, 1, 20, {}))).toBe(base);
    expect(JSON.stringify(settleWithPot(players, 1, 20, { roundingDirs: {} }))).toBe(base);
    expect(
      JSON.stringify(settleWithPot(players, 1, 20, { roundingDirs: { "ירין מלאך": "auto" } }))
    ).toBe(base);
  });

  it("דוגמת ירין: זוכה רגיל 42 עם «למעלה» ← מקבל 45, ושארית עדן קטנה בדיוק ב־5", () => {
    const players = [W("ירין מלאך", 42), D("קובי סעדה", 50), Z("עדן גיל")];
    const auto = settleWithPot(players, 1, 0);
    expect(sums(auto.transfers).got["ירין מלאך"]).toBe(40);
    expect(auto.surplus).toBe(10); // קובי משלם 50: 40 לירין + 10 שארית לעדן
    const up = settleWithPot(players, 1, 0, { roundingDirs: { "ירין מלאך": "up" } });
    expect(sums(up.transfers).got["ירין מלאך"]).toBe(45);
    expect(up.surplus).toBe(5); // הנדיבות (5) ירדה מהשארית של עדן, לא מאחרים
    expect(auto.surplus - up.surplus).toBe(5);
    expect(sums(up.transfers).gave["קובי סעדה"]).toBe(50); // החייב לא שילם יותר
  });

  it("חייב רגיל עם «למטה» ← משלם פחות, והשארית לעדן קטנה בהתאם", () => {
    const players = [D("ירין מלאך", 42), W("דן ינקלויץ", 40), Z("עדן גיל")];
    const auto = settleWithPot(players, 1, 0);
    expect(sums(auto.transfers).gave["ירין מלאך"]).toBe(45); // 40 לדן + 5 שארית
    expect(auto.surplus).toBe(5);
    const down = settleWithPot(players, 1, 0, { roundingDirs: { "ירין מלאך": "down" } });
    expect(sums(down.transfers).gave["ירין מלאך"]).toBe(40); // רק לדן
    expect(sums(down.transfers).got["דן ינקלויץ"]).toBe(40); // הזוכה לא נפגע
    expect(down.surplus).toBe(0);
  });

  it("חייב רגיל עם «למעלה» = האוטומטי שלו (משלם 45) — אין שינוי", () => {
    const players = [D("ירין מלאך", 42), W("דן ינקלויץ", 45), Z("עדן גיל")];
    const auto = settleWithPot(players, 1, 0);
    const up = settleWithPot(players, 1, 0, { roundingDirs: { "ירין מלאך": "up" } });
    expect(JSON.stringify(up.transfers)).toBe(JSON.stringify(auto.transfers));
    expect(sums(up.transfers).gave["ירין מלאך"]).toBe(45);
  });

  it("כיוון גובר גם על המועדפים: עדן זוכה עם «למטה» ← מקבל 40 (לא 45)", () => {
    const res = settleWithPot([W("עדן גיל", 42), D("קובי סעדה", 45)], 1, 0, {
      roundingDirs: { "עדן גיל": "down" },
    });
    const direct = res.transfers
      .filter((t) => t.to === "עדן גיל" && !t.residual)
      .reduce((s, t) => s + t.amount, 0);
    expect(direct).toBe(40);
  });

  it("כיוון גובר גם על המועדפים: אורן חייבת עם «למעלה» ← משלמת 45 (לא 40)", () => {
    const res = settleWithPot([D("אורן גיל", 42), W("דן ינקלויץ", 45)], 1, 0, {
      roundingDirs: { "אורן גיל": "up" },
    });
    expect(sums(res.transfers).gave["אורן גיל"]).toBe(45);
    expect(sums(res.transfers).got["דן ינקלויץ"]).toBe(45);
  });

  it("roundBalancesTo5 עם כיוונים — המסלול הידני מתעגל כמו האוטומטי", () => {
    const out = roundBalancesTo5(
      { "ירין מלאך": 42, "קובי סעדה": -42, "עדן גיל": 42 },
      POT_SINK_NAME,
      { "ירין מלאך": "up", "קובי סעדה": "down", "עדן גיל": "down" }
    );
    expect(out["ירין מלאך"]).toBe(45);
    expect(out["קובי סעדה"]).toBe(-40);
    expect(out["עדן גיל"]).toBe(40);
  });
});

describe("חלק ב׳ · המסלול השמור/ידני — שמירה, resolver ושוויון עורך", () => {
  const players = [W("ירין מלאך", 42), D("קובי סעדה", 50), Z("עדן גיל")];
  const opts = { potAmount: 0, potSinkName: POT_SINK_NAME, edenName: "עדן גיל" };
  const savedOf = (roundingDirs) => ({
    basis: settlementBasis(players, 1),
    manualPayments: [],
    preferCreditors: [],
    shortfall: {},
    ...(roundingDirs ? { roundingDirs } : {}),
  });

  it("normalizeRoundingDirs — רק up/down תקינים נשמרים", () => {
    expect(
      normalizeRoundingDirs({ "ירין מלאך": "up", "קובי סעדה": "auto", "דן ינקלויץ": "x", "": "up" })
    ).toEqual({ "ירין מלאך": "up" });
    expect(normalizeRoundingDirs(undefined)).toEqual({});
    expect(normalizeRoundingDirs(null)).toEqual({});
  });

  it("ה־resolver מחיל את הכיוון: ירין מקבל 45 והשארית לעדן 5 (מול 40/10 באוטומטי)", () => {
    const auto = savedSettlement(players, 1, savedOf(null), opts);
    expect(sums(auto.transfers).got["ירין מלאך"]).toBe(40);
    expect(auto.roundingDirs).toEqual({});
    const up = savedSettlement(players, 1, savedOf({ "ירין מלאך": "up" }), opts);
    expect(sums(up.transfers).got["ירין מלאך"]).toBe(45);
    expect(up.roundingDirs).toEqual({ "ירין מלאך": "up" });
    const autoResid = auto.transfers.filter((t) => t.residual).reduce((s, t) => s + t.amount, 0);
    const upResid = up.transfers.filter((t) => t.residual).reduce((s, t) => s + t.amount, 0);
    expect(autoResid).toBe(10);
    expect(upResid).toBe(5);
  });

  it("שוויון עורך↔resolver גם עם כיוונים (editorBalancesWithPot מול savedSettlement)", () => {
    const dirs = { "ירין מלאך": "up", "קובי סעדה": "down" };
    const editor = editorBalancesWithPot(players, 1, 0, POT_SINK_NAME, {
      preferCreditors: [],
      unit5: true,
      roundingDirs: dirs,
    });
    const resolved = savedSettlement(players, 1, savedOf(dirs), opts);
    expect(editor.balances).toEqual(resolved.balances);
    expect(editor.balances["ירין מלאך"]).toBe(45);
    expect(editor.balances["קובי סעדה"]).toBe(-50);
  });

  it("recordManualPayments שומר את הכיוונים מנורמלים ברשומה", () => {
    const rec = recordManualPayments(players, 1, [], {
      preferCreditors: [],
      roundingDirs: { "ירין מלאך": "up", "קובי סעדה": "auto" },
      potAmount: 0,
      potSinkName: POT_SINK_NAME,
      edenName: "עדן גיל",
    });
    expect(rec.roundingDirs).toEqual({ "ירין מלאך": "up" });
  });

  it("saveManualPayments: הכיוונים נשמרים ב־manualSettlement, ושמירה חוזרת זהה היא no-op", () => {
    const session = {
      iso: "2026-10-24",
      cps: 1,
      savings5: true,
      entries: [
        { name: "עדן גיל", amount: 0 },
        { name: "ירין מלאך", amount: 42 },
        { name: "קובי סעדה", amount: -50 },
      ],
    };
    const once = saveManualPayments(session, [], { roundingDirs: { "ירין מלאך": "up" } });
    expect(once).not.toBe(session);
    expect(once.manualSettlement.roundingDirs).toEqual({ "ירין מלאך": "up" });
    expect(paymentPlan(once).problems).toEqual([]);
    const twice = saveManualPayments(once, [], { roundingDirs: { "ירין מלאך": "up" } });
    expect(twice).toBe(once); // שום שינוי — אותה רשומה, בלי קידום גרסה
    const changed = saveManualPayments(once, [], { roundingDirs: {} });
    expect(changed).not.toBe(once);
    expect(changed.manualSettlement.roundingDirs).toEqual({});
  });
});

describe("חלק ב׳ · ממשק העורך — כרטיס כיוון העיגול", () => {
  const PLAYERS = [
    { name: "עדן גיל", buyin: 200, cashout: "500" },
    { name: "אורן גיל", buyin: 250, cashout: "270" },
    { name: "ירין מלאך", buyin: 50, cashout: "620" },
    { name: "קובי סעדה", buyin: 200, cashout: "1000" },
    { name: "דור לירז", buyin: 200, cashout: "0" },
  ];
  const render = (initialRoundingDirs) =>
    renderToString(
      React.createElement(LiveSettlementBuilder, {
        players: PLAYERS,
        cps: 2,
        endedAt: Date.UTC(2026, 11, 5, 22, 48),
        title: "חלוקה 5.12.2026",
        initialPayments: [],
        initialPreferCreditors: [],
        initialRoundingDirs,
        initialShortfall: {},
        potAmount: 83,
        edenName: "עדן גיל",
        unit5Era: true,
        onChange: () => {},
        onClose: () => {},
      })
    );

  it("הכרטיס מוצג עם שלושת המצבים, והסכום הסופי של כל שחקן גלוי", () => {
    const html = render({});
    expect(html).toContain('data-testid="rounding-dirs"');
    expect(html).toContain("כיוון עיגול");
    expect(html).toContain("אוטומטי");
    expect(html).toContain("למעלה");
    expect(html).toContain("למטה");
    expect(html).toMatch(/ירין מלאך[\s\S]{0,1600}יקבל \d+₪/);
    expect(html).toMatch(/דור לירז[\s\S]{0,1600}ישלם \d+₪/);
  });

  it("סימון שמור נטען: בשורת ירין לחוץ דווקא כפתור «למעלה»", () => {
    const rowOf = (html, name) => {
      const card = html.indexOf('data-testid="rounding-dirs"');
      const i = html.indexOf(`aria-label="כיוון עיגול — ${name}"`, card === -1 ? 0 : card);
      if (i === -1) return "";
      const next = html.indexOf('aria-label="כיוון עיגול — ', i + 10);
      return html.slice(i, next === -1 ? i + 1200 : next);
    };
    const autoRow = rowOf(render({}), "ירין מלאך");
    expect(autoRow).toMatch(/data-testid="dir-auto"[^>]*aria-pressed="true"/);
    expect(autoRow).not.toMatch(/data-testid="dir-up"[^>]*aria-pressed="true"/);
    const upRow = rowOf(render({ "ירין מלאך": "up" }), "ירין מלאך");
    expect(upRow).toMatch(/data-testid="dir-up"[^>]*aria-pressed="true"/);
    expect(upRow).not.toMatch(/data-testid="dir-auto"[^>]*aria-pressed="true"/);
  });
});
