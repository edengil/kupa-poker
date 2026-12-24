/* ============================================================================
   מקרה בוחן — ערב 5.12.2026 החי (קבוצת עדן), תחת כלל 6.12:
   טיפים תמיד עוברים בין השחקנים וחוזרים בתוך יציאת המחלק — הם לעולם
   לא נכנסים לחישוב פער. המספרים כפי שנרשמו בערב החי (מהמסד):
   קניות ₪1,650 (33 אירועי ₪50, קופה ₪82.5), יציאות 3,230 ג'יטונים,
   טיפים רשומים 25 ג'יטונים.
   במודל הנכון: חולקו 33 × 95 = 3,135 ג'יטונים; חזרו 3,230 — חריגה
   אחת ויחידה של +95 ג'יטונים (בדיוק קנייה אחת: כנראה ריבאי שלא נרשם
   או ספירת יציאה עודפת). הפער הכספי של הערב הוא סכום הנטו, −35₪
   (יציאות ₪1,615 מול קניות ₪1,650) — לא −22.5 כפי שהנוסחה הישנה
   הציגה אחרי החזרת הטיפים.
   ============================================================================ */
import React from "react";
import { renderToString } from "react-dom/server";
import { describe, it, expect } from "vitest";
import { playerChips } from "../lib/liveView.ts";
import { potForBuyin, r2 } from "../lib/poker/helpers.js";
import { checkNightBalance } from "../lib/poker/nightBalance.js";
import { nightGap } from "../lib/nightShare.js";
import { buildNightRecord } from "../components/poker/live/buildNightRecord.js";
import { LiveDistributionPanel } from "../components/poker/live/LiveDistributionPanel.jsx";

const CPS = 2;
// [שם, קנייה ₪, יציאה בג'יטונים, טיפים בג'יטונים] — כפי שנרשם בערב החי
const ROWS = [
  ["עדן גיל", 200, 500, 0],
  ["אורן גיל", 250, 270, 0],
  ["דוד בני גיל", 350, 240, 3],
  ["איציק תפילין", 100, 600, 17],
  ["ירין מלאך", 50, 620, 0],
  ["קובי סעדה", 200, 1000, 0],
  ["דן ינקלויץ", 150, 0, 5],
  ["דור לירז", 200, 0, 0],
  ["עדן לירז", 150, 0, 0],
];

function buyinEventsFor(total) {
  const units = [];
  let left = total;
  while (left > 0) {
    const u = Math.min(50, left);
    units.push({ amount: u, total: u, pot: potForBuyin(u) });
    left -= u;
  }
  return units;
}

function nightPlayers() {
  return ROWS.map(([name, buyin, cashout, tipsGiven]) => ({
    name,
    buyin,
    cashout: String(cashout),
    tipsGiven,
    buyinEvents: buyinEventsFor(buyin),
  }));
}

function withOwnerConfirm(fn) {
  const prev = globalThis.confirm;
  globalThis.confirm = () => true;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete globalThis.confirm;
    else globalThis.confirm = prev;
  }
}

