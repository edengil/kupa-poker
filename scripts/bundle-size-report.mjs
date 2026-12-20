/* ============================================================================
   דוח גודל בנייה (פריט 5 מתוכנית השיפורים):
   קורא את קבצי ה־.nft.json ש־Next מפיק ב־build (output file tracing) ומדפיס,
   לכל נתיב שרת, כמה בייטים/קבצים באמת ייכנסו לחבילת הפונקציה שלו — כולל
   פירוק נפרד של גופני כרטיס הסיכום (lib/cardFonts) שצורפו ב־26b7d3c דרך
   outputFileTracingIncludes לנתיבי /api/cron-daily ו־/api/reports.

   למה לא @next/bundle-analyzer: הבנייה היא Turbopack (Next 16) והחבילה ההיא
   היא תוסף webpack; `next build --analyze` המובנה מפיק UI אינטראקטיבי,
   לא סיכום טקסטואלי שמתאים ל־CI. ה־.nft.json הוא המקור הסמכותי לגודל
   פונקציות השרת בפריסת Vercel, ולא נדרשת שום תלות חדשה.

   שימוש:  npm run build && npm run size:report
           node scripts/bundle-size-report.mjs --summary <file.md>
   הדוח הוא דיווח בלבד — לא שער: הוא לא נכשל על גודל, רק על build חסר.
   ============================================================================ */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const FONT_MARKER = "lib/cardFonts/";

/** מסכם קובץ .nft.json אחד: סך בייטים, ומתוכם בייטי lib/cardFonts. */
export function summarizeNft(nftPath, files) {
  const dir = path.dirname(nftPath);
  let bytes = 0;
  let fontBytes = 0;
  let missing = 0;
  for (const f of files) {
    let size;
    try {
      size = fs.statSync(path.resolve(dir, f)).size;
    } catch {
      missing++;
      continue;
    }
    bytes += size;
    if (f.replaceAll("\\", "/").includes(FONT_MARKER)) fontBytes += size;
  }
  return { files: files.length, bytes, fontBytes, missing };
}

function walkNft(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkNft(p, out);
    else if (e.name.endsWith(".nft.json")) out.push(p);
  }
  return out;
}

function dirBytes(dir) {
  let total = 0;
  if (!fs.existsSync(dir)) return 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    total += e.isDirectory() ? dirBytes(p) : fs.statSync(p).size;
  }
  return total;
}

export function collectReport(root) {
  const serverDir = path.join(root, ".next", "server");
  if (!fs.existsSync(serverDir)) {
    throw new Error(`no build output at ${serverDir} — run \`npm run build\` first`);
  }
  const rows = walkNft(serverDir)
    .map((nft) => {
      const { files = [] } = JSON.parse(fs.readFileSync(nft, "utf8"));
      const s = summarizeNft(nft, files);
      return {
        route: path.relative(serverDir, nft).replace(/\.nft\.json$/, ""),
        ...s,
      };
    })
    .sort((a, b) => b.bytes - a.bytes);
  return {
    rows,
    staticBytes: dirBytes(path.join(root, ".next", "static")),
    dotNextBytes: dirBytes(path.join(root, ".next")),
  };
}

export function formatReport({ rows, staticBytes, dotNextBytes }) {
  const kib = (n) => (n / 1024).toFixed(1);
  const lines = [
    "## Bundle size report (server function tracing, .nft.json)",
    "",
    "| Route | Traced files | Traced bytes | KiB | cardFonts bytes |",
    "|---|---:|---:|---:|---:|",
    ...rows.map(
      (r) => `| ${r.route} | ${r.files} | ${r.bytes} | ${kib(r.bytes)} | ${r.fontBytes} |`,
    ),
    "",
    `- Routes traced: ${rows.length}`,
    `- .next/static (client assets): ${staticBytes} bytes (${kib(staticBytes)} KiB)`,
    `- .next total: ${dotNextBytes} bytes (${kib(dotNextBytes)} KiB)`,
  ];
  const fontRoutes = rows.filter((r) => r.fontBytes > 0);
  lines.push(
    `- Routes carrying lib/cardFonts: ${fontRoutes.length ? fontRoutes.map((r) => `${r.route} (${r.fontBytes} B)`).join(", ") : "none"}`,
  );
  return lines.join("\n") + "\n";
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const summaryIdx = args.indexOf("--summary");
  // באג שתוקן: כשאין --summary, ‏summaryIdx הוא ‎-1‎ ולכן summaryIdx+1 הוא 0 —
  // התנאי הישן פסל בדיוק את ארגומנט המיקום הראשון וה־root נפל בשקט ל־cwd.
  const rootArg = args.find((a, i) => !a.startsWith("--") && (summaryIdx === -1 || i !== summaryIdx + 1));
  const report = collectReport(rootArg ? path.resolve(rootArg) : process.cwd());
  const text = formatReport(report);
  process.stdout.write(text);
  if (summaryIdx >= 0 && args[summaryIdx + 1]) {
    fs.appendFileSync(args[summaryIdx + 1], text);
  }
}
