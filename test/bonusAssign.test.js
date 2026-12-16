/* ============================================================================
   תוספות־עדן ידניות בחלוקה (בקשת עדן): בזמן החלוקה עדן מוסיף סכום לשחקן
   מכיסו — חלקו קטן בדיוק בסך התוספות וכל יעד גדל בסכומו, בלי יצירת
   כסף ובלי כסף שנעלם. המפה נשמרת ב־manualSettlement.bonuses דרך
   saveManualPayments (opts.bonuses), באותו דפוס של מפת החוסר.
   הטסטים נועלים: תוספת בודדת, כמה תוספות, תוספת לחייב, חסימת מעבר־
   לזמין (בשמירה ובצריכה ישירה), אפס תוספות = זהות מלאה לאוטומטי,
   שמירה/טעינה וקידום גרסה רק על שינוי אמיתי, ורגרסיה על שיוך החוסר.
   ============================================================================ */
import React from "react";
import { renderToString } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";

vi.mock("../lib/postToGroup", () => ({ postToGroup: async () => {} }));

import {
  normalizeBonuses,
  sameBonuses,
  parseBonusInput,
  roundBonusesUp5,
  bonusStatus,
  applyBonuses,
} from "../lib/bonusAssign.js";
import { saveManualPayments, paymentPlan } from "../lib/paymentTracking.js";
import { savedSettlement, settlementBasis } from "../lib/savedSettlement.js";
import { settlementPlayersFor, settlementTextForSession } from "../lib/nightShare.js";
import { LiveSettlementBuilder } from "../components/poker/LiveSettlementBuilder.jsx";

/* ערב קופה מאוזן (cps=1): עדן +300, רוני +100, אבי −450, קופה 50.
   תביעות 450 = חובות 450 → אין חוסר; הזמין לעדן הוא 300. */
const SESSION = {
  id: "bonus-night",
  iso: "2026-12-10",
  d: 10,
  mo: 12,
  y: 2026,
  endedAt: Date.parse("2026-12-10T22:00:00+02:00"),
  entries: [
    { name: "עדן גיל", amount: 300 },
    { name: "רוני", amount: 100 },
    { name: "אבי", amount: -450 },
  ],
  savingsPot: 50,
  savingsPotActual: 50,
};

/* ערב עם חוסר 100: עדן +200, רוני +200, מיכל +100, אבי −450, קופה 50. */
const SHORTFALL_SESSION = {
  id: "bonus-shortfall-night",
  iso: "2026-12-10",
  d: 10,
  mo: 12,
  y: 2026,
  endedAt: Date.parse("2026-12-10T22:00:00+02:00"),
  entries: [
    { name: "עדן גיל", amount: 200 },
    { name: "רוני", amount: 200 },
    { name: "מיכל", amount: 100 },
    { name: "אבי", amount: -450 },
  ],
  savingsPot: 50,
  savingsPotActual: 50,
};

const savedOf = (session, pot = 50) =>
  savedSettlement(settlementPlayersFor(session), 1, session.manualSettlement, {
    potAmount: pot,
    potDepositAmount: pot,
    potSinkName: "קופת חיסכון",
    edenName: "עדן גיל",
  });

const gotOf = (session) => {
  const plan = paymentPlan(session);
  const got = {};
  for (const t of plan.transfers) got[t.to] = (got[t.to] || 0) + t.amount;
  return { plan, got };
};

