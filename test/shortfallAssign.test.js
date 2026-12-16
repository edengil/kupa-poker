/* ============================================================================
   שיוך חוסר ידני (בקשת עדן): במסך ההסדר עדן בוחר אילו זוכים יישאו בחוסר
   ובאיזה סכום כל אחד, במקום החלוקה האוטומטית. המפה נשמרת בשדה הקיים
   manualSettlement.shortfall דרך saveManualPayments (opts.shortfall),
   באותו דפוס של preferCreditors/roundingDirs, וה־resolver צורך אותה
   כמו תמיד. הטסטים נועלים: שיוך יחיד, שיוך מרובה, כיסוי חלקי (שארית
   מחושבת), ניקוי → חזרה לאוטומטי (רגרסיה), ונרמול §8.5 בשמירה.
   ============================================================================ */
import React from "react";
import { renderToString } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";

vi.mock("../lib/postToGroup", () => ({ postToGroup: async () => {} }));

import {
  normalizeShortfallAssign,
  shortfallCoverage,
  sameShortfallAssign,
  parseShortfallAssignInput,
} from "../lib/shortfallAssign.js";
import { saveManualPayments, paymentPlan } from "../lib/paymentTracking.js";
import { savedSettlement, settlementBasis } from "../lib/savedSettlement.js";
import { settlementPlayersFor, settlementTextForSession } from "../lib/nightShare.js";
import { LiveSettlementBuilder } from "../components/poker/LiveSettlementBuilder.jsx";

/* ערב קופה פשוט (cps=1): זוכים רוני 200 + מיכל 100, חייב אבי −250,
   קופה 50 → חוסר = (200+100+50) − 250 = 100. */
const SESSION = {
  id: "sf-night",
  iso: "2026-12-10",
  d: 10,
  mo: 12,
  y: 2026,
  endedAt: Date.parse("2026-12-10T22:00:00+02:00"),
  entries: [
    { name: "רוני", amount: 200 },
    { name: "מיכל", amount: 100 },
    { name: "אבי", amount: -250 },
  ],
  savingsPot: 50,
  savingsPotActual: 50,
};

const savedOf = (session) =>
  savedSettlement(settlementPlayersFor(session), 1, session.manualSettlement, {
    potAmount: 50,
    potDepositAmount: 50,
    potSinkName: "קופת חיסכון",
    edenName: "עדן גיל",
  });

describe("shortfallCoverage — ולידציית כיסוי מול הקוונטיזציה", () => {
  it("מפה ריקה = מצב אוטומטי", () => {
    const c = shortfallCoverage(100, {});
    expect(c.status).toBe("auto");
    expect(c.assigned).toBe(0);
    expect(c.remaining).toBe(100);
    expect(c.complete).toBe(false);
  });

  it("כיסוי מדויק: סכום השיוכים = החוסר", () => {
    const c = shortfallCoverage(100, { "רוני": 60, "מיכל": 40 });
    expect(c).toMatchObject({ target: 100, targetCover: 100, assigned: 100, remaining: 0, excess: 0, status: "exact", complete: true });
  });

  it("כיסוי חלקי: השארית מחושבת נכון", () => {
    const c = shortfallCoverage(100, { "רוני": 60 });
    expect(c).toMatchObject({ assigned: 60, remaining: 40, status: "partial", complete: false });
  });

  it("עודף שיוך מעבר לחוסר מסומן כעודף", () => {
    const c = shortfallCoverage(100, { "רוני": 120 });
    expect(c).toMatchObject({ assigned: 120, remaining: 0, excess: 20, status: "excess" });
  });

  it("חוסר שברי (62.5): היעד הוא ceil5 שלו, וערך שיוך נמדד אחרי ceil5", () => {
    /* המנוע מדווח 62.5 אבל חותך בפועל 65; שיוך 62 נצרך כ־65 (§8.5)
       ולכן הוא כיסוי מדויק — לא חסר של 0.5 ולא עודף. */
    expect(shortfallCoverage(62.5, { "רוני": 65 })).toMatchObject({
      target: 62.5, targetCover: 65, assigned: 65, status: "exact",
    });
    expect(shortfallCoverage(62.5, { "רוני": 62 })).toMatchObject({
      assignedRaw: 62, assigned: 65, status: "exact",
    });
    expect(shortfallCoverage(62.5, { "רוני": 60 })).toMatchObject({
      assigned: 60, remaining: 5, status: "partial",
    });
  });

  it("normalizeShortfallAssign: גוזם שמות, מעגל, וזורק אפסים/שליליים", () => {
    expect(normalizeShortfallAssign({ " רוני ": 60.4, "מיכל": 0, "אבי": -5 })).toEqual({ "רוני": 60 });
    expect(sameShortfallAssign({ "רוני": 60 }, { "רוני": 60 })).toBe(true);
    expect(sameShortfallAssign({ "רוני": 60 }, { "רוני": 55 })).toBe(false);
    expect(sameShortfallAssign({}, null)).toBe(true);
  });
});

