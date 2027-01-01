/* רגרסיית באג 1.1.2027 — ערב 30.12.2026 האמיתי מייצור (fixture):
   עדן סימן ידנית שדור לירז (חייב 35) מעביר לאופיר סנה, ובכרטיס האישורים
   הופיעה פתאום גם שורת «דור לירז מעביר 50 לקופת החיסכון». שורש הבאג:
   התשלום הידני האמיתי לקופה (מייקי → קופת חיסכון 55) נשמר בתוכנית בלי
   דגל pot, אז הענף המוקפא לא זיהה אותו כשורת הקופה ושיחזר שורה שנייה —
   סכום מה«בפועל» הערוך (50) ונושא מחישוב־רפאים (החלוקה הידנית נכשלה
   בוולידציה כי ה«בפועל» ירד מ־55 ל־50, והמנוע חילק מאפס ודור יצא ראשון
   לממן את הקופה). הכסף עצמו תמיד היה תקין: מייקי 55 לקופה, דור 35
   לאופיר. הטסטים נועלים את התיקון:
   1. שורת קופה אחת בלבד — מייקי 55; דור מופיע רק בהעברה לאופיר.
   2. סימוני השחקנים ממופים נכון אחרי חילוץ השורה מתוך הרשימה.
   3. טקסט החלוקה לקבוצה לא כולל את שורת הקופה.
   4. תשלום ידני לקופה ב־resolver נושא דגל pot (אין יותר שורות כיור
      לא־מסומנות בתוכניות חדשות).
   5. כשאין שורת קופה שמורה והחישוב־מחדש ב־manualError — הנושא המשוחזר
      הוא עדן, לעולם לא שחקן מתוכנית־הרפאים.
   6. עריכת «בפועל» מתחת לתשלום ידני לקופה מייצרת אזהרה בנקודת העריכה. */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { paymentPlan } from "../lib/paymentPlanCore.js";
import { resolveSettlement, settlementTextForSession, POT_SINK_NAME } from "../lib/nightShare.js";
import { adminSessionConfirmations } from "../lib/nightConfirmations.js";
import { potActualEditWarning } from "../lib/poker/potEdits.js";

const session = JSON.parse(readFileSync(new URL("./fixtures/night-2026-12-30.json", import.meta.url), "utf8"));

describe("ערב 30.12.2026 — שורת הקופה של התשלום הידני", () => {
  it("paymentPlan: שורת קופה אחת — מייקי 55; דור רק 35 לאופיר", () => {
    const plan = paymentPlan(session);
    expect(plan.frozen).toBe(true);
    expect(plan.transfers).toHaveLength(7);
    expect(plan.transfers.some((t) => t.to === POT_SINK_NAME)).toBe(false);
    const dor = plan.transfers.filter((t) => t.from === "דור לירז");
    expect(dor).toEqual([expect.objectContaining({ to: "אופיר סנה", amount: 35 })]);
    expect(plan.potTransfer).toEqual(
      expect.objectContaining({ from: "מייקי", to: POT_SINK_NAME, amount: 55, pot: true })
    );
  });

  it("paymentPlan: כל סימוני השחקנים שרדו את חילוץ השורה (מיפוי אינדקסים)", () => {
    const plan = paymentPlan(session);
    expect(plan.transfers).toHaveLength(7);
    plan.transfers.forEach((_, i) => expect(plan.paid[i]).toBe(true));
    expect(plan.potPaid).toBe(true);
  });

  it("כרטיס האישורים למנהל: 8 שורות, אחת מהן שורת הקופה של מייקי, הכול סגור", () => {
    const view = adminSessionConfirmations(session);
    expect(view.rows).toHaveLength(8);
    const potRows = view.rows.filter((r) => r.pot);
    expect(potRows).toHaveLength(1);
    expect(potRows[0]).toEqual(
      expect.objectContaining({ from: "מייקי", to: "עדן גיל", amount: 55, closed: true })
    );
    expect(view.rows.some((r) => r.pot && r.from === "דור לירז")).toBe(false);
    expect(view.closedCount).toBe(8);
  });

  it("טקסט החלוקה לקבוצה לא כולל את שורת הקופה", () => {
    const text = settlementTextForSession(session, { manager: true });
    expect(text).not.toContain(POT_SINK_NAME);
    expect(text).toContain("דור לירז מעביר 35 לאופיר סנה");
  });

  it("הבאנר על החלוקה הידנית שלא נטענה נשאר — הוא אמת על הנתונים, לא הבאג", () => {
    const plan = paymentPlan(session);
    expect(plan.problems.some((p) => p.includes("החלוקה הידנית לא נטענה"))).toBe(true);
  });
});