describe("bonusStatus/applyBonuses — חשבונאות הליבה", () => {
  const BAL = { "עדן גיל": 300, "רוני": 100, "אבי": -450, "קופת חיסכון": 50 };

  it("מפה ריקה תקינה וסכום היתרות נשמר בהחלה", () => {
    expect(bonusStatus(BAL, {}, "עדן גיל", "קופת חיסכון")).toMatchObject({ ok: true, total: 0, available: 300 });
    const out = applyBonuses(BAL, { "רוני": 50, "אבי": 30 }, "עדן גיל", "קופת חיסכון");
    expect(out).toEqual({ "עדן גיל": 220, "רוני": 150, "אבי": -420, "קופת חיסכון": 50 });
    const sum = (o) => Object.values(o).reduce((s, v) => s + v, 0);
    expect(sum(out)).toBe(sum(BAL));
  });

  it("תוספת מעבר לזמין נחסמת במפורש — לא נחתכת ולא מייצרת יתרה שלילית", () => {
    const st = bonusStatus(BAL, { "רוני": 350 }, "עדן גיל", "קופת חיסכון");
    expect(st.ok).toBe(false);
    expect(st.error).toMatch(/גדול ממה שזמין/);
    expect(() => applyBonuses(BAL, { "רוני": 350 }, "עדן גיל", "קופת חיסכון")).toThrow(/גדול ממה שזמין/);
  });

  it("עדן חייב = זמין 0, וכל תוספת נחסמת; עדן לא בערב = חסימה מפורשת", () => {
    const debtor = { ...BAL, "עדן גיל": -100 };
    expect(bonusStatus(debtor, { "רוני": 10 }, "עדן גיל", "קופת חיסכון").ok).toBe(false);
    const noEden = { "רוני": 100, "אבי": -100 };
    const st = bonusStatus(noEden, { "רוני": 10 }, "עדן גיל", "קופת חיסכון");
    expect(st.ok).toBe(false);
    expect(st.error).toMatch(/לא נמצא/);
  });

  it("ערכים מתים אינרטיים: יעד לא קיים, הכיור, ועדן עצמו", () => {
    const st = bonusStatus(
      BAL,
      { "זר לא קיים": 50, "קופת חיסכון": 50, "עדן גיל": 50 },
      "עדן גיל",
      "קופת חיסכון"
    );
    expect(st).toMatchObject({ ok: true, total: 0, map: {} });
    expect(applyBonuses(BAL, { "זר לא קיים": 50 }, "עדן גיל", "קופת חיסכון")).toEqual(BAL);
  });

  it("normalize/parse/round: נרמול, פירוק sane ועיגול §8.5", () => {
    expect(normalizeBonuses({ " רוני ": 60.4, "אבי": 0, "מיכל": -5 })).toEqual({ "רוני": 60 });
    expect(sameBonuses({ "רוני": 60 }, { "רוני": 60 })).toBe(true);
    expect(sameBonuses({ "רוני": 60 }, { "רוני": 55 })).toBe(false);
    expect(sameBonuses({}, null)).toBe(true);
    expect(parseBonusInput("62.5")).toEqual({ ok: true, value: 63 });
    expect(parseBonusInput("-50")).toEqual({ ok: false, value: 0 });
    expect(parseBonusInput("")).toEqual({ ok: true, value: 0 });
    expect(roundBonusesUp5({ "רוני": 13 }).map).toEqual({ "רוני": 15 });
    expect(roundBonusesUp5({ "רוני": 15 }).map).toEqual({ "רוני": 15 });
  });
});

