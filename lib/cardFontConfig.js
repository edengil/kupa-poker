/* הפניית fontconfig לגופנים המצורפים של כרטיס הסיכום (lib/cardFonts).
 *
 * למה: רינדור ה־SVG של הכרטיס בשרת (sharp → librsvg → fontconfig) תלוי
 * בגופני סביבת הריצה. ב־Vercel/Lambda אין גופן מערכתי עם כיסוי עברי,
 * והטקסט העברי של הכרטיס יצא כמלבני tofu (הספרות הלטיניות שרדו).
 * הפתרון: fonts.conf מצורף שמכיר רק את הגופנים שב־lib/cardFonts
 * (Rubik עם עברית + Noto Emoji לסמלים), עם alias של Arial אליו —
 * כך שה־SVG עצמו לא משתנה והרינדור זהה בכל סביבה.
 *
 * למה @font-face בתוך ה־SVG לא עובד: librsvg מתעלם ממנו לחלוטין
 * (תכונה שלא יושמה מעולם) — נבדק ונמדד. לא לנסות שוב.
 *
 * תזמון קריטי: fontconfig נקרא פעם אחת בתהליך, באתחול הראשון של
 * libvips — כלומר ביבוא הראשון של sharp. לכן ensureCardFontConfig
 * חייב לרוץ לפני כל import של sharp, ו־summaryCardPng טוען את sharp
 * באופן עצלן (dynamic import) רק אחרי הקריאה כאן. זהו יבוא ה־sharp
 * היחיד בריפו, אז ההשפעה תחומה לכרטיס. */

import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CONF_REL = path.join("lib", "cardFonts", "fonts.conf");

/** נתיב מוחלט ל־fonts.conf המצורף, או null אם לא נמצא (רינדור מושפע־סביבה, כמו פעם). */
export function cardFontConfigPath() {
  const candidates = [
    // ב־Vercel: cwd הוא שורש הפונקציה, והקבצים המצורפים (outputFileTracingIncludes)
    // נשמרים בנתיב היחסי שלהם מהפרויקט.
    path.join(process.cwd(), CONF_REL),
    // בפיתוח/טסטים: יחסית לקובץ הזה (lib/).
    path.join(path.dirname(fileURLToPath(import.meta.url)), "cardFonts", "fonts.conf"),
  ];
  for (const c of candidates) if (existsSync(c)) return c;
  return null;
}

let applied = false;

/**
 * מפנה את FONTCONFIG_FILE לקונפיג המצורף. חובה לקרוא לפני טעינת sharp.
 * @returns {boolean} האם הקונפיג הופעל (false = הקבצים חסרים, ממשיכים כמו פעם)
 */
export function ensureCardFontConfig() {
  if (applied) return true;
  const conf = cardFontConfigPath();
  if (!conf) return false;
  process.env.FONTCONFIG_FILE = conf;
  applied = true;
  return true;
}
