/* קבלה קבועה לרינדור כרטיס הסיכום דרך הפונקציה המשותפת (פריט 8).

   מפת הנתיבים (אומת מול הקוד ב־26b7d3c):
     /api/reports (ידני) ─┐
                          ├─ runPeriodReports (lib/runPeriodReports.js)
     /api/cron-daily ─────┘    └─ renderSummaryCardPng (lib/summaryCardPng.js)
                                    └─ summaryCardData + buildSummaryCardSvg
                                       + sharp עצלן אחרי ensureCardFontConfig
   שני נתיבי היצירה עוברים באותה פונקציה בדיוק, ורק לשני scopes:
   חודשי (m → month) ורבעוני (q → quarter).

   הפער שהטסט הזה סוגר: טסט הרינדור הוותיק (cardFontRender.test.js)
   מרנדר בתהליך־בן node נקי דרך שחזור ידני של המסלול
   (buildSummaryCardSvg + sharp), כי node נקי לא יכול לטעון את
   summaryCardPng (ה־alias "@/..." בשרשרת היבוא שלו). כלומר
   הפונקציה המשותפת עצמה — סדר ensure־לפני־sharp, חיווט
   summaryCardData, החזרת ה־PNG — לא רונדרה באף טסט, וכל הטסטים של
   runPeriodReports מחליפים אותה ב־mock שמחזיר null. שבירה בתוכה
   הייתה עוברת את כל הסוויטה ומחזירה את ה־tofu בייצור.

   כאן הרינדור רץ בתהליך־בן vitest (test/fixtures/renderSharedCardChild.test.js)
   שקורא לפונקציה האמיתית, תחת fontconfig עוין (תיקיית גופנים ריקה,
   כמו Vercel), לשני ה־scopes:
     fixed   — הפונקציה כמו שהיא: עברית אמיתית.
     control — libvips אותחל קודם תחת הקונפיג העוין: tofu.
               ההפרש fixed↔control הוא בדיקת הגליפים (לא tofu).
     direct  — המסלול הידני עם הקונפיג המצורף מההתחלה: חייב להיות
               זהה בייטית ל־fixed — הוכחה שהפונקציה נוחתת בדיוק על
               הגופנים המצורפים. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const VITEST = path.join(ROOT, "node_modules", "vitest", "vitest.mjs");
const CHILD_SPEC = path.join("test", "fixtures", "renderSharedCardChild.test.js");
const SCOPES = ["month", "quarter"];

function hostileFontconfig() {
  const dir = mkdtempSync(path.join(tmpdir(), "kupa-fc-hostile-shared-"));
  writeFileSync(
    path.join(dir, "fonts.conf"),
    `<?xml version="1.0"?>\n<fontconfig><dir>${dir}/empty</dir><cachedir>${dir}/cache</cachedir></fontconfig>\n`
  );
  return path.join(dir, "fonts.conf");
}

function renderViaShared(mode, fontconfigFile) {
  const outDir = mkdtempSync(path.join(tmpdir(), `kupa-card-shared-${mode}-`));
  execFileSync(process.execPath, [VITEST, "run", CHILD_SPEC], {
    cwd: ROOT,
    env: {
      ...process.env,
      FONTCONFIG_FILE: fontconfigFile,
      CARD_RENDER_CHILD: "1",
      CARD_RENDER_MODE: mode,
      CARD_RENDER_OUTDIR: outDir,
    },
    stdio: "pipe",
    timeout: 240_000,
  });
  const out = {};
  for (const scope of SCOPES) {
    const p = path.join(outDir, `${scope}.png`);
    expect(existsSync(p), `${mode}/${scope}.png נוצר`).toBe(true);
    out[scope] = readFileSync(p);
  }
  return out;
}

async function meanAbsDiff(a, b) {
  const ra = await sharp(a).raw().toBuffer();
  const rb = await sharp(b).raw().toBuffer();
  expect(ra.length).toBe(rb.length);
  let sum = 0;
  for (let i = 0; i < ra.length; i++) sum += Math.abs(ra[i] - rb[i]);
  return sum / ra.length;
}

describe("מפת הנתיבים: שני נתיבי היצירה מתכנסים לפונקציה הנבדקת", () => {
  const read = (rel) => readFileSync(path.join(ROOT, rel), "utf-8");

  it("/api/reports ו־/api/cron-daily שניהם קוראים ל־runPeriodReports", () => {
    expect(read("app/api/reports/route.js")).toContain("runPeriodReports");
    expect(read("app/api/cron-daily/route.js")).toContain("runPeriodReports");
  });

  it("runPeriodReports מרנדר רק דרך renderSummaryCardPng המשותפת", () => {
    const src = read("lib/runPeriodReports.js");
    expect(src).toContain("renderSummaryCardPng");
    expect(src).toContain('from "@/lib/summaryCardPng"');
  });
});

describe("רינדור דרך renderSummaryCardPng בסביבה בלי גופני מערכת", () => {
  it("חודשי ורבעוני: עם התיקון עברית אמיתית, ב־control ‏— tofu, וזהה בייטית למסלול הישיר", async () => {
    const hostile = hostileFontconfig();

    const fixed = renderViaShared("fixed", hostile);
    const control = renderViaShared("control", hostile);
    const direct = renderViaShared("direct", hostile);

    for (const scope of SCOPES) {
      // PNG תקין במידות הכרטיס
      expect(fixed[scope].subarray(1, 4).toString("ascii")).toBe("PNG");
      const meta = await sharp(fixed[scope]).metadata();
      expect([meta.width, meta.height]).toEqual([1080, 1080]);

      // גליפים עבריים אמיתיים, לא tofu: אותו תוכן ואותה סביבה —
      // ההבדל היחיד הוא הגופנים המצורפים. (בטסט הוותיק נמדד ~4.3;
      // סף שמרני: 2.)
      expect(await meanAbsDiff(fixed[scope], control[scope]), scope).toBeGreaterThan(2);

      // הפונקציה המשותפת נוחתת בדיוק על הקונפיג המצורף
      expect(Buffer.compare(fixed[scope], direct[scope]), scope).toBe(0);
    }
  }, 600_000);
});