describe("ערב 5.12 — חשבונאות הג'יטונים והטיפים (כלל 6.12)", () => {
  it("חולקו 3,135 ג'יטונים (95 × 33 קניות), חזרו 3,230 — חריגה +95 בדיוק", () => {
    const players = nightPlayers();
    const potChips = players.reduce((s, p) => s + playerChips(p, CPS), 0);
    const cashSumChips = players.reduce((s, p) => s + (+p.cashout || 0), 0);
    const tipsChips = players.reduce((s, p) => s + (+p.tipsGiven || 0), 0);
    expect(potChips).toBe(3135);
    expect(cashSumChips).toBe(3230);
    expect(tipsChips).toBe(25);
    const check = checkNightBalance({
      entries: players.map((p) => ({
        amount: r2(+p.cashout / CPS - p.buyin),
        tipsGiven: p.tipsGiven,
      })),
      cashSumChips,
      potChips,
      cps: CPS,
    });
    // +95 ג'יטונים = +47.5₪ מעל החלוקה — עודף ג'יטונים, לא חוסר;
    // הטיפים (25) לא נכנסים לחישוב בשום צורה
    expect(check.chipsGap).toBe(95);
    expect(check.chipsGapShekels).toBe(47.5);
  });

  it("buildNightRecord — אין קיצוץ חוסר (הפער חיובי), והסכומים הם הנטו הגולמי", () => {
    const players = nightPlayers();
    const potChips = players.reduce((s, p) => s + playerChips(p, CPS), 0);
    const cashSumChips = players.reduce((s, p) => s + (+p.cashout || 0), 0);
    const built = withOwnerConfirm(() =>
      buildNightRecord({
        players,
        cps: CPS,
        cashSumChips,
        potChips,
        startedAt: 1796495523554,
        planSnap: null,
        db: { sessions: [], roster: [] },
        aliases: [],
        tips: [],
        coupleFills: [],
        actionLog: [],
        handOfNight: "",
        savings5: true,
        savingsPot: 82.5,
        potDraft: "",
        nowMs: () => 1796520000000,
      })
    );
    expect(built.status).toBe("ok");
    for (const e of built.rec.entries) {
      expect(e.amount).toBe(r2(e.chips / CPS - e.buyin));
    }
    // סכום הנטו של הערב: יציאות ₪1,615 מול קניות ₪1,650
    const netSum = built.rec.entries.reduce((s, e) => s + e.amount, 0);
    expect(netSum).toBe(-35);
    // הקופה נרשמת כקו נפרד, לא חלק מהפער: הרשום = המחושב המדויק 82.5,
    // והבפועל = floor5 שלו = 80 (הכרעת עדן 6.12.2026; עד אז הרשום היה 83)
    expect(built.rec.savingsPot).toBe(82.5);
    expect(built.rec.savingsPotActual).toBe(80);
    // הטיפים נשמרים על הרשומות כרישום בלבד
    const byName = Object.fromEntries(built.rec.entries.map((e) => [e.name, e]));
    expect(byName["איציק תפילין"].tipsGiven).toBe(17);
    expect(byName["דן ינקלויץ"].tipsGiven).toBe(5);
    expect(byName["דוד בני גיל"].tipsGiven).toBe(3);
  });

  it("nightGap של הערב השמור הוא −35₪ — הטיפים הרשומים לא מזיזים אותו", () => {
    const session = {
      id: "live-20261205",
      iso: "2026-12-05",
      cps: CPS,
      savingsPot: 83,
      entries: ROWS.map(([name, buyin, chips, tipsGiven]) => ({
        name,
        buyin,
        chips,
        tipsGiven,
        amount: r2(chips / CPS - buyin),
      })),
    };
    // בהנוסחה הישנה (החזרת טיפים) היה מתקבל −22.5
    expect(nightGap(session)).toBe(-35);
  });
});

describe("LiveDistributionPanel — השוואה נקייה חולקו/חזרו", () => {
  const renderPanel = (cashSumChips, potChips) =>
    renderToString(
      React.createElement(LiveDistributionPanel, {
        anyCash: true,
        cashSumChips,
        potChips,
        cps: CPS,
        canFinish: true,
        onFinish: () => {},
        actionLog: [],
        onUndo: () => {},
        onCancelGame: () => {},
      })
    );

  // שימו לב: renderToString בורח את הגרש ב־ג'יטונים ל־&#x27; ומפריד
  // מספרים בתגובות React — ההצהרות מותאמות לצורת הפלט.
  it("ערב 5.12 — חריגת פלוס מוסברת כספירה, בלי אזעקת קופה", () => {
    const html = renderPanel(3230, 3135);
    expect(html).toContain("3230");
    expect(html).toContain("3135");
    expect(html).toContain("חזרו 95 ג&#x27;יטונים יותר ממה שחולקו");
    expect(html).toContain("פער פלוס 47.50₪");
    expect(html).not.toContain("לא תואמים לקופה");
  });

  it("ערב מאוזן — כל הג'יטונים שחולקו חזרו, גם כשהקופה דלוקה", () => {
    const html = renderPanel(3135, 3135);
    expect(html).toContain("מאוזן — כל הג&#x27;יטונים שחולקו חזרו");
  });

  it("חוסר ג'יטונים — מנוסח כחסרים מהחלוקה", () => {
    const html = renderPanel(3000, 3135);
    expect(html).toContain("חסרים 135 ג&#x27;יטונים מהחלוקה");
    expect(html).toContain("פער חוסר 67.50₪");
    expect(html).not.toContain("לא תואמים לקופה");
  });
});