describe("saveManualPayments עם opts.shortfall — שיוך נשמר בהסדר", () => {
  it("שיוך לשחקן יחיד: המפה נשמרת, היתרות וההעברות משקפות אותה", () => {
    const next = saveManualPayments(SESSION, [], { shortfall: { "רוני": 100 } });
    expect(next.manualSettlement.shortfall).toEqual({ "רוני": 100 });
    const saved = savedOf(next);
    expect(saved.balances["רוני"]).toBe(100); // 200 − 100 שספג
    expect(saved.balances["מיכל"]).toBe(100); // לא נחתכה כלל
    const plan = paymentPlan(next);
    expect(plan.problems).toEqual([]);
    const got = {};
    for (const t of plan.transfers) got[t.to] = (got[t.to] || 0) + t.amount;
    expect(got["רוני"]).toBe(100);
    expect(got["מיכל"]).toBe(100);
    expect(plan.potTransfer?.amount).toBe(50);
  });

  it("שיוך לכמה שחקנים: כל אחד סופג את הסכום שנקבע לו", () => {
    const next = saveManualPayments(SESSION, [], { shortfall: { "רוני": 60, "מיכל": 40 } });
    expect(next.manualSettlement.shortfall).toEqual({ "רוני": 60, "מיכל": 40 });
    const saved = savedOf(next);
    expect(saved.balances["רוני"]).toBe(140);
    expect(saved.balances["מיכל"]).toBe(60);
    const plan = paymentPlan(next);
    const got = {};
    for (const t of plan.transfers) got[t.to] = (got[t.to] || 0) + t.amount;
    expect(got).toEqual({ "רוני": 140, "מיכל": 60 });
  });

  it("השיוך משתקף בטקסט החלוקה (וואטסאפ)", () => {
    const next = saveManualPayments(SESSION, [], { shortfall: { "רוני": 100 } });
    const text = settlementTextForSession(next, { manager: true });
    expect(text).toMatch(/אבי מעביר 100 לרוני/);
    expect(text).toMatch(/אבי מעביר 100 למיכל/);
  });

  it("כיסוי חלקי: המפה נשמרת כמו שהיא, והשארית ניתנת לחישוב מהכיסוי", () => {
    const next = saveManualPayments(SESSION, [], { shortfall: { "רוני": 60 } });
    expect(next.manualSettlement.shortfall).toEqual({ "רוני": 60 });
    const cov = shortfallCoverage(100, next.manualSettlement.shortfall);
    expect(cov).toMatchObject({ assigned: 60, remaining: 40, status: "partial" });
    /* רוני נחתך בדיוק ב־60 ששויכו לו; שאר החוסר ממשיך בחלוקה האוטומטית
       של המנוע על היתרות שנותרו — לא נעלם בשקט מהיתרות. */
    expect(savedOf(next).balances["רוני"]).toBe(140);
  });

  it("ערך לא־כפול־5 מתנרמל למעלה בשמירה (§8.5): 62 נשמר 65", () => {
    const next = saveManualPayments(SESSION, [], { shortfall: { "רוני": 62 } });
    expect(next.manualSettlement.shortfall).toEqual({ "רוני": 65 });
  });

  it("שמירה חוזרת של אותה מפה היא no-op; שינוי מפה מקדם גרסה", () => {
    const first = saveManualPayments(SESSION, [], {
      shortfall: { "רוני": 100 },
      now: "2026-12-10T21:00:00.000Z",
    });
    expect(first.manualSettlement.settlementVersion).toBe(2);
    const again = saveManualPayments(first, [], {
      shortfall: { "רוני": 100 },
      now: "2026-12-10T21:05:00.000Z",
    });
    expect(again).toBe(first);
    const changed = saveManualPayments(first, [], {
      shortfall: { "רוני": 50, "מיכל": 50 },
      now: "2026-12-10T21:10:00.000Z",
    });
    expect(changed).not.toBe(first);
    expect(changed.manualSettlement.settlementVersion).toBe(3);
    expect(changed.manualSettlement.shortfall).toEqual({ "רוני": 50, "מיכל": 50 });
  });

  it("בלי opts.shortfall המפה הקיימת נשמרת בשמירות אחרות", () => {
    const first = saveManualPayments(SESSION, [], { shortfall: { "רוני": 100 } });
    const later = saveManualPayments(first, [], { preferCreditors: ["מיכל"] });
    expect(later.manualSettlement.shortfall).toEqual({ "רוני": 100 });
    expect(later.manualSettlement.preferCreditors).toEqual(["מיכל"]);
  });

  it("ניקוי השיוך (מפה ריקה) מחזיר את ההתנהגות האוטומטית בדיוק — רגרסיה", () => {
    const auto = saveManualPayments(SESSION, [], {});
    const assigned = saveManualPayments(SESSION, [], { shortfall: { "רוני": 100 } });
    const cleared = saveManualPayments(assigned, [], { shortfall: {} });
    expect(cleared.manualSettlement.shortfall).toBeUndefined();
    expect(paymentPlan(cleared).transfers).toEqual(paymentPlan(auto).transfers);
    expect(paymentPlan(cleared).fingerprint).toBe(paymentPlan(auto).fingerprint);
    /* הערה: מול ערב שמעולם לא נשמר (מסלול plain של ה־resolver) יש פער
       קיים וידוע בין המסלולים (135/65 שם מול 130/65 במסלול השמור) —
       הרגרסיה הננעלת כאן היא מול האוטומטי של אותו מסלול שמירה בדיוק. */
  });
});

