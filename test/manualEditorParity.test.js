/* ============================================================================
   רגרסיית 6.12.2026 — כפתור «רשום העברה» "מת" + עיגול ×5 + עריכת סכומים
   בחלוקה הידנית החיה.

   שורש הבאג: העורך (LiveSettlementBuilder) חישב יתרות במודל הישן
   (editorBalancesWithPot בלי unit5 — חיתוכי חוסר יחסיים של settle), בעוד
   נתיב השמירה (recordManualPayments) מעגל כל סכום ידני למעלה לכפולת־5
   (§8) ומאמת מול יתרות unit5. בערב 5.12 העורך הציע «ירין נותר 179»
   ומילא אוטומטית 179 — והשמירה זרקה «הסכום גדול ממה שמגיע לירין מלאך
   (175₪)», כשהשגיאה מוצגת רק בתחתית המודל. הכפתור מעולם לא היה disabled;
   הוא פשוט לא עשה שום דבר נראה.

   התיקון: בעידן־הקופה העורך עובד על חישובי ה־resolver עצמו —
   editorBalancesWithPot(unit5:true) לפתיחה, ו־savedSettlement ליתרות
   השוטפות ולהצעות; סכום ידני מתעגל למעלה כבר בעורך; ושגיאה מוצגת גם
   צמוד לטופס. הטסטים כאן נועלים את השוויון עורך↔resolver על נתוני
   הערב האמיתי של 5.12.2026.
   ============================================================================ */
import React from "react";
import { renderToString } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";

vi.mock("../lib/postToGroup", () => ({ postToGroup: async () => {} }));

import {
  editorBalancesWithPot,
  applyManualPayment,
  maxPayable,
  POT_SINK_NAME,
} from "../lib/manualSettlement.js";
import {
  savedSettlement,
  recordManualPayments,
  settlementBasis,
} from "../lib/savedSettlement.js";
import { LiveSettlementBuilder } from "../components/poker/LiveSettlementBuilder.jsx";

/* ערב 5.12.2026 כפי שנשמר (cps=2, קופה 83, חוסר 48, העדפה: עדן גיל) */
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
const POT = 83;
const PREFER = ["עדן גיל"];
const EDEN = "עדן גיל";
/* ארבע ההעברות שעדן רשם בהצלחה לפני שהכפתור "מת" */
const FOUR = [
  { id: "m1", from: "אורן גיל", to: "עדן גיל", amount: 50 },
  { id: "m2", from: "אורן גיל", to: "ירין מלאך", amount: 65 },
  { id: "m3", from: "דן ינקלויץ", to: "קובי סעדה", amount: 150 },
  { id: "m4", from: "דוד בני גיל", to: "קובי סעדה", amount: 40 },
];

const resolverOpts = { potAmount: POT, potSinkName: POT_SINK_NAME, edenName: EDEN };
const resolverSaved = (manualPayments) =>
  savedSettlement(
    PLAYERS,
    2,
    {
      basis: settlementBasis(PLAYERS, 2),
      manualPayments,
      preferCreditors: PREFER,
      shortfall: {},
    },
    resolverOpts
  );

