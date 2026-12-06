/* ============================================================================
   איחוד מודל הקופה §8 — הכרעת עדן 6.12.2026 (12:28, אפשרות ב׳):
   החוסר מחושב מול הקופה הרשומה המלאה בכל המסלולים; החיתוך הכולל
   מקוונטט למעלה לחמישייה; כל השברים (שבר־הקופה + שבר־הקוונטיזציה)
   מצטברים לשארית של עדן. מספרי היעד על 5.12.2026: חוסר מדווח 47.5 ·
   חיתוך כולל 50 · הפקדת קופה 80 · צפוי עדן 55 · יתרת קופה 80.
   הקפאות/מפות שמורות שומרות את ערכיהן; הקפאות חדשות נכתבות במודל החדש.
   ============================================================================ */
import { describe, it, expect } from "vitest";
import {
  resolveSettlement,
  potPlanFor,
  potDepositFor,
  autoShortfallMapForPot,
} from "../lib/nightShare.js";
import { potOverview, withFrozenPot } from "../lib/paymentTracking.js";
import { recordManualPayments, settlementBasis } from "../lib/savedSettlement.js";
import { playersFromSession } from "../lib/nightShare.js";
import { POT_SINK_NAME } from "../lib/manualSettlement.js";

const ENTRIES_512 = [
  { name: "עדן גיל", amount: 50 },
  { name: "אורן גיל", amount: -115 },
  { name: "דוד בני גיל", amount: -230 },
  { name: "איציק תפילין", amount: 200 },
  { name: "ירין מלאך", amount: 260 },
  { name: "קובי סעדה", amount: 300 },
  { name: "דן ינקלויץ", amount: -150 },
  { name: "דור לירז", amount: -200 },
  { name: "עדן לירז", amount: -150 },
];
const NIGHT_512 = {
  id: "unify-20261205",
  iso: "2026-12-05",
  entries: ENTRIES_512,
  savingsPot: 82.5,
  savingsPotActual: 80,
};
const basis512 = settlementBasis(playersFromSession(NIGHT_512), 1);
const expectedMap = (r) => Object.fromEntries((r.expected || []).map((e) => [e.name, e.net]));
const potLeg = (r) => (r.transfers || []).filter((t) => t.pot).reduce((s, t) => s + t.amount, 0);

describe("מספרי היעד של 5.12 — שני המסלולים, תוצאה זהה", () => {
  it("אוטומטי: חוסר 47.5, חיתוך 50, הפקדה 80, עדן 55", () => {
    const r = resolveSettlement(NIGHT_512);
    expect(r.mode).toBe("pot");
    expect(r.shortfall).toBe(47.5);
    expect(r.result.potFraction).toBe(2.5);
    expect(r.result.potFunded).toBe(80);
    expect(potLeg(r)).toBe(80);
    const m = expectedMap(r);
    expect(m["עדן גיל"]).toBe(55);
    expect(m["איציק תפילין"] + m["ירין מלאך"] + m["קובי סעדה"]).toBe(710); // 760 − 50
    expect(potPlanFor(NIGHT_512)).toBe(82.5);
    expect(potDepositFor(NIGHT_512)).toBe(80);
  });

  it("ידני (חלוקה שמורה בלי מפה): אותם מספרים בדיוק כמו האוטומטי", () => {
    const manual = {
      ...NIGHT_512,
      manualSettlement: { basis: basis512, manualPayments: [], preferCreditors: [], settlementVersion: 2 },
    };
    const auto = resolveSettlement(NIGHT_512);
    const man = resolveSettlement(manual);
    expect(man.mode).toBe("manual");
    expect(expectedMap(man)).toEqual(expectedMap(auto));
    expect(potLeg(man)).toBe(80);
    expect(man.saved.potFraction).toBe(2.5);
  });

  it("צורת הייצור של ערב עם בפועל ערוך (מפה מוקפאת מהרשום + frozenActual): אותם מספרים", () => {
    const map = autoShortfallMapForPot(NIGHT_512, 82.5);
    expect(Object.values(map).reduce((s, v) => s + v, 0)).toBe(50);
    const frozen = {
      ...NIGHT_512,
      manualSettlement: {
        basis: basis512,
        manualPayments: [],
        preferCreditors: [],
        shortfall: map,
        frozenActual: 80,
        frozenAuto: true,
        settlementVersion: 2,
      },
    };
    const r = resolveSettlement(frozen);
    const m = expectedMap(r);
    expect(m["עדן גיל"]).toBe(55);
    expect(m["איציק תפילין"] + m["ירין מלאך"] + m["קובי סעדה"]).toBe(710);
    expect(potLeg(r)).toBe(80);
  });

  it("יתרת הקופה נשארת מהמופקד בלבד: 80, לא 82.5 ולא 85", () => {
    const o = potOverview({ sessions: [NIGHT_512] });
    expect(o.balance).toBe(80);
    expect(o.totalRecorded).toBe(82.5);
    expect(o.totalActual).toBe(80);
  });
});

