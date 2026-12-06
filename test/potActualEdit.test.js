/* A(b) + C6 — בדיקות הגנה ל־withActual (PotDashboard):
   • חלוקה שעדן שמר בעצמו (בלי frozenActual) לעולם לא נמחקת בעריכת בפועל.
   • עדכון בפועל על מפה קפואה נוגע רק ב־frozenActual — שאר החלוקה נשמרת.
   • C6 (גל Pot Boost, 25.11): מחיקת/ניקוי ה«בפועל» לעולם לא מוחק, משחרר
     או מחליש הקפאה קיימת — לא את ה־manualSettlement, לא frozenActual
     ולא את המפה. (ההתנהגות הישנה של שחרור־במחיקה בוטלה.)
   גל 2, ממצא 8: עריכת בפועל על חלוקה אמיתית בלי frozenActual מקפיאה
   אותה (frozenReal + מפת הרשום) במקום להשאיר אותה חשופה לפער
   מנהל/צופה. */
import { describe, it, expect } from "vitest";
import { withActual } from "../lib/poker/potEdits.js";
import { NIGHT_24_10 } from "./fixtures/night-2026-10-24.js";
import {
  resolveSettlement,
  POT_SINK_NAME,
  RESIDUAL_SINK_NAME,
} from "../lib/nightShare.js";
import { snapshotForViewer } from "../lib/publicShare.js";

const FROZEN_MS = {
  basis: NIGHT_24_10.manualSettlement.basis,
  manualPayments: [],
  preferCreditors: [],
  shortfall: { "אופיר סנה": 35, "אורן גיל": 13, "דור לירז": 10 },
  frozenActual: 70,
  settlementVersion: 2,
  settlementUpdatedAt: "2026-10-25T00:00:00.000Z",
};

describe("withActual — הגנת מסלול המחיקה", () => {
  it("מחיקת הבפועל על מפה קפואה לא משחררת ולא מחלישה את ההקפאה (C6, 25.11)", () => {
    /* ההתנהגות הישנה (מחיקת הבפועל = שחרור כל ה־manualSettlement חזרה
       לאוטומטי) בוטלה בהכרעת הגל: מחיקה מעדכנת רק את ערך השדה בפנקס. */
    const session = { ...NIGHT_24_10, manualSettlement: FROZEN_MS };
    const out = withActual(session, 0);
    expect(out.manualSettlement).toEqual(FROZEN_MS);
    expect(out.savingsPotActual).toBeUndefined();
    // שאר הערב לא נפגע
    expect(out.entries).toEqual(session.entries);
    expect(out.savingsPot).toBe(93);
  });

  it("עדכון הבפועל על מפה קפואה משנה רק את frozenActual — המפה והתשלומים נשמרים", () => {
    const session = { ...NIGHT_24_10, manualSettlement: FROZEN_MS };
    const out = withActual(session, 55);
    expect(out.savingsPotActual).toBe(55);
    expect(out.manualSettlement).toEqual({ ...FROZEN_MS, frozenActual: 55 });
  });

  it("חלוקה שעדן שמר בעצמו (בלי frozenActual) לא נמחקת בעריכת בפועל — היא מוקפאת (ממצא 8)", () => {
    // ה־manualSettlement של הפיקסצ'ר הוא חלוקה שמורה רגילה — אין בה frozenActual
    expect(NIGHT_24_10.manualSettlement.frozenActual).toBeUndefined();
    const cleared = withActual(NIGHT_24_10, 0);
    expect(cleared.manualSettlement).toEqual(NIGHT_24_10.manualSettlement);
    const set = withActual(NIGHT_24_10, 55);
    expect(set.savingsPotActual).toBe(55);
    // החלוקה עצמה נשמרת (בסיס/תשלומים/העדפות), ונוספים רק סימוני ההקפאה
    expect(set.manualSettlement.basis).toBe(NIGHT_24_10.manualSettlement.basis);
    expect(set.manualSettlement.manualPayments).toEqual(
      NIGHT_24_10.manualSettlement.manualPayments
    );
    expect(set.manualSettlement.preferCreditors).toEqual(
      NIGHT_24_10.manualSettlement.preferCreditors
    );
    expect(set.manualSettlement.frozenActual).toBe(55);
    expect(set.manualSettlement.frozenReal).toBe(true);
    /* ההקפאה גוזרת את המפה מהחלוקה הנוכחית במנוע החמישיות — אופיר 35,
       אורן 15, דור 10. (סבב תיקון §8.5: המפה השמורה של הערב, 13 לאורן,
       נצרכת מעוגלת־למעלה ל־15, ולכן גם המפה הנגזרת להקפאה היא 15 —
       קודם נגזרו 10 כי ה־resolver צרך את ה־13 כמות שהוא.) המפה נגזרת,
       לא נשמרת כמות שהיא; מה שמשנה הוא שהתוכנית לא זזה (נאמת בהמשך). */
    expect(set.manualSettlement.shortfall).toEqual({
      "אופיר סנה": 35,
      "אורן גיל": 15,
      "דור לירז": 10,
    });
  });

  it("אחרי שמירת עורך (frozenActual כבר לא קיים) מחיקת הבפועל שומרת את החלוקה", () => {
    // saveManualPayments כותב manualSettlement מחדש בלי frozenActual; מאותו
    // רגע מסלול המחיקה סגור — גם אם המפה זהה למפה שהוקפאה קודם.
    const afterEditorSave = {
      ...NIGHT_24_10,
      manualSettlement: {
        basis: NIGHT_24_10.manualSettlement.basis,
        manualPayments: [{ from: "קובי סעדה", to: "אופיר סנה", amount: 100 }],
        preferCreditors: [],
        shortfall: { "אופיר סנה": 35, "אורן גיל": 13, "דור לירז": 10 },
        settlementVersion: 3,
        settlementUpdatedAt: "2026-10-25T01:00:00.000Z",
      },
    };
    const out = withActual(afterEditorSave, 0);
    expect(out.manualSettlement).toEqual(afterEditorSave.manualSettlement);
  });
});