describe("saveManualPayments עם opts.bonuses — תוספות נשמרות בהסדר", () => {
  it("תוספת בודדת: עדן קטן בדיוק בסכום, היעד גדל, והגבייה נשארת מלאה", () => {
    const next = saveManualPayments(SESSION, [], { bonuses: { "רוני": 50 } });
    expect(next.manualSettlement.bonuses).toEqual({ "רוני": 50 });
    const saved = savedOf(next);
    expect(saved.balances["עדן גיל"]).toBe(250);
    expect(saved.balances["רוני"]).toBe(150);
    expect(saved.bonusesTotal).toBe(50);
    const { plan, got } = gotOf(next);
    expect(plan.problems).toEqual([]);
    expect(got["רוני"]).toBe(150);
    expect(got["עדן גיל"]).toBe(250);
    expect(plan.potTransfer?.amount).toBe(50);
    const collected = plan.transfers.reduce((s, t) => s + t.amount, 0) + (plan.potTransfer?.amount || 0);
    expect(collected).toBe(450); // מלוא חובו של אבי — שום כסף לא נוצר ולא נעלם
  });

  it("כמה תוספות: כל יעד גדל בסכומו ועדן קטן בסך", () => {
    const next = saveManualPayments(SESSION, [], { bonuses: { "רוני": 40, "אבי": 60 } });
    expect(next.manualSettlement.bonuses).toEqual({ "רוני": 40, "אבי": 60 });
    const saved = savedOf(next);
    expect(saved.balances["עדן גיל"]).toBe(200);
    expect(saved.balances["רוני"]).toBe(140);
    expect(saved.balances["אבי"]).toBe(-390); // חובו קטן ב־60 שעדן מימן
    const { plan, got } = gotOf(next);
    expect(plan.problems).toEqual([]);
    expect(got["רוני"]).toBe(140);
    expect(got["עדן גיל"]).toBe(200);
    const collected = plan.transfers.reduce((s, t) => s + t.amount, 0) + (plan.potTransfer?.amount || 0);
    expect(collected).toBe(390); // אבי משלם רק את חובו שאחרי התוספת
  });

  it("התוספת משתקפת בטקסט החלוקה (וואטסאפ)", () => {
    const next = saveManualPayments(SESSION, [], { bonuses: { "רוני": 50 } });
    const text = settlementTextForSession(next, { manager: true });
    expect(text).toMatch(/אבי מעביר 150 לרוני/);
    expect(text).toMatch(/אבי מעביר 250 לעדן גיל/);
  });

  it("ערך לא־כפול־5 מתנרמל למעלה בשמירה (§8.5): 13 נשמר 15 וממומן ב־15", () => {
    const next = saveManualPayments(SESSION, [], { bonuses: { "רוני": 13 } });
    expect(next.manualSettlement.bonuses).toEqual({ "רוני": 15 });
    const saved = savedOf(next);
    expect(saved.balances["עדן גיל"]).toBe(285);
    expect(saved.balances["רוני"]).toBe(115);
  });

  it("תוספת מעבר לזמין חוסמת את השמירה בשגיאה ברורה — והערב לא משתנה", () => {
    expect(() => saveManualPayments(SESSION, [], { bonuses: { "רוני": 350 } })).toThrow(/גדול ממה שזמין/);
    expect(() =>
      saveManualPayments(SESSION, [], { bonuses: { "רוני": 250, "אבי": 100 } })
    ).toThrow(/גדול ממה שזמין/);
    expect(SESSION.manualSettlement).toBeUndefined();
  });

  it("אפס תוספות = זהות מלאה לאוטומטי, ושום שדה לא נכתב", () => {
    const auto = saveManualPayments(SESSION, [], {});
    const empty = saveManualPayments(SESSION, [], { bonuses: {} });
    expect(empty.manualSettlement.bonuses).toBeUndefined();
    expect(paymentPlan(empty).transfers).toEqual(paymentPlan(auto).transfers);
    expect(paymentPlan(empty).fingerprint).toBe(paymentPlan(auto).fingerprint);
    /* פלט ה־resolver בלי תוספות לא נושא את השדות כלל — זהות צורה
       מלאה מול הקודם (נעילת golden של eraOpsMatrix). */
    const saved = savedOf(SESSION);
    expect("bonuses" in saved).toBe(false);
    expect("bonusesTotal" in saved).toBe(false);
    expect("bonusError" in saved).toBe(false);
  });

  it("שמירה חוזרת של אותה מפה היא no-op; שינוי מפה מקדם גרסה", () => {
    const first = saveManualPayments(SESSION, [], {
      bonuses: { "רוני": 50, "אבי": 30 },
      now: "2026-12-10T21:00:00.000Z",
    });
    expect(first.manualSettlement.settlementVersion).toBe(2);
    const again = saveManualPayments(first, [], {
      bonuses: { "אבי": 30, "רוני": 50 },
      now: "2026-12-10T21:05:00.000Z",
    });
    expect(again).toBe(first);
    const changed = saveManualPayments(first, [], {
      bonuses: { "רוני": 80 },
      now: "2026-12-10T21:10:00.000Z",
    });
    expect(changed).not.toBe(first);
    expect(changed.manualSettlement.settlementVersion).toBe(3);
    expect(changed.manualSettlement.bonuses).toEqual({ "רוני": 80 });
  });

  it("בלי opts.bonuses המפה הקיימת נשמרת בשמירות אחרות; ניקוי מחזיר לאוטומטי", () => {
    const first = saveManualPayments(SESSION, [], { bonuses: { "רוני": 50 } });
    const later = saveManualPayments(first, [], { preferCreditors: ["רוני"] });
    expect(later.manualSettlement.bonuses).toEqual({ "רוני": 50 });
    const cleared = saveManualPayments(first, [], { bonuses: {} });
    expect(cleared.manualSettlement.bonuses).toBeUndefined();
    const auto = saveManualPayments(SESSION, [], {});
    expect(paymentPlan(cleared).transfers).toEqual(paymentPlan(auto).transfers);
    expect(paymentPlan(cleared).fingerprint).toBe(paymentPlan(auto).fingerprint);
  });
});

