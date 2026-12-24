/* עזרי הפורמט המשותפים (גל שיפורי UI, 25.12.2026): קיבוץ אלפים, אגורות,
   ותאריך ישראלי אחיד בנקודות — נעול כאן כדי ששינוי פורמט עתידי יהיה מכוון. */
import { describe, expect, it } from "vitest";
import { fmt, fmtAmount, fmtDateHe, fmtGap, fmtMoney } from "../lib/poker/format.js";

describe("fmtAmount — קיבוץ ואגורות", () => {
  it("שלמים בלי שבר, עם פסיק לאלפים", () => {
    expect(fmtAmount(0)).toBe("0");
    expect(fmtAmount(350)).toBe("350");
    expect(fmtAmount(1045)).toBe("1,045");
    expect(fmtAmount(1234567)).toBe("1,234,567");
  });

  it("חלק שברי — בדיוק שתי ספרות אגורות", () => {
    expect(fmtAmount(2064.5)).toBe("2,064.50");
    expect(fmtAmount(0.5)).toBe("0.50");
  });

  it("שלילי עם מינוס טיפוגרפי", () => {
    expect(fmtAmount(-530)).toBe("−530");
    expect(fmtAmount(-1234.5)).toBe("−1,234.50");
  });

  it("קלט לא מספרי מתאפס", () => {
    expect(fmtAmount(undefined)).toBe("0");
    expect(fmtAmount("abc")).toBe("0");
  });
});

describe("fmtMoney / fmt / fmtGap", () => {
  it("fmtMoney מוסיף ₪ אחרי המספר", () => {
    expect(fmtMoney(1234)).toBe("1,234 ₪");
    expect(fmtMoney(-50)).toBe("−50 ₪");
  });

  it("fmt שומר על חוזה הסימן הישן + קיבוץ", () => {
    expect(fmt(3609)).toBe("+3,609");
    expect(fmt(-250)).toBe("−250");
    expect(fmt(0)).toBe("0");
  });

  it("fmtGap בלי שינוי התנהגות", () => {
    expect(fmtGap(1200)).toBe("פלוס 1,200");
    expect(fmtGap(-1200)).toBe("חוסר 1,200");
    expect(fmtGap(0)).toBe("0");
  });
});

describe("fmtDateHe — DD.MM.YYYY", () => {
  it("ממחרוזת ISO", () => {
    expect(fmtDateHe("2026-12-20")).toBe("20.12.2026");
    expect(fmtDateHe("2026-01-05")).toBe("05.01.2026");
  });

  it("מ־Date", () => {
    expect(fmtDateHe(new Date(2026, 11, 20))).toBe("20.12.2026");
  });

  it("קלט לא־תקין מוחזר גולמי, לא זורק", () => {
    expect(fmtDateHe("לא-תאריך")).toBe("לא-תאריך");
    expect(fmtDateHe(undefined)).toBe("");
  });
});
