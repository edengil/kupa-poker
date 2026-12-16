/* אינטגרציית רינדור: בסביבת fontconfig עוינת (תיקיית גופנים ריקה, כמו
   Vercel בלי גופני מערכת) הכרטיס חייב לצאת עם עברית אמיתית בזכות הגופנים
   המצורפים — וב־control (בלי התיקון) הוא יוצא tofu. הרינדור רץ בתהליך־בן
   (test/fixtures/renderCardChild.mjs) כי fontconfig נקרא פעם אחת בתהליך. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { cardFontConfigPath } from "../lib/cardFontConfig.js";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CHILD = path.join(ROOT, "test", "fixtures", "renderCardChild.mjs");
const NAME = "דנה רוזן";

function hostileFontconfig() {
  const dir = mkdtempSync(path.join(tmpdir(), "kupa-fc-hostile-"));
  writeFileSync(
    path.join(dir, "fonts.conf"),
    `<?xml version="1.0"?>\n<fontconfig><dir>${dir}/empty</dir><cachedir>${dir}/cache</cachedir></fontconfig>\n`
  );
  return path.join(dir, "fonts.conf");
}

function renderChild(mode, fontconfigFile, out) {
  execFileSync(process.execPath, [CHILD, mode, out, NAME], {
    env: { ...process.env, FONTCONFIG_FILE: fontconfigFile },
    stdio: "pipe",
    timeout: 60_000,
  });
  return readFileSync(out);
}

async function meanAbsDiff(a, b) {
  const ra = await sharp(a).raw().toBuffer();
  const rb = await sharp(b).raw().toBuffer();
  expect(ra.length).toBe(rb.length);
  let sum = 0;
  for (let i = 0; i < ra.length; i++) sum += Math.abs(ra[i] - rb[i]);
  return sum / ra.length;
}

describe("רינדור כרטיס בסביבה בלי גופני מערכת", () => {
  it("עם התיקון העברית נראית; בלעדיו — tofu; ושני המסלולים זהים לקונפיג הישיר", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "kupa-card-render-"));
    const hostile = hostileFontconfig();

    const fixed = renderChild("fixed", hostile, path.join(dir, "fixed.png"));
    const control = renderChild("control", hostile, path.join(dir, "control.png"));

    // אותו תוכן, סביבה זהה — ההבדל היחיד הוא הגופנים המצורפים.
    // tofu מול גליפים אמיתיים נמדד מקומית כהפרש ממוצע ~4.3 (סף שמרני: 2).
    expect(await meanAbsDiff(fixed, control)).toBeGreaterThan(2);

    // ensureCardFontConfig חייב להפנות בדיוק לקונפיג המצורף: רינדור עם
    // FONTCONFIG_FILE ישיר אליו (בלי ensure) נותן PNG זהה בייטית.
    const direct = renderChild("control", cardFontConfigPath(), path.join(dir, "direct.png"));
    expect(Buffer.compare(fixed, direct)).toBe(0);
  }, 120_000);
});