describe("צריכה ישירה מהאחסון — מפה לא־ממומנת לא מוחלת ומסומנת, לא נחתכת", () => {
  const storedWith = (bonuses) => ({
    ...SESSION,
    manualSettlement: {
      basis: settlementBasis(settlementPlayersFor(SESSION), 1),
      manualPayments: [],
      preferCreditors: [],
      bonuses,
    },
  });

  it("מפה מעבר לזמין: bonusError מפורש והתוכנית זהה לאוטומטי בדיוק", () => {
    const stored = storedWith({ "רוני": 500 });
    const saved = savedOf(stored);
    expect(saved.bonusError?.message).toMatch(/גדול ממה שזמין/);
    expect(saved.bonusesTotal).toBe(0);
    expect(saved.balances["עדן גיל"]).toBe(300); // לא יתרה שלילית ולא חיתוך חלקי
    const auto = saveManualPayments(SESSION, [], {});
    expect(paymentPlan(stored).transfers).toEqual(paymentPlan(auto).transfers);
    expect(paymentPlan(stored).fingerprint).toBe(paymentPlan(auto).fingerprint);
  });

  it("מפה מתה מהאחסון: אינרטית, בלי שגיאה ובלי שינוי בתוכנית", () => {
    const stored = storedWith({ "זר לא קיים": 50, "קופת חיסכון": 50, "עדן גיל": 50 });
    const saved = savedOf(stored);
    expect(saved.bonusError).toBeUndefined();
    expect(saved.bonuses ?? {}).toEqual({});
    const auto = saveManualPayments(SESSION, [], {});
    expect(paymentPlan(stored).fingerprint).toBe(paymentPlan(auto).fingerprint);
  });
});

describe("רגרסיית QA — שמות־רפאים (prototype) הם ערכים מתים", () => {
  const GHOSTS = ["constructor", "toString", "hasOwnProperty", "valueOf"];

  it.each(GHOSTS)("שם־רפאים %s דרך השמירה: לא נשמר, והחלוקה זהה לאוטומטי", (ghost) => {
    const auto = saveManualPayments(SESSION, [], {});
    const withGhost = saveManualPayments(SESSION, [], { bonuses: { [ghost]: 50 } });
    expect(withGhost.manualSettlement.bonuses).toBeUndefined();
    expect(paymentPlan(withGhost).transfers).toEqual(paymentPlan(auto).transfers);
    expect(paymentPlan(withGhost).fingerprint).toBe(paymentPlan(auto).fingerprint);
    expect(paymentPlan(withGhost).problems).toEqual([]);
  });

  it.each(GHOSTS)("שם־רפאים %s מהאחסון ישירות: אינרטי, בלי העברה לרפאים", (ghost) => {
    const stored = {
      ...SESSION,
      manualSettlement: {
        basis: settlementBasis(settlementPlayersFor(SESSION), 1),
        manualPayments: [],
        preferCreditors: [],
        bonuses: { [ghost]: 50 },
      },
    };
    const saved = savedOf(stored);
    expect(saved.bonuses ?? {}).toEqual({});
    expect(saved.bonusesTotal ?? 0).toBe(0);
    expect(saved.bonusError).toBeUndefined();
    const auto = saveManualPayments(SESSION, [], {});
    expect(paymentPlan(stored).fingerprint).toBe(paymentPlan(auto).fingerprint);
    expect(paymentPlan(stored).transfers.some((t) => t.to === ghost)).toBe(false);
  });
});