describe("רגרסיית QA — שיוך עודף לעולם לא מוחק כסף (חוסם 1)", () => {
  /* סך הגבייה מאבי: העברות־השחקנים + שורת הקופה. החוב הוא 250. */
  const collectedOf = (session) => {
    const plan = paymentPlan(session);
    const fromTransfers = plan.transfers.reduce((s, t) => s + t.amount, 0);
    return { plan, total: fromTransfers + (plan.potTransfer?.amount || 0) };
  };

  it("{רוני: 200} על חוסר 100 → נגבה 250/250, בלי בעיות", () => {
    const next = saveManualPayments(SESSION, [], { shortfall: { "רוני": 200 } });
    const { plan, total } = collectedOf(next);
    expect(plan.problems).toEqual([]);
    expect(total).toBe(250);
    expect(plan.potTransfer?.amount).toBe(50);
    const saved = savedOf(next);
    expect(saved.balances["רוני"]).toBe(100); // נחתך רק החוסר (100), לא כל ה־200
    expect(saved.balances["מיכל"]).toBe(100);
  });

  it("{רוני: 150, מיכל: 150} → נגבה 250/250", () => {
    const next = saveManualPayments(SESSION, [], {
      shortfall: { "רוני": 150, "מיכל": 150 },
    });
    const { plan, total } = collectedOf(next);
    expect(plan.problems).toEqual([]);
    expect(total).toBe(250);
    expect(plan.potTransfer?.amount).toBe(50);
  });

  it("{רוני: 100000} → עדיין נגבה 250/250 (העודף פשוט לא נחתך)", () => {
    const next = saveManualPayments(SESSION, [], { shortfall: { "רוני": 100000 } });
    const { plan, total } = collectedOf(next);
    expect(plan.problems).toEqual([]);
    expect(total).toBe(250);
  });

  it("מפה עודפת שמגיעה ישירות לאחסון (לא דרך העורך) בטוחה בצריכה", () => {
    const stored = {
      ...SESSION,
      manualSettlement: {
        basis: settlementBasis(settlementPlayersFor(SESSION), 1),
        manualPayments: [],
        preferCreditors: [],
        shortfall: { "רוני": 200 },
      },
    };
    const { plan, total } = collectedOf(stored);
    expect(plan.problems).toEqual([]);
    expect(total).toBe(250);
    expect(savedOf(stored).balances["רוני"]).toBe(100);
  });
});

