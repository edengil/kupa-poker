/* ============================================================================
   פרטיות קופה בהקרנת הצופה — שורת הכיור ב־manualPayments + שורת
   potAllocation בתוכנית השמורה (הכרעת עדן 1.1.2027: «זה חייב להיות
   מוגן ורק לעיניים שלי» → «סגור את זה — סנן את שורת הקופה גם
   מהנתונים»).

   הממצא (אימות פרטיות 1.1.2027): הקרנות הצופה (SQL + JS) הסירו את
   שדות הקופה מהערב, אבל manualSettlement.manualPayments עבר כמו
   שהוא — ובתוכו שורת תשלום הקופה המלאה {to:"קופת חיסכון", from,
   amount}, שהגיעה למכשיר של כל שחקן מחובר דרך public_group.
   הוכח אמפירית על פיקסצ'רת הייצור של 30.12 דרך snapshotForViewer.

   הנעילה כאן (צד ה־JS; שוויון SQL↔JS מלא — בטסט wave7ViewerProjection,
   עם מיגרציה 202701010001 בשרשרת):
   • בכל ערבי ההפרשה האמיתיים מהייצור — שורת הכיור לא קיימת בערב
     המוקרן, ושאר התשלומים הידניים שלמים, כולל שדותיהם (id וכו').
   • האובייקט המקורי (מבט הבעלים) לא משתנה — ההקרנה לא מוטטת קלט.
   • שורת potAllocation בתוכנית שמורה מסוננת מ־payments המוקרן,
     גם כשהיא השורה הלא־שחקנית היחידה בתוכנית.
   ============================================================================ */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { snapshotForViewer } from "../lib/publicShare.js";
import { projectPaymentsForViewer } from "../lib/paymentViewer.js";
import { manualPaymentsForViewer, isPotSinkManualPayment } from "../lib/viewerProjection.js";
import { POT_SINK_NAME } from "../lib/manualSettlement.js";

const load = (iso) =>
  JSON.parse(readFileSync(new URL(`./fixtures/night-${iso}.json`, import.meta.url), "utf8"));

const ALLOCATION_NIGHTS = [
  "2026-11-17",
  "2026-11-24",
  "2026-12-15",
  "2026-12-19",
  "2026-12-26",
  "2026-12-30",
];

const viewSession = (session) =>
  snapshotForViewer({
    data: { sessions: [structuredClone(session)] },
    config: { shareHistory: true },
  }).data.sessions[0];

describe("שורת הכיור ב־manualPayments — הקרנת צופה (ערבי ייצור אמיתיים)", () => {
  for (const iso of ALLOCATION_NIGHTS) {
    it(`${iso}: שורת הקופה מסוננת, שאר התשלומים הידניים שלמים`, () => {
      const session = load(iso);
      const stored = session.manualSettlement.manualPayments;
      const sinkRows = stored.filter((p) => p.to === POT_SINK_NAME);
      expect(sinkRows).toHaveLength(1); // הפיקסצ'רה באמת מכילה שורת כיור

      const viewed = viewSession(session);
      const projected = viewed.manualSettlement.manualPayments;
      expect(projected.some((p) => p.to === POT_SINK_NAME)).toBe(false);
      expect(projected.some((p) => p.pot === true)).toBe(false);
      /* כל שורת שחקן־לשחקן נשמרת במלואה, באותו סדר ובאותם שדות. */
      expect(projected).toEqual(stored.filter((p) => p.to !== POT_SINK_NAME));
    });
  }

  it("30.12: השורה המדויקת מהממצא (מייקי ← קופת חיסכון, 55) לא יוצאת לצופה", () => {
    const viewed = viewSession(load("2026-12-30"));
    const blob = JSON.stringify(viewed.manualSettlement.manualPayments);
    expect(blob).not.toContain(POT_SINK_NAME);
    expect(viewed.manualSettlement.manualPayments).toHaveLength(7);
    expect(
      viewed.manualSettlement.manualPayments.some((p) => p.from === "מייקי" && p.to === "אופיר סנה" && p.amount === 150)
    ).toBe(true);
  });

  it("ההקרנה לא משנה את אובייקט המקור (מבט הבעלים נשאר מלא)", () => {
    const session = load("2026-12-30");
    const before = structuredClone(session);
    viewSession(session);
    expect(session).toEqual(before);
    expect(session.manualSettlement.manualPayments.some((p) => p.to === POT_SINK_NAME)).toBe(true);
  });
});