describe("רגרסיית QA — כשל תשלום ידני לא מפיל את התוספות ולא משקר בדיווח", () => {
  it("manualError + תוספת תקינה: התוספת נשארת מוחלת ו־bonusesTotal אמת", () => {
    const stored = {
      ...SESSION,
      manualSettlement: {
        basis: settlementBasis(settlementPlayersFor(SESSION), 1),
        manualPayments: [{ from: "אבי", to: "רוני", amount: 9999 }],
        preferCreditors: [],
        bonuses: { "רוני": 50 },
      },
    };
    const saved = savedOf(stored);
    expect(saved.manualError).toBeTruthy();
    expect(saved.balances["עדן גיל"]).toBe(250);
    expect(saved.balances["רוני"]).toBe(150);
    expect(saved.bonusesTotal).toBe(50);
  });
});

describe("רגרסיית QA — bonusError נראה גם ב־paymentPlan.problems", () => {
  it("מפה מעבר לזמין מהאחסון: בעיה מפורשת למנהל, לא חלוקה נקייה", () => {
    const stored = {
      ...SESSION,
      manualSettlement: {
        basis: settlementBasis(settlementPlayersFor(SESSION), 1),
        manualPayments: [],
        preferCreditors: [],
        bonuses: { "רוני": 500 },
      },
    };
    const plan = paymentPlan(stored);
    expect(plan.problems.some((p) => p.includes("תוספות־עדן לא הוחלו"))).toBe(true);
  });
});

describe("רגרסיית QA — שמירה לא־קשורה לא נחסמת על מפה ישנה שהפכה ללא־ממומנת", () => {
  const storedOver = () => ({
    ...SESSION,
    manualSettlement: {
      basis: settlementBasis(settlementPlayersFor(SESSION), 1),
      manualPayments: [],
      preferCreditors: [],
      bonuses: { "רוני": 500 },
    },
  });

  it("שמירת preferCreditors בלבד עוברת, והמפה נשמרת כמות שהיא עם הדגל", () => {
    const stored = storedOver();
    const next = saveManualPayments(stored, [], { preferCreditors: ["רוני"] });
    expect(next.manualSettlement.preferCreditors).toEqual(["רוני"]);
    expect(next.manualSettlement.bonuses).toEqual({ "רוני": 500 });
    expect(savedOf(next).bonusError).toBeTruthy();
  });

  it("שינוי המפה עצמה לערך עדיין־לא־ממומן עדיין חוסם בשגיאה", () => {
    expect(() =>
      saveManualPayments(storedOver(), [], { bonuses: { "רוני": 400 } })
    ).toThrow(/גדול ממה שזמין/);
  });

  it("תשלומים ידניים נבדקים מול יתרות שאחרי התוספות — כמו ה־resolver", () => {
    /* שני חייבים: אבי −250, דן −200; רוני +100, עדן +300, קופה 50.
       בונוס 200 לאבי מקטין את חובו ל־50. תשלום ידני של 100 ממנו לרוני
       (זכאותה 100) עובר את בדיקת החוב מול היתרה שלפני התוספת (250)
       אבל חייב להיחסם מול היתרה שאחריה (50) — כבר בשמירה, לא ליפול
       אחר כך ב־resolver כ־manualError. */
    const TWO_DEBTORS = {
      ...SESSION,
      id: "bonus-two-debtors",
      entries: [
        { name: "עדן גיל", amount: 300 },
        { name: "רוני", amount: 100 },
        { name: "אבי", amount: -250 },
        { name: "דן", amount: -200 },
      ],
    };
    expect(() =>
      saveManualPayments(TWO_DEBTORS, [{ from: "אבי", to: "רוני", amount: 100 }], {
        bonuses: { "אבי": 200 },
      })
    ).toThrow(/הסכום גדול מהחוב של אבי/);
    const ok = saveManualPayments(TWO_DEBTORS, [{ from: "אבי", to: "רוני", amount: 50 }], {
      bonuses: { "אבי": 200 },
    });
    expect(savedOf(ok).manualError).toBeUndefined();
    expect(savedOf(ok).balances["אבי"]).toBe(0);
  });
});