describe("ליל עודף וליל בלי שבר — אין שינוי מול המודל הקודם", () => {
  it("עודף: הקופה 80, העודף כולו לעדן (100), גם בידני", () => {
    const surplus = {
      iso: "2026-11-20",
      entries: [
        { name: "עדן גיל", amount: 50 },
        { name: "קובי סעדה", amount: 100 },
        { name: "דוד בני גיל", amount: -280 },
      ],
      savingsPot: 82.5,
      savingsPotActual: 80,
    };
    const auto = resolveSettlement(surplus);
    expect(auto.result.potFunded).toBe(80);
    expect(expectedMap(auto)["עדן גיל"]).toBe(100);
    const manual = {
      ...surplus,
      manualSettlement: {
        basis: settlementBasis(playersFromSession(surplus), 1),
        manualPayments: [],
        preferCreditors: [],
        settlementVersion: 2,
      },
    };
    const man = resolveSettlement(manual);
    expect(expectedMap(man)["עדן גיל"]).toBe(100);
    expect(potLeg(man)).toBe(80);
  });

  it("בלי שבר (קופה 80, כפולת־5): חוסר 45, עדן 50, שבר 0 — כמו קודם", () => {
    const night = { ...NIGHT_512, savingsPot: 80, savingsPotActual: 80 };
    const r = resolveSettlement(night);
    expect(r.shortfall).toBe(45);
    expect(r.result.potFraction).toBe(0);
    expect(r.result.potFunded).toBe(80);
    const m = expectedMap(r);
    expect(m["עדן גיל"]).toBe(50);
    expect(m["איציק תפילין"] + m["ירין מלאך"] + m["קובי סעדה"]).toBe(715);
  });
});

describe("פינת־נפילה — עדן הזוכה היחיד בחוסר (סופג אחרון, הכלל הקנוני)", () => {
  it("הכסף זהה לטסט הנעול ב־roundingFive (מקבל 260, רגל 90); רק החוסר המדווח הוא מול הרשום (43)", () => {
    const night = {
      iso: "2026-11-15",
      entries: [
        { name: "עדן גיל", amount: 300 },
        { name: "דוד בני גיל", amount: -200 },
        { name: "דן ינקלויץ", amount: -150 },
      ],
      savingsPot: 93,
      savingsPotActual: 90,
    };
    const r = resolveSettlement(night);
    expect(r.shortfall).toBe(43);
    expect(expectedMap(r)["עדן גיל"]).toBe(260);
    expect(potLeg(r)).toBe(90);
  });
});

describe("הקפאות — ישנות נשמרות, חדשות במודל החדש", () => {
  it("frozenPot קיים (80) גובר על הרשום בהזנה, והפתרון זהה למה שהיה לפני האיחוד — אין חישוב מחדש בדיעבד", () => {
    /* ההזנה נשלטת מההקפאה (potPlanFor=80). במסלול הידני־בלי־מפה התוצאה
       ממילא התלכדה גם לפני האיחוד (יתרות העורך הן floor5 של ההזנה —
       80 בשני המקרים — וקוונטיזציית המנוע סופגת את ההפרש לשארית של
       עדן): עדן 55, זוכים 710, רגל 80 — בדיוק כמו בלי הקפאה, ובדיוק
       כמו שהערב הזה נפתר על main שלפני השינוי. */
    const frozen = {
      ...NIGHT_512,
      manualSettlement: {
        basis: basis512,
        manualPayments: [],
        preferCreditors: [],
        frozenPot: 80,
        settlementVersion: 2,
      },
    };
    expect(potPlanFor(frozen)).toBe(80);
    const r = resolveSettlement(frozen);
    expect(expectedMap(r)["עדן גיל"]).toBe(55);
    expect(potLeg(r)).toBe(80);
  });

  it("הקפאה חדשה (withFrozenPot) נכתבת עם הרשום (82.5)", () => {
    const next = {
      ...NIGHT_512,
      manualSettlement: { basis: basis512, manualPayments: [], preferCreditors: [], settlementVersion: 2 },
    };
    const out = withFrozenPot(NIGHT_512, next);
    expect(out.manualSettlement.frozenPot).toBe(82.5);
    /* ההקפאה הופכת את הערב לידני — שדה ה־shortfall שם הוא המפה; הכסף
       הוא שמוכיח את המודל: עדן 55 ורגל 80, זהה לאוטומטי. */
    const r = resolveSettlement(out);
    expect(r.mode).toBe("manual");
    expect(expectedMap(r)["עדן גיל"]).toBe(55);
    expect(potLeg(r)).toBe(80);
  });
});

describe("אין זיכוי־כפול בוולידציית העורך (recordManualPayments)", () => {
  const players = playersFromSession(NIGHT_512);
  const opts = {
    potAmount: 82.5,
    potDepositAmount: 80,
    potSinkName: POT_SINK_NAME,
    edenName: "עדן גיל",
    preferCreditors: [],
    roundingDirs: {},
    shortfall: {},
  };

  it("תשלום ידני לקופה נאכף מול הרגל הממומנת (80), לא מול הרשום ולא מול 83", () => {
    expect(() =>
      recordManualPayments(players, 1, [{ from: "דוד בני גיל", to: POT_SINK_NAME, amount: 80 }], opts)
    ).not.toThrow();
    expect(() =>
      recordManualPayments(players, 1, [{ from: "דוד בני גיל", to: POT_SINK_NAME, amount: 85 }], opts)
    ).toThrow();
  });

  it("תשלום ידני לעדן נאכף מול זכאותו (50) — השבר אינו תקרת תשלום, הוא נוצר רק במנוע", () => {
    expect(() =>
      recordManualPayments(players, 1, [{ from: "דוד בני גיל", to: "עדן גיל", amount: 50 }], opts)
    ).not.toThrow();
    expect(() =>
      recordManualPayments(players, 1, [{ from: "דוד בני גיל", to: "עדן גיל", amount: 55 }], opts)
    ).toThrow();
  });
});
