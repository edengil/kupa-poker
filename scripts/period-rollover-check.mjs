#!/usr/bin/env node
/**
 * בדיקת גלגול־תקופה (גל 7) — מריץ את שני טסטי הזהב תלויי־התאריך ומסווג
 * כשלונות: האם הם נובעים מגלגול תקופה בלבד (היום עבר סף תקופה והצילום/
 * ברירת־המחדל מיושנים) או ממשהו אחר שדורש טיפול.
 *
 * טסטים:
 *  1. unit  — test/wave7PeriodGolden.test.js (צילום before-app.json:
 *     רשימות completedMonths/Quarters/Halves/Years על ערבי פיקסצ'ר קבועים)
 *  2. e2e   — e2e/wave7-records-compare.spec.js (גרף ההשוואה בטאב הטבלה;
 *     שנת ההשוואה בברירת־מחדל היא השנה הקלנדרית הנוכחית, ונתוני הזרע
 *     ב־lib/poker/seed.js קבועים — אחרי מעבר שנה בלי ערבים בשנה החדשה
 *     הגרף לא מצויר והטסט נתקע עליו)
 *
 * קודי יציאה:
 *  0 — שני הטסטים עוברים.
 *  2 — יש כשלון, והוא מסווג כגלגול־תקופה בלבד.
 *  1 — יש כשלון שאינו גלגול־תקופה (או שלא ניתן לסווג) — דורש בדיקה.
 *
 * שימוש: node scripts/period-rollover-check.mjs [--unit-only|--e2e-only]
 * פלט: סיכום קריא + שורת VERDICT מכנית בסוף.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
const runUnit = !args.has("--e2e-only");
const runE2e = !args.has("--unit-only");

const stripAnsi = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");

function run(cmd, cmdArgs, timeoutMs) {
  const r = spawnSync(cmd, cmdArgs, {
    cwd: ROOT,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: "1", FORCE_COLOR: "0" },
  });
  return {
    ok: r.status === 0,
    status: r.status,
    out: stripAnsi(`${r.stdout || ""}\n${r.stderr || ""}`),
    timedOut: r.error?.code === "ETIMEDOUT",
  };
}

/* סיווג כשלון ה־unit: בדיף הציפיות של vitest, כל שורת תוכן שנוספה/הוסרה
   חייבת להיות שדה של רשומת תקופה (kind/key/label/y/mo/q/h) או שורת מבנה
   של מערך התקופות. שורת תוכן אחרת (סכומים, שמות, כרטיסים) = לא גלגול. */
const PERIOD_FIELD =
  /^\s*[+-]?\s*"(kind|key|label|y|mo|q|h)":\s*("(month|quarter|half|year)"|"\d{4}(-\d{1,2}|-Q\d|-H\d)?"|"[^"]*·\s*\d{4}"|"\d{4}"|\d+),?\s*$/;
const STRUCTURAL =
  /^\s*[+-]?\s*[\]{}],?\s*$|^\s*[+-]?\s*"(months|quarters|halves|years)":\s*(\[\]|\[)?,?\s*$/;

function classifyUnitFailure(out) {
  const diffLines = out
    .split("\n")
    .filter((l) => /^\s*[+-]\s/.test(l) || /^\s*[+-]\s*"/.test(l));
  const content = diffLines.filter(
    (l) => !STRUCTURAL.test(l.replace(/^[+-]/, (m) => m))
  );
  if (!content.length) return { rollover: false, why: "לא נמצא דיף ציפיות בפלט" };
  const bad = content.filter((l) => !PERIOD_FIELD.test(l.trim()));
  return bad.length
    ? { rollover: false, why: `שורות דיף שאינן רשומות תקופה: ${bad[0].trim()}` }
    : { rollover: true, why: "כל הדיף הוא רשומות תקופה בלבד" };
}

/* סיווג כשלון ה־e2e: חתימת הגלגול היא טיימאאוט בהמתנה לגרף ההשוואה,
   ובתנאי שהשנה הנוכחית באמת ריקה מנתוני הזרע (אחרת הגרף היה מצויר). */
function classifyE2eFailure(out) {
  const chartTimeout =
    out.includes("גרף רווח מצטבר של השחקנים הנבחרים") &&
    /timeout/i.test(out);
  if (!chartTimeout)
    return { rollover: false, why: "הכשלון אינו טיימאאוט על גרף ההשוואה" };
  let maxSeedYear = 0;
  try {
    const seed = readFileSync(join(ROOT, "lib/poker/seed.js"), "utf8");
    for (const m of seed.matchAll(/"iso":\s*"(\d{4})-/g))
      maxSeedYear = Math.max(maxSeedYear, Number(m[1]));
  } catch {
    return { rollover: false, why: "לא ניתן לקרוא את נתוני הזרע לסיווג" };
  }
  const curYear = new Date().getFullYear();
  return curYear > maxSeedYear
    ? {
        rollover: true,
        why: `השנה הנוכחית ${curYear} אחרי שנת הזרע האחרונה ${maxSeedYear} — ברירת־המחדל של שנת ההשוואה ריקה`,
      }
    : {
        rollover: false,
        why: `יש ערבי זרע בשנה הנוכחית ${curYear} — הגרף היה אמור להצטייר`,
      };
}

const results = [];

if (runUnit) {
  const r = run(
    join(ROOT, "node_modules/.bin/vitest"),
    ["run", "test/wave7PeriodGolden.test.js"],
    300_000
  );
  if (r.ok) {
    results.push({ name: "unit wave7PeriodGolden", status: "pass" });
  } else {
    const c = classifyUnitFailure(r.out);
    results.push({
      name: "unit wave7PeriodGolden",
      status: c.rollover ? "rollover" : "fail",
      why: c.why,
    });
  }
}

if (runE2e) {
  const r = run(
    join(ROOT, "node_modules/.bin/playwright"),
    ["test", "e2e/wave7-records-compare.spec.js"],
    600_000
  );
  if (r.ok) {
    results.push({ name: "e2e wave7-records-compare", status: "pass" });
  } else {
    const c = classifyE2eFailure(r.out);
    results.push({
      name: "e2e wave7-records-compare",
      status: c.rollover ? "rollover" : "fail",
      why: c.why,
    });
  }
}

for (const r of results)
  console.log(`${r.status === "pass" ? "✓" : r.status === "rollover" ? "↻" : "✗"} ${r.name}: ${r.status}${r.why ? ` — ${r.why}` : ""}`);

const anyFail = results.some((r) => r.status === "fail");
const anyRollover = results.some((r) => r.status === "rollover");
const verdict = anyFail ? "OTHER-FAILURE" : anyRollover ? "ROLLOVER-ONLY" : "OK";
console.log(`VERDICT: ${verdict}`);
process.exit(verdict === "OK" ? 0 : verdict === "ROLLOVER-ONLY" ? 2 : 1);
