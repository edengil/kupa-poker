/* ============================================================================
   הפרש קופה לעדן בתוכנית, מיד בעת העריכה — הכרעת עדן 6.12.2026, 13:07
   («כשאני משנה ל־80 אז ההפרש ילך ישירות אלי — צריך לראות שזה קורה»):
   בערב לא־מוקפא עם «בפועל» ערוך מתחת לרשום, רגל הקופה בתוכנית עוקבת
   אחרי ה«בפועל» (potLegFor) בעוד בסיס החוסר נשאר הרשום, וההפרש
   (רשום − בפועל) מזוכה לעדן בצפוי של התוכנית באותו רגע — דרך מנגנון
   העודף השיורי של המנוע בלבד, בלי שורת זיכוי שנייה בשום שכבה.
   מספרי הבוחן הם של ערב 5.12.2026 (רשום 82.5): בפועל 80 → הפרש 2.5,
   עדן 55; בפועל 70 → הפרש 12.5, עדן 65; החוסר 47.5 בשני המקרים.
   ============================================================================ */
import React from "react";
import { renderToString } from "react-dom/server";
import { describe, it, expect } from "vitest";
import {
  resolveSettlement,
  potLegFor,
  playersFromSession,
} from "../lib/nightShare.js";
import { paymentPlan, potOverview, markTransfer, saveManualPayments } from "../lib/paymentTracking.js";
import {
  savedSettlement,
  settlementBasis,
  recordManualPayments,
} from "../lib/savedSettlement.js";
import { POT_SINK_NAME } from "../lib/manualSettlement.js";
import { LastSettlementCard } from "../components/poker/LastSettlementCard.jsx";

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
  id: "diff-20261205",
  iso: "2026-12-05",
  d: 5,
  mo: 12,
  y: 2026,
  entries: ENTRIES_512,
  savingsPot: 82.5,
  savingsPotActual: 80,
};
const expectedMap = (r) => Object.fromEntries((r.expected || []).map((e) => [e.name, e.net]));
const potLeg = (r) => (r.transfers || []).filter((t) => t.pot).reduce((s, t) => s + t.amount, 0);
const winnersSum = (m) => m["איציק תפילין"] + m["ירין מלאך"] + m["קובי סעדה"];

describe("עריכת בפועל באמצע הסדר — ההפרש בצפוי של עדן בתוכנית, מיד", () => {
  it("בפועל 80 (ברירת המחדל): הפרש 2.5, חוסר 47.5, רגל 80, עדן 55 — כמו מודל 12:28", () => {
    const r = resolveSettlement(NIGHT_512);
    expect(r.potDiff).toBe(2.5);
    expect(r.shortfall).toBe(47.5);
    expect(r.result.potFraction).toBe(2.5);
    expect(potLeg(r)).toBe(80);
    expect(expectedMap(r)["עדן גיל"]).toBe(55);
    const plan = paymentPlan(NIGHT_512);
    expect(plan.potDiff).toBe(2.5);
    expect(plan.potTransfer?.amount).toBe(80);
    expect(plan.problems).toEqual([]);
  });

  it("בפועל 70: הפרש 12.5 — הרגל 70, עדן 65, בסיס החוסר לא זז (47.5), שאר הזוכים לא זזים", () => {
    const edited = { ...NIGHT_512, savingsPotActual: 70 };
    const r = resolveSettlement(edited);
    expect(r.potDiff).toBe(12.5);
    expect(r.shortfall).toBe(47.5);
    expect(r.result.potFraction).toBe(12.5);
    expect(r.result.potFunded).toBe(70);
    expect(potLeg(r)).toBe(70);
    const m = expectedMap(r);
    expect(m["עדן גיל"]).toBe(65);
    expect(winnersSum(m)).toBe(710);
    /* הצפוי של כל שחקן אחר זהה לתוכנית של בפועל 80 — רק עדן (+10)
       והקופה (−10) זזים; שורת העודף השיורי לעדן גדלה בהתאם (5←15).
       ניתוב השורות עצמו עשוי להתארגן מחדש סביב רגל הקופה הקטנה —
       הנטו של כל אחד, שהוא הערך המחייב, לא זז. */
    const m80 = expectedMap(resolveSettlement(NIGHT_512));
    for (const [name, net] of Object.entries(m80)) {
      if (name === "עדן גיל" || name === POT_SINK_NAME) continue;
      expect(m[name]).toBe(net);
    }
    const residualToEden = (rr) =>
      (rr.transfers || []).filter((t) => t.residual && t.to === "עדן גיל").reduce((s, t) => s + t.amount, 0);
    expect(residualToEden(resolveSettlement(NIGHT_512))).toBe(5);
    expect(residualToEden(r)).toBe(15);
    expect(paymentPlan(edited).potTransfer?.amount).toBe(70);
    expect(paymentPlan(edited).problems).toEqual([]);
    const o = potOverview({ sessions: [edited] });
    expect(o.balance).toBe(70);
    expect(o.totalRecorded).toBe(82.5);
    expect(o.totalActual).toBe(70);
  });

  it("ידני (חלוקה שמורה בלי מפה): אותם מספרים בדיוק כמו האוטומטי — אין זיכוי כפול", () => {
    const edited = { ...NIGHT_512, savingsPotActual: 70 };
    const manual = {
      ...edited,
      manualSettlement: {
        basis: settlementBasis(playersFromSession(edited), 1),
        manualPayments: [],
        preferCreditors: [],
        settlementVersion: 2,
      },
    };
    const auto = resolveSettlement(edited);
    const man = resolveSettlement(manual);
    expect(man.mode).toBe("manual");
    expect(man.potDiff).toBe(12.5);
    expect(expectedMap(man)).toEqual(expectedMap(auto));
    expect(potLeg(man)).toBe(70);
    expect(man.saved.potFraction).toBe(12.5);
  });

  it("הוולידציה לא מזכה את ההפרש שוב: תקרות התשלום הידני כמו קודם (קופה 80, עדן 50)", () => {
    const players = playersFromSession(NIGHT_512);
    const opts = {
      potAmount: 82.5,
      potLegAmount: 70,
      potDepositAmount: 70,
      potSinkName: POT_SINK_NAME,
      edenName: "עדן גיל",
      preferCreditors: [],
      roundingDirs: {},
      shortfall: {},
    };
    expect(() =>
      recordManualPayments(players, 1, [{ from: "דוד בני גיל", to: POT_SINK_NAME, amount: 80 }], opts)
    ).not.toThrow();
    expect(() =>
      recordManualPayments(players, 1, [{ from: "דוד בני גיל", to: POT_SINK_NAME, amount: 85 }], opts)
    ).toThrow();
    expect(() =>
      recordManualPayments(players, 1, [{ from: "דוד בני גיל", to: "עדן גיל", amount: 55 }], opts)
    ).toThrow();
  });
});

