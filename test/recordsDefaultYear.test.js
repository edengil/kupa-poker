/* תרופה א׳ לכשלון wave7-records-compare (אושרה 1.1.2027): ברירת־המחדל של
   שנת ההשוואה ושל שנת היריבויות בטאב השיאים הייתה השנה הקלנדרית הנוכחית,
   כך שבינואר — לפני ערב ראשון השנה — שני המקטעים נפתחו על שנה ריקה
   (וה־e2e חיכה 90 שניות לגרף שלא מצויר). הבדיקות מעגנות: ברירת־המחדל
   היא השנה הנוכחית אם יש בה ערבים, אחרת השנה האחרונה עם ערבים;
   בחירה מפורשת של המשתמש עדיין מכובדת (נבדק דרך ה־state בלבד —
   כאן רק ברירת־המחדל). */
import React from "react";
import { renderToString } from "react-dom/server";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { RecordsTab } from "../components/poker/RecordsTab.jsx";

const night = (iso, y, mo, d, a, b) => ({
  iso,
  y,
  mo,
  d,
  entries: [
    { name: "אבי", amount: a },
    { name: "משה", amount: b },
  ],
});

/* שלושה ערבים משותפים לאותו זוג — גם מעל מינימום היריבויות (3). */
const db2026 = () => ({
  aliases: {},
  sessions: [
    night("2026-09-05", 2026, 9, 5, 100, -100),
    night("2026-09-12", 2026, 9, 12, -50, 50),
    night("2026-09-19", 2026, 9, 19, 200, -200),
  ],
});

const db2026and2027 = () => ({
  aliases: {},
  sessions: [
    ...db2026().sessions,
    night("2027-01-03", 2027, 1, 3, 80, -80),
    night("2027-01-10", 2027, 1, 10, -30, 30),
    night("2027-01-17", 2027, 1, 17, 60, -60),
  ],
});

/* renderToString מפריד בין טקסט סטטי לביטוי עם <!-- --> — מנרמלים לפני הבדיקה. */
const render = (db) =>
  renderToString(React.createElement(RecordsTab, { db })).replace(/<!-- -->/g, "");

describe("RecordsTab — שנת ברירת־מחדל עם ערבים", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-15T12:00:00"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("אין ערבים בשנה הנוכחית — ההשוואה והיריבויות נופלות לשנה האחרונה עם ערבים", () => {
    const html = render(db2026());
    expect(html).toContain("השוואת שחקנים · 2026");
    expect(html).toContain("ראש בראש · 2026");
    expect(html).not.toContain("אין מספיק ערבים בתקופה הזאת בשביל גרף השוואה");
    expect(html).not.toContain("אין ערבים מתועדים ב־2027");
  });

  it("יש ערבים בשנה הנוכחית — היא נשארת ברירת־המחדל", () => {
    const html = render(db2026and2027());
    expect(html).toContain("השוואת שחקנים · 2027");
    expect(html).toContain("ראש בראש · 2027");
  });
});