describe("רגרסיה — תוספות על גבי שיוך חוסר (הסבב הקודם)", () => {
  it("הזמין נמדד אחרי חיתוך החוסר, והתוספת מוחלת על היתרות המקוצצות", () => {
    const next = saveManualPayments(SHORTFALL_SESSION, [], {
      shortfall: { "רוני": 100 },
      bonuses: { "מיכל": 40 },
    });
    expect(next.manualSettlement.shortfall).toEqual({ "רוני": 100 });
    expect(next.manualSettlement.bonuses).toEqual({ "מיכל": 40 });
    const saved = savedOf(next);
    expect(saved.balances["רוני"]).toBe(100); // ספג את כל החוסר
    expect(saved.balances["עדן גיל"]).toBe(160); // 200 − 40 תוספת
    expect(saved.balances["מיכל"]).toBe(140); // 100 + 40
    const { plan } = gotOf(next);
    expect(plan.problems).toEqual([]);
  });

  it("תוספת מעבר לזמין שאחרי החיתוך נחסמת גם עם מפת חוסר פעילה", () => {
    expect(() =>
      saveManualPayments(SHORTFALL_SESSION, [], {
        shortfall: { "רוני": 100 },
        bonuses: { "מיכל": 250 },
      })
    ).toThrow(/גדול ממה שזמין/);
  });
});

describe("BonusAssignPicker בעורך — תצוגה", () => {
  /* אותו פיקסצ׳ר כמו טסטי שיוך החוסר (ערב 5.12.2026, קופה 83, חוסר 48) */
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
        initialBonuses: {},
        potAmount: 83,
        edenName: "עדן גיל",
        unit5Era: true,
        onChange: () => {},
        onClose: () => {},
        ...extra,
      })
    ));

  it("מוצג בעידן־הקופה עם שורת הזמין ומצב «אין תוספות»", () => {
    const html = render();
    expect(html).toContain('data-testid="bonus-assign"');
    expect(html).toContain("תוספת משלך לשחקן");
    expect(html).toContain("זמין לך מהחלוקה");
    expect(html).toContain("אין תוספות");
    expect(html).not.toContain('data-testid="bonus-assign-clear"');
    /* עדן עצמו והקופה אינם יעדי תוספת */
    expect(html).not.toContain('data-testid="bonus-עדן גיל"');
    expect(html).not.toContain('data-testid="bonus-קופת חיסכון"');
    expect(html).toContain('data-testid="bonus-קובי סעדה"');
  });

  it("עם תוספת שמורה: סך התוספות וכפתור הניקוי מוצגים", () => {
    const html = render({ initialBonuses: { "קובי סעדה": 10 } });
    expect(html).toContain('data-testid="bonus-assign-clear"');
    expect(html).toContain("סך התוספות: 10₪");
  });

  it("בלגאסי ה־UI מוסתר במפורש, וכך גם כשעדן לא בערב", () => {
    expect(render({ unit5Era: false })).not.toContain('data-testid="bonus-assign"');
    expect(render({ edenName: "מישהו אחר" })).not.toContain('data-testid="bonus-assign"');
  });
});
