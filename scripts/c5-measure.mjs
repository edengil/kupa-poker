/* C5 PoC — מדידת דיוק על צילומי הדמה הסינתטיים.
   שימוש: node scripts/c5-measure.mjs [outJson]
   מה נמדד: צינור הפירוק+הנרמול (visionClientFromText + normalize)
   מול תמליל שעבר סימולציית רעש OCR מבוקרת (simulatedOcr).
   מה לא נמדד: דיוק מודל הראייה החי — יימדד בהרצת Gateway נפרדת.
   ציון לכל מקרה: full (כל השדות נכונים) / partial (חלק) / fail. */
import { writeFile } from "node:fs/promises";
import { extractPaymentConfirmation, visionClientFromText } from "../lib/paymentProof/extract.js";
import { SYNTHETIC_CASES, caseLines } from "../lib/paymentProof/syntheticCases.js";
import { simulateOcrText } from "../lib/paymentProof/simulatedOcr.js";

const rows = [];
for (const [i, c] of SYNTHETIC_CASES.entries()) {
  const cleanText = caseLines(c).join("\n");
  const noisyText = simulateOcrText(cleanText, c.noise, 1000 + i * 17);
  /* ה־visionClient של המדידה "רואה" רק את התמליל המרועש — כמו מודל
     שמתמלל את הצילום. הבייטים הם מציין־מקום לחתימת הצינור. */
  const result = await extractPaymentConfirmation(
    { data: new Uint8Array([1]), mediaType: "image/png" },
    { visionClient: visionClientFromText(noisyText) }
  );
  const checks = {
    name: result.name === c.payerName,
    amount: result.amount === c.amount,
    currency: result.currency === "ILS",
    date: result.date === c.expectedDate,
  };
  const passed = Object.values(checks).filter(Boolean).length;
  const verdict = passed === 4 ? "full" : passed === 0 ? "fail" : "partial";
  rows.push({ id: c.id, app: c.app, noise: c.noise, checks, verdict, confidence: result.confidence, issues: result.issues, got: { name: result.name, amount: result.amount, date: result.date } });
  console.log(`${c.id} ${c.app.padEnd(6)} noise=${c.noise.padEnd(5)} ${verdict.padEnd(7)} conf=${result.confidence} name=${checks.name ? "✓" : "✗"} amount=${checks.amount ? "✓" : "✗"} date=${checks.date ? "✓" : "✗"}${result.issues.length ? " issues=" + result.issues.join(",") : ""}`);
}

const summary = {
  total: rows.length,
  full: rows.filter((r) => r.verdict === "full").length,
  partial: rows.filter((r) => r.verdict === "partial").length,
  fail: rows.filter((r) => r.verdict === "fail").length,
  fieldAccuracy: {
    name: rows.filter((r) => r.checks.name).length,
    amount: rows.filter((r) => r.checks.amount).length,
    currency: rows.filter((r) => r.checks.currency).length,
    date: rows.filter((r) => r.checks.date).length,
  },
};
console.log("\nsummary:", JSON.stringify(summary));
if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify({ summary, rows }, null, 2));