describe("רגרסיית QA — ערכי מפה על לא־זוכה הם אינרטיים לחלוטין (חוסם 2)", () => {
  const DEAD_MAPS = [
    { "אבי": 100 }, // חייב
    { "קופת חיסכון": 100 }, // הכיור
    { "זר לא קיים": 100 }, // שם לא קיים
  ];

  it.each(DEAD_MAPS)("מפה מתה %o דרך השמירה: לא נשמרת, והחלוקה זהה לאוטומטי", (dead) => {
    const auto = saveManualPayments(SESSION, [], {});
    const withDead = saveManualPayments(SESSION, [], { shortfall: dead });
    expect(withDead.manualSettlement.shortfall).toBeUndefined();
    const planDead = paymentPlan(withDead);
    const planAuto = paymentPlan(auto);
    expect(planDead.transfers).toEqual(planAuto.transfers);
    expect(planDead.potTransfer?.amount).toBe(50); // הקופה מקבלת 50/50
    expect(planDead.potUnderfunded).toBeNull();
    expect(planDead.problems).toEqual([]);
  });

  it.each(DEAD_MAPS)("מפה מתה %o שמגיעה ישירות לאחסון: צריכה זהה לאוטומטי בדיוק", (dead) => {
    const auto = saveManualPayments(SESSION, [], {});
    const stored = {
      ...SESSION,
      manualSettlement: {
        basis: settlementBasis(settlementPlayersFor(SESSION), 1),
        manualPayments: [],
        preferCreditors: [],
        shortfall: dead,
      },
    };
    const planDead = paymentPlan(stored);
    const planAuto = paymentPlan(auto);
    expect(planDead.transfers).toEqual(planAuto.transfers);
    expect(planDead.fingerprint).toBe(planAuto.fingerprint);
    expect(planDead.potTransfer?.amount).toBe(50);
    expect(planDead.potUnderfunded).toBeNull();
    expect(savedOf(stored).shortfall).toEqual({});
  });

  it("מפה מעורבת: הערך המת מסונן, החי נשמר ופועל", () => {
    const next = saveManualPayments(SESSION, [], {
      shortfall: { "אבי": 100, "רוני": 100 },
    });
    expect(next.manualSettlement.shortfall).toEqual({ "רוני": 100 });
    expect(savedOf(next).balances["רוני"]).toBe(100);
  });
});

