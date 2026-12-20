import { describe, it, expect } from "vitest";
import { buildNightRecord } from "../components/poker/live/buildNightRecord.js";
import { playerChips } from "../lib/liveView.ts";
import { potForBuyin, r2 } from "../lib/poker/helpers.js";
import { checkNightBalance } from "../lib/poker/nightBalance.js";
import { applyCommands } from "../lib/whatsapp.js";

/* ============================================================================
   «טיפ הוא רישום בלבד» — פיקסצ'ר שחזור של ערב 9.11, בשני חלקים:
   (א) רישום־בלבד (בתוקף מאז 11.11 וללא שינוי): tipsGiven והיומן נשמרים
   על הערב, וטיפ לעולם לא משנה cashout של אף שחקן.
   (ב) ספירת האיזון (כלל 6.12, מבטל את החזרת הטיפים של 11.11): עדן הבהיר
   שהמחלק הוא אחד השחקנים וג'יטוני הטיפ חוזרים בתוך ספירת היציאה שלו —
   לכן הטיפים כבר בתוך היציאות, ואסור להוסיף אותם בחזרה לפער. באותו
   פיקסצ'ר 9.11 (יציאות 2,894 מול 2,992 שחולקו, 108 ג'יטוני טיפ רשומים)
   הפער הוא −98 ג'יטונים = חוסר אמיתי של ₪49, והוא מתחלק
   מהזוכים יחסית: אורן 110→101 (יציאה 420→402) ומייקי 475→435
   (יציאה 1050→970). סך החלוקה 2,992 (ולא 2,993) בגלל סירוגין כניסות
   ה־₪25 (פריט ג.1, הכרעת עדן 20.12.2026): הקנייה של 175 מתפרקת כאן
   ל־50×3 + 25, וכניסת ה־₪25 הבודדת שווה 47 ג'יטונים ולא 48.
   נתוני הערב השמור עצמו לא משתנים — הפיקסצ'ר רק
   מריץ את מנוע הסגירה על אותם מספרים תחת הכלל החדש.
   ============================================================================ */

const NAMES = [
  "עדן גיל",
  "אופיר סנה",
  "אורן גיל",
  "קובי סעדה",
  "דור לירז",
  "עדן לירז",
  "מייקי",
  "דוד בני גיל",
  "איציק תפילין",
];
const BUYINS = [400, 150, 100, 150, 150, 175, 50, 250, 150];
const EXITS = [410, 130, 420, 230, 124, 80, 1050, 450, 0];
const TIPS = [0, 25, 18, 10, 5, 8, 27, 15, 0]; // ג'יטונים, כמו ברשומה
const CPS = 2;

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
  return NAMES.map((name, i) => ({
    name,
    buyin: BUYINS[i],
    cashout: String(EXITS[i]),
    tipsGiven: TIPS[i],
    buyinEvents: buyinEventsFor(BUYINS[i]),
  }));
}

/* buildNightRecord שואל אישור על אזהרת־נטו (קופת החיסכון לא יושבת
   ב־entries, ולכן הנטו של הערב הוא −128 גם בערב תקין) — מדמים את אישור
   הבעלים, כמו בלחיצת «שמור בכל זאת» על אזהרת הכסף בלבד. */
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

describe("פיקסצ'ר 9.11 — המספרים עצמם", () => {
  it("חולקו 2,992, היציאות 2,894, הטיפים 108 — והפער −98 בלי החזרת טיפים", () => {
    const players = nightPlayers();
    const potChips = players.reduce((s, p) => s + playerChips(p, CPS), 0);
    const cashSumChips = players.reduce((s, p) => s + (+p.cashout || 0), 0);
    const tipsChips = players.reduce((s, p) => s + (+p.tipsGiven || 0), 0);
    expect(potChips).toBe(2992);
    expect(cashSumChips).toBe(2894);
    expect(tipsChips).toBe(108);
    // הפער הוא יציאות מול חולקו בלבד: 2894 − 2992 = ‎−98 ג'יטונים
    // (−49₪) — חוסר אמיתי. הטיפים כבר בתוך היציאות (כלל 6.12);
    // בהנחת 11.11 הישנה הם הוחזרו לספירה והפער הוצג +9 בטעות.
    const check = checkNightBalance({
      entries: players.map((p) => ({
        amount: r2(+p.cashout / CPS - p.buyin),
        tipsGiven: p.tipsGiven,
      })),
      cashSumChips,
      potChips,
      cps: CPS,
    });
    expect(check.chipsGap).toBe(-98);
    expect(check.chipsGapShekels).toBe(-49);
  });
});