describe("הקפאה אחרי עריכה — הערכים נשמרים כפי שהוצגו, בלי קפיצה", () => {
  it("סימון ראשון על ערב עם בפועל 70: התוכנית המוקפאת זהה לחיה, ורגל הקופה נשארת 70", () => {
    const edited = { ...NIGHT_512, savingsPotActual: 70 };
    const live = paymentPlan(edited);
    const marked = markTransfer(edited, 0, true, "עדן גיל");
    const frozen = paymentPlan(marked);
    expect(frozen.frozen).toBe(true);
    /* זהות התוכנית נמדדת בטביעת האצבע הקנונית של המערכת (from/to/amount)
       — שורות משותפות מנורמלות בענף השמור בלי fromSplit, כבהתנהגות
       הבסיס; הסכומים, הניתוב ורגל הקופה זהים בדיוק, בלי קפיצה. */
    const shape = (ts) => ts.map(({ from, to, amount }) => ({ from, to, amount }));
    expect(frozen.fingerprint).toBe(live.fingerprint);
    expect(shape(frozen.transfers)).toEqual(shape(live.transfers));
    expect(frozen.potTransfer?.amount).toBe(70);
    /* גם שורת ההפרש נשארת גלויה אחרי הסימון — אותם ערכים, אותה תצוגה */
    expect(frozen.potDiff).toBe(12.5);
  });

  it("שמירת עורך על ערב עם בפועל 70: ההקפאה שומרת את הרגל (frozenLeg) והמספרים אחרי השמירה זהים", () => {
    const edited = { ...NIGHT_512, savingsPotActual: 70 };
    const before = resolveSettlement(edited);
    expect(expectedMap(before)["עדן גיל"]).toBe(65);
    /* שמירת העורך יוצרת manualSettlement ומקפיאה את הבסיס — בלי שמירת
       הרגל, החישוב שאחרי השמירה היה מאבד את ההפרדה (עדן 65←55). */
    const saved = saveManualPayments(edited, [], {});
    expect(saved.manualSettlement.frozenPot).toBe(82.5);
    expect(saved.manualSettlement.frozenLeg).toBe(70);
    const after = resolveSettlement(saved);
    expect(after.mode).toBe("manual");
    expect(after.potDiff).toBe(12.5);
    expect(expectedMap(after)).toEqual(expectedMap(before));
    expect(potLeg(after)).toBe(70);
    /* וגם סימון על הערב השמור לא מזיז את המספרים */
    const marked = markTransfer(saved, 0, true, "עדן גיל");
    const rm = resolveSettlement(marked);
    expect(expectedMap(rm)["עדן גיל"]).toBe(65);
    expect(paymentPlan(marked).potTransfer?.amount).toBe(70);
    expect(paymentPlan(marked).potDiff).toBe(12.5);
  });
});

