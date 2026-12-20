import { describe, it, expect } from "vitest";
import { playerChips, buyin25AlternationDelta } from "../lib/liveView";
import { potForBuyin } from "../lib/poker/helpers.js";
import { applyBuyinEdit } from "../lib/liveBuyinEdit.js";
import { applyCommands } from "../lib/whatsapp.js";
import { stampBuyin, unstampEvent, stampedEventOf } from "../lib/wa/buyinStamp.ts";

/* פריט ג.1 (הכרעת עדן, 20.12.2026): כניסת ₪25 עם קופה דלוקה נותנת
   47 ג'יטונים בכניסה הראשונה של השחקן בערב ו־48 בשנייה, לסירוגין —
   זוג = 95, בדיוק כמו כניסת ₪50 אחת. עד התיקון כל כניסת ₪25 בודדת
   הוצגה כ־48 (עיגול של 47.5 למעלה) ושלישייה כ־143 במקום 142.
   המניין פר־שחקן פר־ערב, נגזר מהאירועים בפועל — לא ממונה שמור. */

/* אירוע כמו שהאפליקציה והבוט חותמים: pot = ‏5% כשהקופה דלוקה */
const ev = (amount, at = 0) => ({ amount, at, pot: potForBuyin(amount) });
const evNoPot = (amount, at = 0) => ({ amount, at });
const player = (amounts, make = ev) => {
  const buyinEvents = amounts.map((a, i) => make(a, (i + 1) * 1000));
  let run = 0;
  for (const e of buyinEvents) e.total = (run += e.amount);
  return { name: "א", buyin: run, buyinEvents };
};
/* הנוסחה הישנה, כפי שהיתה לפני התיקון — להשוואת זהות */
const oldChips = (p, cps = 2) =>
  Math.round(((+p.buyin || 0) - (p.buyinEvents || []).reduce((s, e) => s + (Number(e.pot) || 0), 0)) * cps);

describe("buyin25 alternating — רצפים (קופה דלוקה, cps=2)", () => {
  it("בודדת: 47 (לא 48)", () => {
    expect(playerChips(player([25]), 2)).toBe(47);
  });
  it("זוג: 47+48 = 95 — כמו כניסת ₪50 אחת", () => {
    expect(playerChips(player([25, 25]), 2)).toBe(95);
    expect(playerChips(player([25, 25]), 2)).toBe(playerChips(player([50]), 2));
  });
  it("שלישייה: 47+48+47 = 142", () => {
    expect(playerChips(player([25, 25, 25]), 2)).toBe(142);
  });
  it("רביעייה וחמישייה: 190 / 237", () => {
    expect(playerChips(player([25, 25, 25, 25]), 2)).toBe(190);
    expect(playerChips(player([25, 25, 25, 25, 25]), 2)).toBe(237);
  });
  it("הדלתא עצמה: זוגי מתאפס, אי־זוגי ‎−0.5", () => {
    expect(buyin25AlternationDelta(player([25]).buyinEvents, 2)).toBe(-0.5);
    expect(buyin25AlternationDelta(player([25, 25]).buyinEvents, 2)).toBe(0);
    expect(buyin25AlternationDelta(player([50, 100]).buyinEvents, 2)).toBe(0);
  });
});

describe("buyin25 alternating — ערבוב עם כניסות אחרות", () => {
  it("₪50 לא מושפעת: 50 לבד = 95, ו־25 ראשונה אחריה עדיין 47", () => {
    expect(playerChips(player([50]), 2)).toBe(95);
    expect(playerChips(player([50, 25]), 2)).toBe(142);
    expect(playerChips(player([25, 50]), 2)).toBe(142);
    expect(playerChips(player([50, 25, 25]), 2)).toBe(190);
    expect(playerChips(player([100, 25, 25, 25]), 2)).toBe(332);
  });
  it("המניין פר־שחקן: שני שחקנים, כל אחד מתחיל מ־47", () => {
    const a = player([25]);
    const b = player([25]);
    expect(playerChips(a, 2)).toBe(47);
    expect(playerChips(b, 2)).toBe(47);
    expect(playerChips(player([25, 25]), 2)).toBe(95);
  });
  it("אירוע ₪25 שנערך לסכום אחר (לא 25) יוצא מהמניין", () => {
    /* עריכת סכום ממזגת לתוך האירוע האחרון — אירוע של 40 אינו כניסת ₪25 */
    const p = player([25, 25]);
    const out = applyBuyinEdit(p, 65, { savings5: true });
    expect(out.buyinEvents.map((e) => e.amount)).toEqual([25, 40]);
    expect(playerChips(out, 2)).toBe(47 + 76); // 40 עם קופה = 76 בדיוק
  });
});

describe("buyin25 alternating — קופה כבויה ו־cps אחר", () => {
  it("קופה כבויה (אין pot על האירועים): ₪25 = 50 שטוח, בלי סירוגין", () => {
    expect(playerChips(player([25], evNoPot), 2)).toBe(50);
    expect(playerChips(player([25, 25], evNoPot), 2)).toBe(100);
    expect(playerChips(player([25, 25, 25], evNoPot), 2)).toBe(150);
  });
  it("cps=4: הנטו של ₪25 הוא 95 שלם — אין שבר ואין סירוגין", () => {
    expect(playerChips(player([25]), 4)).toBe(95);
    expect(playerChips(player([25, 25]), 4)).toBe(190);
  });
  it("שחקן בלי buyinEvents (רשומת עבר): הנוסחה הישנה בדיוק", () => {
    const legacy = { name: "א", buyin: 25 };
    expect(playerChips(legacy, 2)).toBe(oldChips(legacy, 2));
    expect(playerChips(legacy, 2)).toBe(50);
  });
});