describe("התיקון בשורש — resolver ומסלול חי", () => {
  /* אותו ערב עם ה«בפועל» כפי שהיה לפני העריכה (55): החלוקה הידנית
     נטענת, והתשלום הידני לקופה חייב לשאת דגל pot בפלט ה־resolver. */
  const atActual55 = {
    ...session,
    savingsPotActual: 55,
    manualSettlement: { ...session.manualSettlement, frozenActual: 55 },
  };

  it("resolveSettlement: תשלום ידני לכיור מסומן pot:true", () => {
    const r = resolveSettlement(atActual55);
    expect(r.manualError).toBeNull();
    const sink = r.transfers.filter((t) => t.to === POT_SINK_NAME);
    expect(sink).toHaveLength(1);
    expect(sink[0]).toEqual(expect.objectContaining({ from: "מייקי", amount: 55, pot: true }));
  });

  it("paymentPlan חי (בלי סימונים): שורת הקופה היא מייקי 55 ולא שורת שחקן", () => {
    const { payments, ...noMarks } = atActual55;
    const plan = paymentPlan(noMarks);
    expect(plan.transfers.some((t) => t.to === POT_SINK_NAME)).toBe(false);
    expect(plan.potTransfer).toEqual(
      expect.objectContaining({ from: "מייקי", to: POT_SINK_NAME, amount: 55, pot: true })
    );
  });
});

describe("הגנת השחזור — manualError לא מספק נושא", () => {
  it("אין שורת קופה בתוכנית השמורה + חישוב נכשל → הנושא המשוחזר הוא עדן", () => {
    const stored = JSON.parse(session.payments.plan).filter((t) => t.to !== POT_SINK_NAME);
    const noPotRow = {
      ...session,
      payments: {
        ...session.payments,
        plan: JSON.stringify(stored),
        paid: { 0: true, 1: true, 2: true, 3: true, 4: true, 5: true, 6: true },
        confirmations: (session.payments.confirmations || []).filter((e) => e.pot),
      },
    };
    const plan = paymentPlan(noPotRow);
    expect(plan.potTransfer).toEqual(
      expect.objectContaining({ from: "עדן גיל", to: POT_SINK_NAME, amount: 50, pot: true })
    );
  });
});

describe("אזהרת עריכת «בפועל» מתחת לתשלום ידני לקופה", () => {
  it("«בפועל» 50 מתחת לתשלום 55 → אזהרה; 55 ומעלה → אין אזהרה", () => {
    const warning = potActualEditWarning(session, 50);
    expect(warning).toContain("55");
    expect(potActualEditWarning(session, 55)).toBeNull();
    expect(potActualEditWarning(session, 60)).toBeNull();
    expect(potActualEditWarning(session, 0)).toBeNull();
  });

  it("ערב בלי תשלום ידני לקופה → אין אזהרה", () => {
    const plain = { manualSettlement: { manualPayments: [{ from: "א", to: "ב", amount: 100 }] } };
    expect(potActualEditWarning(plain, 10)).toBeNull();
    expect(potActualEditWarning({}, 10)).toBeNull();
  });
});
