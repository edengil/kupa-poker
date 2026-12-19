/* תהליך־בן לטסט הקבלה של רינדור הכרטיס דרך הפונקציה המשותפת
   (test/cardRenderSharedPath.test.js). לא רץ בסוויטה הרגילה — רק כשהאב
   מריץ אותו במפורש עם CARD_RENDER_CHILD=1, בתהליך vitest נפרד.

   למה vitest ולא node נקי כמו renderCardChild.mjs: היבוא של
   lib/summaryCardPng.js גורר את שרשרת נתוני האפליקציה
   (summaryCard → computeRecords → tipRecords → nightShare →
   "@/lib/potReaders"), וה־alias "@/..." נפתר רק ע"י vitest/Next —
   node נקי לא יכול לטעון את הפונקציה האמיתית בכלל. זו גם הסיבה
   שה־fixture הישן עקף את הפונקציה ושחזר את המסלול ידנית.

   למה תהליך נפרד בכלל: fontconfig נקרא פעם אחת בתהליך, באתחול
   הראשון של libvips — אי אפשר לבדוק "סביבה עוינת" בתהליך שכבר
   טען sharp.

   מצבים (CARD_RENDER_MODE):
     fixed   — קורא ל־renderSummaryCardPng כמו שהיא (היא מפעילה את
               ensureCardFontConfig לפני טעינת sharp).
     control — מאתחל את libvips קודם, תחת ה־FONTCONFIG_FILE העוין
               מהסביבה, ורק אז קורא לפונקציה: האתחול כבר קרה עם
               הקונפיג העוין, אז העברית חייבת לצאת tofu. זה ה־control
               שמוכיח שהטסט רגיש — אם התיקון נשבר, fixed ייראה כמוהו.
     direct  — המסלול הידני הישן (summaryCardData + buildSummaryCardSvg
               + sharp) עם FONTCONFIG_FILE מכוון מראש לקונפיג המצורף:
               הפלט חייב להיות זהה בייטית ל־fixed.

   הפלט: <CARD_RENDER_OUTDIR>/month.png ו־quarter.png — שני ה־scopes
   ש־runPeriodReports מרנדר בפועל (חודשי "m" ורבעוני "q"). */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CHILD = process.env.CARD_RENDER_CHILD === "1";
const MODE = process.env.CARD_RENDER_MODE || "fixed";
const OUTDIR = process.env.CARD_RENDER_OUTDIR || "";

const S = (iso, entries) => ({
  iso,
  y: Number(iso.slice(0, 4)),
  mo: Number(iso.slice(5, 7)),
  d: Number(iso.slice(8, 10)),
  entries: entries.map(([name, amount]) => ({ name, amount })),
});

/* אותם נתונים כמו test/summaryCard.test.js, עם שמות עבריים מלאים —
   ספטמבר 2026 נמצא גם בחודש 9/2026 וגם ברבעון Q3/2026. */
const DB = {
  aliases: {},
  roster: [],
  sessions: [
    S("2026-09-05", [["אבי כהן", 500], ["משה לוי", -300], ["דנה רוזן", -200], ["רון שדה", 150], ["גל אור", -150]]),
    S("2026-09-19", [["משה לוי", 700], ["אבי כהן", -400], ["דנה רוזן", -300], ["רון שדה", -100], ["גל אור", 100]]),
  ],
};

const SCOPES = {
  month: { kind: "month", y: 2026, mo: 9 },
  quarter: { kind: "quarter", y: 2026, q: 3 },
};

describe.skipIf(!CHILD)("תהליך־בן: רינדור דרך renderSummaryCardPng", () => {
  it(`מרנדר חודשי ורבעוני במצב ${MODE}`, async () => {
    expect(OUTDIR).toBeTruthy();
    mkdirSync(OUTDIR, { recursive: true });

    if (MODE === "control") {
      /* אתחול libvips תחת הקונפיג העוין — לפני שהפונקציה המשותפת
         מספיקה להפנות את fontconfig לגופנים המצורפים. */
      const sharp = (await import("sharp")).default;
      await sharp(
        Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="50"><text x="10" y="30" font-family="Arial" font-size="24">אבי כהן</text></svg>`,
          "utf-8"
        )
      )
        .png()
        .toBuffer();
    }

    if (MODE === "direct") {
      const { cardFontConfigPath } = await import("../../lib/cardFontConfig.js");
      process.env.FONTCONFIG_FILE = cardFontConfigPath();
      const { summaryCardData } = await import("../../lib/poker/summaryCard.js");
      const { buildSummaryCardSvg } = await import("../../lib/poker/summaryCardSvg.js");
      const sharp = (await import("sharp")).default;
      for (const [name, scope] of Object.entries(SCOPES)) {
        const data = summaryCardData(DB, scope);
        expect(data, name).toBeTruthy();
        const png = await sharp(Buffer.from(buildSummaryCardSvg(data), "utf-8")).png().toBuffer();
        writeFileSync(path.join(OUTDIR, `${name}.png`), png);
      }
      return;
    }

    const { renderSummaryCardPng } = await import("../../lib/summaryCardPng.js");
    for (const [name, scope] of Object.entries(SCOPES)) {
      const png = await renderSummaryCardPng(DB, scope);
      expect(png, name).toBeTruthy();
      writeFileSync(path.join(OUTDIR, `${name}.png`), png);
    }
  }, 120_000);
});