describe("buyin25 alternating — ביטול/עריכה באמצע רצף נגזרים מהאירועים בפועל", () => {
  it("עריכת סכום שמסירה את הכניסה האחרונה (LIFO): שלישייה → זוג → בודדת", () => {
    const p = player([25, 25, 25]);
    const two = applyBuyinEdit(p, 50, { savings5: true });
    expect(two.buyinEvents).toHaveLength(2);
    expect(playerChips(two, 2)).toBe(95);
    const one = applyBuyinEdit(two, 25, { savings5: true });
    expect(one.buyinEvents).toHaveLength(1);
    expect(playerChips(one, 2)).toBe(47);
  });
  it("ביטול חותמת בוט באמצע הרצף: הסרת האירוע האמצעי סופרת מחדש", () => {
    const state = { savings5: true, savingsPot: 0, players: [] };
    let p = { name: "א", buyin: 0, cashout: "", buyinEvents: [] };
    const stamps = [];
    for (let i = 0; i < 3; i++) {
      const before = p;
      p = stampBuyin(state, p, 25, (i + 1) * 1000, `m${i}`);
      stamps.push(stampedEventOf(before, p));
    }
    expect(playerChips(p, 2)).toBe(142);
    /* מסירים את האירוע השני (האמצעי) לפי זהות החותמת שלו */
    const events = unstampEvent(state, p, { name: "א", ev: stamps[1] }, 25);
    const after = { ...p, buyin: 50, buyinEvents: events };
    expect(events).toHaveLength(2);
    expect(playerChips(after, 2)).toBe(95); // שני הנשארים נספרים 47+48 מחדש
    expect(state.savingsPot).toBe(2.5); // ה־pot הכספי של שני האירועים — לא השתנה מהכלל
  });
});

describe("buyin25 alternating — נתיב הבוט מקצה לקצה", () => {
  const known = ["עדן גיל", "קובי סעדה", "דוד בני גיל"];
  const T0 = 1_700_000_000_000;
  const add25 = (live, id) =>
    applyCommands(live, [{ kind: "add", name: "קובי", amount: 25 }], id, 2, {
      knownNames: known,
      now: T0,
    }).live;

  it("שלוש כניסות ₪25 בבוט: 47 → 95 → 142, וה־pot הכספי נשאר 5% מדויק", () => {
    let live = add25(null, "b1");
    expect(playerChips(live.players[0], 2)).toBe(47);
    live = add25(live, "b2");
    expect(playerChips(live.players[0], 2)).toBe(95);
    live = add25(live, "b3");
    expect(playerChips(live.players[0], 2)).toBe(142);
    expect(live.savingsPot).toBe(3.75); // 3 × 1.25 — כסף הקופה לא זז בגלל הסירוגין
    expect(live.players[0].buyin).toBe(75); // החוב המלא נשאר
  });

  it("בוט עם savings5 כבוי: ₪25 = 50 שטוח גם ברצף", () => {
    const live = applyCommands(
      { savings5: false },
      [{ kind: "add", name: "קובי", amount: 25 }],
      "b4",
      2,
      { knownNames: known, now: T0 },
    ).live;
    expect(playerChips(live.players[0], 2)).toBe(50);
    const live2 = applyCommands(
      live,
      [{ kind: "add", name: "קובי", amount: 25 }],
      "b5",
      2,
      { knownNames: known, now: T0 },
    ).live;
    expect(playerChips(live2.players[0], 2)).toBe(100);
  });
});

describe("buyin25 alternating — זהות מול הנוסחה הישנה בלי כניסות ₪25 חוזרות", () => {
  /* ערבים בלי אף כניסת ₪25, וערבים שבהם מניין ה־₪25 של כל שחקן זוגי,
     חייבים לתת בדיוק את תוצאת הנוסחה הישנה — אפס שינוי התנהגות. */
  const cases = [
    [50], [100], [50, 50], [50, 50, 50], [100, 50], [60], [70], [30, 50],
    [25, 25], [50, 25, 25], [25, 25, 25, 25], [100, 25, 25],
  ];
  it("כל מקרי הזהות שווים לנוסחה הישנה", () => {
    for (const amounts of cases) {
      const p = player(amounts);
      expect(playerChips(p, 2), `amounts=${amounts}`).toBe(oldChips(p, 2));
    }
  });
  it("השינוי היחיד: מניין ₪25 אי־זוגי — בדיוק ג'יטון אחד פחות מהישן", () => {
    for (const amounts of [[25], [25, 25, 25], [50, 25], [25, 25, 25, 25, 25]]) {
      const p = player(amounts);
      expect(oldChips(p, 2) - playerChips(p, 2), `amounts=${amounts}`).toBe(1);
    }
  });
});