describe("manualPaymentsForViewer — יחידה", () => {
  it("ערך שאינו מערך חוזר כמו שהוא", () => {
    expect(manualPaymentsForViewer(undefined)).toBeUndefined();
    expect(manualPaymentsForViewer(null)).toBeNull();
    const obj = { 0: { to: POT_SINK_NAME } };
    expect(manualPaymentsForViewer(obj)).toBe(obj);
  });

  it("רשימה בלי שורת כיור חוזרת באותה הפניה", () => {
    const rows = [{ from: "א", to: "ב", amount: 10 }];
    expect(manualPaymentsForViewer(rows)).toBe(rows);
  });

  it("שורה עם דגל pot מסוננת גם אם היעד אינו שם הכיור", () => {
    const rows = [
      { from: "א", to: "קופה", amount: 40, pot: true },
      { from: "א", to: "ב", amount: 10 },
    ];
    expect(manualPaymentsForViewer(rows)).toEqual([{ from: "א", to: "ב", amount: 10 }]);
    expect(isPotSinkManualPayment(rows[0])).toBe(true);
    expect(isPotSinkManualPayment(rows[1])).toBe(false);
    expect(isPotSinkManualPayment(null)).toBe(false);
    expect(isPotSinkManualPayment("קופת חיסכון")).toBe(false);
  });

  it("כל שורות הכיור מסוננות, לא רק הראשונה", () => {
    const rows = [
      { from: "א", to: POT_SINK_NAME, amount: 40 },
      { from: "ב", to: "ג", amount: 10 },
      { from: "ד", to: POT_SINK_NAME, amount: 15 },
    ];
    expect(manualPaymentsForViewer(rows)).toEqual([{ from: "ב", to: "ג", amount: 10 }]);
  });
});

describe("שורת potAllocation בתוכנית שמורה — הקרנת payments לצופה", () => {
  it("שורת הפרשה בין שורות רגילות: מסוננת, הסימונים ממופים מחדש", () => {
    const payments = {
      plan: JSON.stringify([
        { from: "א", to: "ב", amount: 30 },
        { from: "ג", to: "עדן גיל", amount: 5, potAllocation: true },
        { from: "ד", to: "ה", amount: 20 },
      ]),
      paid: { "0": true, "2": true },
      received: { "2": true },
      confirmations: [
        { index: 1, action: "paid", by: "ג", at: "2027-01-01T00:00:00.000Z" },
        { index: 2, action: "paid", by: "ד", at: "2027-01-01T01:00:00.000Z" },
      ],
      potPaid: true,
    };
    const out = projectPaymentsForViewer(payments);
    expect(JSON.parse(out.plan)).toEqual([
      { from: "א", to: "ב", amount: 30 },
      { from: "ד", to: "ה", amount: 20 },
    ]);
    expect(out.paid).toEqual({ "0": true, "1": true });
    expect(out.received).toEqual({ "1": true });
    /* אירוע האישור של שורת ההפרשה נופל; האירוע הרגיל ממופה לאינדקס החדש. */
    expect(out.confirmations).toEqual([
      { index: 1, action: "paid", by: "ד", at: "2027-01-01T01:00:00.000Z" },
    ]);
    expect(out.potPaid).toBeUndefined();
  });

  it("שורת הפרשה היא השורה הלא־שחקנית היחידה: עדיין מסוננת (אין נתיב החזרה־כמו־שהוא)", () => {
    const payments = {
      plan: JSON.stringify([
        { from: "א", to: "ב", amount: 30 },
        { from: "ג", to: "עדן גיל", amount: 5, potAllocation: true },
      ]),
      paid: { "0": true },
      received: {},
      confirmations: [],
    };
    const out = projectPaymentsForViewer(payments);
    expect(JSON.parse(out.plan)).toEqual([{ from: "א", to: "ב", amount: 30 }]);
    expect(out.paid).toEqual({ "0": true });
  });

  it("תוכנית בלי שורות מנהל כלל: חוזרת כמו שהיא (אותה הפניה, בלי potPaid)", () => {
    const payments = {
      plan: JSON.stringify([{ from: "א", to: "ב", amount: 30 }]),
      paid: { "0": true },
      received: {},
      confirmations: [],
    };
    expect(projectPaymentsForViewer(payments)).toBe(payments);
  });
});