describe("withActual — פער מנהל/צופה עם חלוקה ידנית בלי מפה (ממצא 8)", () => {
  /* שחזור הביקורת על נתוני 24.10: אותה חלוקה ידנית, אבל עם מפת חוסר
     ריקה ותשלום ידני אחד. הביקורת מדדה מנהל 309/498/106/97 מול צופה
     302/486/104/95 (אורן/אופיר/דור/דן) כשהבפועל 70 והרשום 93. */
  const EMPTY_MAP_SESSION = {
    ...NIGHT_24_10,
    savingsPotActual: undefined,
    manualSettlement: {
      basis: NIGHT_24_10.manualSettlement.basis,
      manualPayments: [{ from: "נתנאל כהן", to: "אופיר סנה", amount: 150 }],
      preferCreditors: [],
      settlementVersion: 2,
      settlementUpdatedAt: "2026-10-25T05:51:17.933Z",
    },
  };
  const receivedByPlayer = (session) => {
    const got = {};
    for (const t of resolveSettlement(session).transfers || []) {
      if (!t.to || t.to === POT_SINK_NAME || t.to === RESIDUAL_SINK_NAME) continue;
      got[t.to] = (got[t.to] || 0) + t.amount;
    }
    return got;
  };
  const viewerOf = (session) =>
    snapshotForViewer({ config: {}, data: { sessions: [session] } }).data.sessions[0];

  it("בלי הקפאה: עריכת בפועל ישירה כבר לא מזיזה סכומי שחקנים בין מנהל לצופה (הבאג נסגר באיחוד 6.12)", () => {
    /* ממצא 8 המקורי: המנהל חישב מול הבפועל (70) והצופה מול הרשום (93),
       והסכומים התפצלו. הכרעת עדן 6.12.2026 (איחוד §8) שינתה את הזנת
       התוכנית לרשום המלא אצל כולם — הבפועל נשאר נתון פנקס/הפקדה בלבד,
       ולכן ערב לא־מוקפא מחושב זהה אצל מנהל וצופה גם כשהבפועל ערוך.
       (ההקפאה של withActual עדיין נדרשת לערבים עם מפה/סימונים — שם
       התוכנית מוגשת מהשמור.) */
    const raw = { ...EMPTY_MAP_SESSION, savingsPotActual: 70 };
    const admin = receivedByPlayer(raw);
    const viewer = receivedByPlayer(viewerOf(raw));
    expect(admin).toEqual(viewer);
    expect(admin["אורן גיל"]).toBe(305);
    expect(admin["אופיר סנה"]).toBe(485);
  });

  it("אחרי withActual: מנהל וצופה מקבלים אותם סכומי שחקנים, ושורת הקופה היא הבפועל", () => {
    const out = withActual(EMPTY_MAP_SESSION, 70);
    expect(out.manualSettlement.frozenActual).toBe(70);
    expect(out.manualSettlement.frozenReal).toBe(true);
    expect(out.manualSettlement.manualPayments).toEqual(
      EMPTY_MAP_SESSION.manualSettlement.manualPayments
    );
    expect(Object.keys(out.manualSettlement.shortfall).length).toBeGreaterThan(0);
    expect(receivedByPlayer(out)).toEqual(receivedByPlayer(viewerOf(out)));
    const potTotal = (resolveSettlement(out).transfers || [])
      .filter((t) => t.to === POT_SINK_NAME)
      .reduce((s, t) => s + t.amount, 0);
    expect(potTotal).toBe(70);
  });

  it("מחיקת הבפועל אחרי הקפאת חלוקה אמיתית שומרת את החלוקה, את ההקפאה ואת סכומי השחקנים (C6)", () => {
    const frozen = withActual(EMPTY_MAP_SESSION, 70);
    const cleared = withActual(frozen, 0);
    expect(cleared.savingsPotActual).toBeUndefined();
    expect(cleared.manualSettlement).toBeTruthy();
    /* C6: גם סימוני ההקפאה נשארים — מחיקה לא משחררת הקפאה. */
    expect(cleared.manualSettlement.frozenActual).toBe(70);
    expect(cleared.manualSettlement.frozenReal).toBe(true);
    expect(cleared.manualSettlement.manualPayments).toEqual(
      EMPTY_MAP_SESSION.manualSettlement.manualPayments
    );
    expect(receivedByPlayer(cleared)).toEqual(receivedByPlayer(frozen));
  });
});