describe("בלי עריכה / ערב מוקפא — אין שינוי מהתנהגות 2fa10a5", () => {
  it("אין שדה בפועל בכלל: אין הפרדה, והמספרים הם הנעולים הישנים (רגל 80, עדן 55)", () => {
    const noField = { ...NIGHT_512, savingsPotActual: undefined };
    expect(potLegFor(noField)).toBeNull();
    const r = resolveSettlement(noField);
    expect(r.potDiff).toBe(0);
    expect(potLeg(r)).toBe(80);
    expect(expectedMap(r)["עדן גיל"]).toBe(55);
  });

  it("בפועל שווה לרשום (80/80): אין הפרש, חוסר 45, עדן 50", () => {
    const equal = { ...NIGHT_512, savingsPot: 80, savingsPotActual: 80 };
    expect(potLegFor(equal)).toBeNull();
    const r = resolveSettlement(equal);
    expect(r.potDiff).toBe(0);
    expect(r.shortfall).toBe(45);
    expect(expectedMap(r)["עדן גיל"]).toBe(50);
  });

  it("frozenPot קיים: ההקפאה גוברת — בפועל 70 לא מזיז את התוכנית (רגל 80, עדן 55)", () => {
    const frozen = {
      ...NIGHT_512,
      savingsPotActual: 70,
      manualSettlement: {
        basis: settlementBasis(playersFromSession(NIGHT_512), 1),
        manualPayments: [],
        preferCreditors: [],
        frozenPot: 80,
        settlementVersion: 2,
      },
    };
    expect(potLegFor(frozen)).toBeNull();
    const r = resolveSettlement(frozen);
    expect(r.potDiff).toBe(0);
    expect(potLeg(r)).toBe(80);
    expect(expectedMap(r)["עדן גיל"]).toBe(55);
  });

  it("מפה שמורה + frozenActual (ענף ההפקדה): אין הפרדה נוספת — ההפרש כבר ביתרות", () => {
    const withMap = {
      ...NIGHT_512,
      savingsPotActual: 70,
      manualSettlement: {
        basis: settlementBasis(playersFromSession(NIGHT_512), 1),
        manualPayments: [],
        preferCreditors: [],
        shortfall: { "קובי סעדה": 20, "ירין מלאך": 15, "איציק תפילין": 15 },
        frozenActual: 70,
        frozenAuto: true,
        settlementVersion: 2,
      },
    };
    expect(potLegFor(withMap)).toBeNull();
  });
});

describe("נראות — שורת «הפרש קופה אליך» בכרטיס החלוקה (מנהל בלבד)", () => {
  const edited = { ...NIGHT_512, savingsPotActual: 70 };
  const db = { roster: [], aliases: {}, yearly: [], sessions: [edited] };
  const renderAdmin = () =>
    renderToString(
      React.createElement(LastSettlementCard, {
        db,
        commit: () => {},
        isAdmin: true,
        viewerName: "עדן גיל",
      })
    );

  it("מנהל רואה את השורה עם הסכום המדויק", () => {
    /* רינדור־שרת מפצל צמתי טקסט בהערות SSR — מנרמלים לפני הבדיקה */
    const html = renderAdmin().replace(/<!-- -->/g, "");
    expect(html).toContain("הפרש קופה אליך");
    expect(html).toContain("+12.50 ₪");
  });

  it("בלי עריכה (אין שדה בפועל) — אין שורה", () => {
    const plain = { ...NIGHT_512, savingsPotActual: undefined };
    const html = renderToString(
      React.createElement(LastSettlementCard, {
        db: { roster: [], aliases: {}, yearly: [], sessions: [plain] },
        commit: () => {},
        isAdmin: true,
        viewerName: "עדן גיל",
      })
    );
    expect(html).not.toContain("הפרש קופה אליך");
  });

  it("צופה לא רואה את השורה (פרטיות הקופה)", () => {
    const approved = { ...edited, settlementApprovedAt: "2026-12-06T00:00:00.000Z" };
    const html = renderToString(
      React.createElement(LastSettlementCard, {
        db: { roster: [], aliases: {}, yearly: [], sessions: [approved] },
        commit: null,
        readOnly: true,
        viewerName: "קובי סעדה",
        onMarkPayment: async () => true,
      })
    );
    expect(html).not.toContain("הפרש קופה אליך");
  });
});
