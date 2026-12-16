/* תהליך־בן לרינדור כרטיס בטסט האינטגרציה של גופני הכרטיס.
   מריץ את אותו מסלול כמו lib/summaryCardPng.js (builder + sharp),
   אבל בלי שרשרת היבוא של נתוני האפליקציה — כדי שיוכל לרוץ ב־node נקי.
 *
 * שימוש: node renderCardChild.mjs <fixed|control> <out.png> <topName>
 *   fixed   — מפעיל את ensureCardFontConfig (התיקון) לפני טעינת sharp.
 *   control — בלי התיקון: FONTCONFIG_FILE מהסביבה (עוין/ריק) נשאר בתוקף.
 * ה־FONTCONFIG_FILE ההתחלתי מגיע מהטסט האב — קונפיג עם תיקיית גופנים ריקה,
 * המדמה את סביבת Vercel שבה אין גופני מערכת עם עברית. */
import { writeFileSync } from "node:fs";
import { buildSummaryCardSvg } from "../../lib/poker/summaryCardSvg.js";

const [mode, out, topName] = process.argv.slice(2);

if (mode === "fixed") {
  const { ensureCardFontConfig } = await import("../../lib/cardFontConfig.js");
  if (!ensureCardFontConfig()) {
    console.error("bundled fonts.conf not found");
    process.exit(2);
  }
}

const data = {
  title: "סיכום חודש נובמבר 2026",
  nights: 3,
  players: 5,
  totalMoved: 2350,
  standings: [
    { name: topName, amount: 400 },
    { name: "רון שדה", amount: 50 },
    { name: "משה לוי", amount: 0 },
    { name: "גל אור", amount: -50 },
    { name: "אבי כהן", amount: -400 },
  ],
  bestNight: { name: topName, amount: 900, date: "26.11.26" },
  stormyNight: { moved: 900, date: "26.11.26" },
  mostNights: { name: "אבי כהן", nights: 3 },
};

const sharp = (await import("sharp")).default;
const png = await sharp(Buffer.from(buildSummaryCardSvg(data), "utf-8"))
  .png()
  .toBuffer();
writeFileSync(out, png);
console.log("rendered", mode, out, png.length);