describe("פיקסצ'ר 9.11 — buildNightRecord מחלק את החוסר מהזוכים (כלל 6.12)", () => {
  it("החוסר ₪49 מתחלק יחסית: אורן 110→101 ומייקי 475→435; הטיפים נשמרים כרישום", () => {
    const players = nightPlayers();
    const potChips = players.reduce((s, p) => s + playerChips(p, CPS), 0);
    const cashSumChips = players.reduce((s, p) => s + (+p.cashout || 0), 0);
    const built = withOwnerConfirm(() =>
      buildNightRecord({
        players,
        cps: CPS,
        cashSumChips,
        potChips,
        startedAt: 1794248775001,
        planSnap: null,
        db: { sessions: [], roster: [] },
        aliases: [],
        tips: [],
        coupleFills: [],
        actionLog: [],
        handOfNight: "",
        savings5: true,
        savingsPot: 70,
        potDraft: "",
        nowMs: () => 1794267679837,
      })
    );
    expect(built.status).toBe("ok");
    const byName = Object.fromEntries(built.rec.entries.map((e) => [e.name, e]));
    // הזוכים היחידים סופגים יחד ₪49, יחסית לזכייה (9 + 40)
    expect(byName["אורן גיל"]).toMatchObject({ amount: 101, chips: 402 });
    expect(byName["מייקי"]).toMatchObject({ amount: 435, chips: 970 });
    // שאר השחקנים לא נוגעים, וכל סכום עקבי עם הג'יטונים הסופיים
    for (const e of built.rec.entries) {
      expect(e.amount).toBe(r2(e.chips / CPS - e.buyin));
    }
    // הטיפים נשארים רישום על הרשומות — סטטיסטיקה בלבד, לא חלק מהפער
    expect(byName["מייקי"].tipsGiven).toBe(27);
    expect(byName["אורן גיל"].tipsGiven).toBe(18);
  });

  it("חוסר אמיתי מתחלק מהזוכים במלואו — טיפים רשומים לא מקטינים אותו", () => {
    const players = [
      {
        name: "עדן גיל",
        buyin: 100,
        cashout: "250",
        tipsGiven: 0,
        buyinEvents: buyinEventsFor(100),
      },
      {
        name: "קובי סעדה",
        buyin: 100,
        cashout: "100",
        tipsGiven: 10,
        buyinEvents: buyinEventsFor(100),
      },
    ];
    const potChips = players.reduce((s, p) => s + playerChips(p, CPS), 0);
    const cashSumChips = players.reduce((s, p) => s + (+p.cashout || 0), 0);
    expect(potChips).toBe(380);
    expect(cashSumChips).toBe(350);
    // פער: 350 − 380 = ‎−30 ג'יטונים = ‎−₪15 — חוסר אמיתי במלואו;
    // 10 ג'יטוני הטיפ של קובי כבר בתוך היציאות ולא מקטינים אותו
    const built = withOwnerConfirm(() =>
      buildNightRecord({
        players,
        cps: CPS,
        cashSumChips,
        potChips,
        startedAt: 1794248775001,
        planSnap: null,
        db: { sessions: [], roster: [] },
        aliases: [],
        tips: [],
        coupleFills: [],
        actionLog: [],
        handOfNight: "",
        savings5: true,
        savingsPot: 10,
        potDraft: "",
        nowMs: () => 1794267679837,
      })
    );
    expect(built.status).toBe("ok");
    const byName = Object.fromEntries(built.rec.entries.map((e) => [e.name, e]));
    // הזוכה היחיד סופג את ה־₪15: 250→220 ג'יטונים, ‎+25→+10₪
    expect(byName["עדן גיל"]).toMatchObject({ amount: 10, chips: 220 });
    expect(byName["קובי סעדה"]).toMatchObject({ amount: -50, chips: 100 });
  });
});

describe("מסלול הפעולה המאושרת (applyOpTip) על שחקן סגור", () => {
  it("ממתין־טיפ היסטורי מאושר על יציאה 500 — היציאה נשארת 500", () => {
    const T0 = 1_700_000_000_000;
    const live0 = {
      players: [
        {
          name: "קובי סעדה",
          buyin: 100,
          cashout: "500",
          buyinEvents: [{ amount: 100, at: T0 }],
        },
      ],
      pendingApprovals: [
        {
          name: "קובי סעדה",
          amount: 300,
          at: T0,
          op: "tip",
          tipBagBefore: [],
          tipLastBefore: null,
          tipFemale: false,
        },
      ],
      applied: {},
      tips: [],
    };
    const out = applyCommands(live0, [{ kind: "approve", name: "קובי סעדה" }], "fx1", 2, {
      knownNames: ["קובי סעדה"],
      now: T0,
    });
    const p = out.live.players.find((x) => x.name === "קובי סעדה");
    expect(p.cashout).toBe("500");
    expect(p.tipsGiven).toBe(300);
    expect((out.live.tips || []).filter((t) => t.name === "קובי סעדה")).toHaveLength(1);
  });
});
