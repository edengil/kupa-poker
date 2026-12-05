/* פער הערב — ההגדרה הקנונית של עדן (6.12, מבטלת את הנחת 11.11):
   הפער הוא סכום הנטו של הערב, נקודה. טיפ הוא רישום בלבד לסטטיסטיקה
   והג'יטונים שלו תמיד עוברים בין השחקנים — המחלק הוא אחד השחקנים,
   והטיפים חוזרים בתוך ספירת היציאה שלו — לכן הם כבר כלולים בנטו
   ואסור להוסיף אותם בחזרה (ההוספה הישנה ספרה אותם פעמיים והקטינה
   חוסר אמיתי בגובה הטיפים).
   ערב בלי נתוני ג'יטונים (סכום־בלבד) — סכום הנטו כמות שהוא, כמו תמיד. */
import { describe, it, expect } from "vitest";
import { nightGap } from "../lib/nightShare.js";

// נטו גולמי −150₪ (יציאות 450₪ מול קניות 600₪), cps=2
const BASE = {
  id: "gap-tips",
  iso: "2026-11-17",
  cps: 2,
  entries: [
    { name: "אבי כהן", buyin: 300, chips: 400 },
    { name: "משה לוי", buyin: 300, chips: 500 },
  ],
};

describe("nightGap — טיפים לא נכנסים לפער (כלל 6.12)", () => {
  it("בלי טיפים — הפער הוא סכום הנטו הגולמי", () => {
    expect(nightGap(BASE)).toBe(-150);
  });

  it("טיפים רשומים לא משנים את הפער — הם בתוך היציאות", () => {
    const night = {
      ...BASE,
      entries: [
        { name: "אבי כהן", buyin: 300, chips: 400, tipsGiven: 60 },
        { name: "משה לוי", buyin: 300, chips: 500, tipsGiven: 40 },
      ],
    };
    // 100 ג'יטוני טיפ כבר יושבים ביציאות הנספרות — הפער נשאר −150
    expect(nightGap(night)).toBe(-150);
  });

  it("גם טיפים גדולים מהפער לא יוצרים עודף — הפער נשאר סכום הנטו", () => {
    const night = {
      ...BASE,
      entries: [
        { name: "אבי כהן", buyin: 300, chips: 400, tipsGiven: 260 },
        { name: "משה לוי", buyin: 300, chips: 500, tipsGiven: 140 },
      ],
    };
    expect(nightGap(night)).toBe(-150);
  });

  it("ערב סכום־בלבד — סכום הנטו כמות שהוא, גם אם נרשמו טיפים", () => {
    const night = {
      id: "gap-amount-only",
      iso: "2026-11-14",
      entries: [
        { name: "אבי כהן", amount: 100, tipsGiven: 50 },
        { name: "משה לוי", amount: -60 },
        { name: "דוד פרץ", amount: -70 },
      ],
    };
    expect(nightGap(night)).toBe(-30);
  });
});