describe("שוויון עורך ↔ resolver (ערב 5.12)", () => {
  it("יתרות הפתיחה של העורך (unit5) זהות ליתרות ה־resolver", () => {
    const editor = editorBalancesWithPot(PLAYERS, 2, POT, POT_SINK_NAME, {
      preferCreditors: PREFER,
      unit5: true,
    });
    const resolver = resolverSaved([]);
    expect(editor.balances).toEqual(resolver.balances);
  });

  it("כל יתרות השחקנים בעורך הן כפולות־5 (הכיור חוץ)", () => {
    const { balances } = editorBalancesWithPot(PLAYERS, 2, POT, POT_SINK_NAME, {
      preferCreditors: PREFER,
      unit5: true,
    });
    for (const [name, net] of Object.entries(balances)) {
      if (name === POT_SINK_NAME) continue;
      expect(Math.abs(net) % 5, name).toBe(0);
    }
  });

  /* עדכון מספרים (איחוד §8, 6.12.2026): זכאות ירין בפתיחה היא 245 —
     חיתוך 15 של מנוע החמישיות האחד, כמו במסלול האוטומטי על אותם
     נתונים בדיוק (settleWithPot בהזנת 83: עדן 55, ירין 245). המספרים
     הקודמים (פתיחה 240, נותר 175) נגזרו מחלוקת־ה־settle הישנה של
     יתרות העורך, שסטתה מהמנוע: על אותו ערב המסלול הידני הישן נתן
     סופית עדן 60 וירין 240 מול 55/245 של האוטומטי (נמדד על העץ של
     1b8c7c3). האיחוד ביטל את הסטייה — העורך, ה־resolver והאוטומטי
     חולקים כעת אותה חלוקה, ולכן הנותר של ירין אחרי 4 ההעברות הוא 180. */
  it("אחרי 4 ההעברות: ירין נותר 180 (לא 179) ודור חייב 200 — בשני המודלים", () => {
    const resolver = resolverSaved(FOUR);
    expect(resolver.balances["ירין מלאך"]).toBe(180);
    expect(resolver.balances["דור לירז"]).toBe(-200);
    expect(maxPayable(resolver.balances, "דור לירז", "ירין מלאך")).toBe(180);
  });

  it("רגרסיית הכפתור: הסכום שהעורך ממלא (maxPayable) תמיד עובר את ולידציית השמירה", () => {
    const resolver = resolverSaved(FOUR);
    const offered = maxPayable(resolver.balances, "דור לירז", "ירין מלאך");
    const recorded = recordManualPayments(
      PLAYERS,
      2,
      [...FOUR, { from: "דור לירז", to: "ירין מלאך", amount: offered }],
      { preferCreditors: PREFER, shortfall: {}, ...resolverOpts }
    );
    expect(recorded.manualPayments).toHaveLength(5);
    expect(recorded.manualPayments[4].amount).toBe(180);
  });

  it("סכום מעבר לזכאות (185) נדחה בשמירה עם התקרה הנכונה — ו־179 מתעגל ל־180 ונקלט (§8)", () => {
    expect(() =>
      recordManualPayments(
        PLAYERS,
        2,
        [...FOUR, { from: "דור לירז", to: "ירין מלאך", amount: 185 }],
        { preferCreditors: PREFER, shortfall: {}, ...resolverOpts }
      )
    ).toThrow(/180/);
    /* 179 היה "הסכום השבור" של המודל הישן; תחת המודל האחד הוא פשוט
       סכום לא־עגול שמתעגל למעלה לזכאות המדויקת (180) ונקלט. */
    const recorded = recordManualPayments(
      PLAYERS,
      2,
      [...FOUR, { from: "דור לירז", to: "ירין מלאך", amount: 179 }],
      { preferCreditors: PREFER, shortfall: {}, ...resolverOpts }
    );
    expect(recorded.manualPayments[4].amount).toBe(180);
  });

  it("כל העברות ההצעה של ה־resolver הן כפולות־5, כולל פיצולי זוג ושאריות", () => {
    const resolver = resolverSaved(FOUR);
    for (const t of resolver.remaining.transfers) {
      expect(t.amount % 5, JSON.stringify(t)).toBe(0);
      if (t.fromSplit) {
        for (const part of Object.values(t.fromSplit)) {
          expect(part % 5, JSON.stringify(t)).toBe(0);
        }
      }
    }
  });
});

describe("עריכת סכום של העברה רשומה — ולידציית שידור־חוזר", () => {
  /* אותו שידור־חוזר שה־editManualPayment של העורך מריץ לפני עדכון מצב */
  const replay = (payments) => {
    const { balances } = editorBalancesWithPot(PLAYERS, 2, POT, POT_SINK_NAME, {
      preferCreditors: PREFER,
      unit5: true,
    });
    let next = { ...balances };
    for (const p of payments) next = applyManualPayment(next, p);
    return next;
  };

  it("הקטנת אורן→ירין 65→60 חוקית ומגדילה את יתרת ירין בהתאם", () => {
    const edited = FOUR.map((p) => (p.id === "m2" ? { ...p, amount: 60 } : p));
    const next = replay(edited);
    expect(next["ירין מלאך"]).toBe(185);
  });

  it("הגדלת דן→קובי מעבר לזכאות נדחית בשידור־החוזר", () => {
    const edited = FOUR.map((p) => (p.id === "m3" ? { ...p, amount: 300 } : p));
    expect(() => replay(edited)).toThrow();
  });
});

describe("רינדור העורך על נתוני 5.12", () => {
  it("מציג נותר 180 לירין, הצעות כפולות־5 בלבד, ושדות עריכה לסכומים רשומים", () => {
    const html = renderToString(
      React.createElement(LiveSettlementBuilder, {
        players: PLAYERS,
        cps: 2,
        endedAt: Date.UTC(2026, 11, 5, 22, 48),
        title: "חלוקה 5.12.2026",
        initialPayments: FOUR,
        initialPreferCreditors: PREFER,
        initialShortfall: {},
        potAmount: POT,
        edenName: EDEN,
        unit5Era: true,
        onChange: () => {},
        onClose: () => {},
      })
    );
    /* ההצעות בתצוגה הן של ה־resolver: 180 לירין — לא ה־179 של המודל הישן
       (טופס בחירת המקבל נפתח בלחיצה על חייב, ולכן «נותר» לא ב־SSR;
       התקרה עצמה נעולה בטסטי הספרייה למעלה: maxPayable = 180) */
    expect(html).toContain("מעבירים 180 לירין מלאך");
    expect(html).not.toContain("179");
    /* שדות עריכת סכום לארבע ההעברות הרשומות */
    expect(html.match(/manual-payment-amount/g) || []).toHaveLength(4);
    /* התצוגה המקדימה (הצעות ה־resolver) — בלי הסכומים הלא־מעוגלים של פעם */
    expect(html).not.toContain("מעבירים 91");
    expect(html).not.toContain("מעביר 187");
  });
});