describe("רגרסיית QA — פירוק קלט שיוך (ממצא 3) וסדר מפתחות (ממצא 4)", () => {
  it("parseShortfallAssignInput: עשרוני לא מוכפל ב־10, שלילי נדחה", () => {
    expect(parseShortfallAssignInput("62.5")).toEqual({ ok: true, value: 63 });
    expect(parseShortfallAssignInput("62")).toEqual({ ok: true, value: 62 });
    expect(parseShortfallAssignInput("-50")).toEqual({ ok: false, value: 0 });
    expect(parseShortfallAssignInput("")).toEqual({ ok: true, value: 0 });
    expect(parseShortfallAssignInput("abc")).toEqual({ ok: false, value: 0 });
  });

  it("שמירת אותה מפה בסדר מפתחות הפוך היא no-op (אין קידום גרסה כוזב)", () => {
    const first = saveManualPayments(SESSION, [], {
      shortfall: { "רוני": 60, "מיכל": 40 },
      now: "2026-12-10T21:00:00.000Z",
    });
    const reversed = saveManualPayments(first, [], {
      shortfall: { "מיכל": 40, "רוני": 60 },
      now: "2026-12-10T21:05:00.000Z",
    });
    expect(reversed).toBe(first);
  });
});

describe("ShortfallAssignPicker בעורך — תצוגה", () => {
  /* ערב 5.12.2026 (אותו פיקסצ׳ר כמו manualEditorParity): קופה 83, חוסר 48 */
  const PLAYERS = [
    { name: "עדן גיל", buyin: 200, cashout: "500" },
    { name: "אורן גיל", buyin: 250, cashout: "270" },
    { name: "דוד בני גיל", buyin: 350, cashout: "240" },
    { name: "איציק תפילין", buyin: 100, cashout: "600" },
    { name: "ירין מלאך", buyin: 50, cashout: "620" },
    { name: "קובי סעדה", buyin: 200, cashout: "1000" },
    { name: "דן ינקלויץ", buyin: 150, cashout: "0" },
    { name: "דור לירז", buyin: 200, cashout: "0" },
    { name: "עדן לירז", buyin: 150, cashout: "0" },
  ];
  /* SSR של React מפצל טקסט/מספר בתגיות תגובה — מנרמלים לפני הבדיקות */
  const plain = (html) => html.replace(/<!-- -->/g, "");
  const render = (extra = {}) =>
    plain(renderToString(
      React.createElement(LiveSettlementBuilder, {
        players: PLAYERS,
        cps: 2,
        endedAt: Date.UTC(2026, 11, 5, 22, 48),
        title: "חלוקה 5.12.2026",
        initialPayments: [],
        initialPreferCreditors: [],
        initialRoundingDirs: {},
        initialShortfall: {},
        potAmount: 83,
        edenName: "עדן גיל",
        unit5Era: true,
        onChange: () => {},
        onClose: () => {},
        ...extra,
      })
    ));

  it("מציג את סכום החוסר הכולל בולט ואת מצב האוטומטי בלי שיוך", () => {
    const html = render();
    expect(html).toContain('data-testid="shortfall-assign"');
    expect(html).toContain("חוסר כולל: 48₪");
    expect(html).toContain("מצב אוטומטי");
    expect(html).not.toContain('data-testid="shortfall-assign-clear"');
  });

  it("כיסוי חלקי מציג שארית ברורה; כיסוי מדויק מציג אישור וכפתור ניקוי", () => {
    const partial = render({ initialShortfall: { "קובי סעדה": 20 } });
    expect(partial).toContain("נותרו 30₪");
    expect(partial).toContain('data-testid="shortfall-assign-clear"');
    const exact = render({ initialShortfall: { "קובי סעדה": 50 } });
    expect(exact).toContain("מכסה את החוסר במלואו");
  });

  it("אזהרת העודף אומרת את האמת: העודף מעבר לחוסר לא ייחתך", () => {
    const html = render({ initialShortfall: { "קובי סעדה": 100 } });
    expect(html).toContain("העודף מעבר לחוסר לא ייחתך");
    expect(html).not.toContain("לא ייחתך מעבר לזכאות");
  });

  it("בלגאסי (בלי עידן־קופה) ה־UI מוסתר במפורש", () => {
    const html = render({ unit5Era: false });
    expect(html).not.toContain('data-testid="shortfall-assign"');
  });
});
