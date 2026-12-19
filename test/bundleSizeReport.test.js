/* דוח גודל הבנייה (פריט 5): summarizeNft חייב לספור בייטים אמיתיים מהדיסק
   ולבודד את חלק ה־lib/cardFonts — זה המספר שמודד את מחיר הגופנים המצורפים. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { collectReport, formatReport, summarizeNft } from "../scripts/bundle-size-report.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bundle-size-report-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function write(rel, size) {
  const p = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, Buffer.alloc(size));
  return p;
}

describe("summarizeNft", () => {
  it("counts total bytes and isolates lib/cardFonts bytes", () => {
    write("lib/cardFonts/Rubik-Regular.ttf", 100);
    write("lib/other.js", 40);
    fs.mkdirSync(path.join(tmp, "sub"), { recursive: true });
    const nft = path.join(tmp, "sub", "route.js.nft.json");
    const s = summarizeNft(nft, [
      "../lib/cardFonts/Rubik-Regular.ttf",
      "../lib/other.js",
      "../lib/missing.js",
    ]);
    expect(s).toEqual({ files: 3, bytes: 140, fontBytes: 100, missing: 1 });
  });
});

describe("collectReport + formatReport", () => {
  it("throws when there is no build output", () => {
    expect(() => collectReport(path.join(tmp, "nope"))).toThrow(/run `npm run build` first/);
  });

  it("reports routes sorted by size with the cardFonts line", () => {
    const root = path.join(tmp, "proj");
    const server = path.join(root, ".next", "server", "app", "api", "reports");
    fs.mkdirSync(server, { recursive: true });
    fs.mkdirSync(path.join(root, ".next", "static"), { recursive: true });
    fs.writeFileSync(path.join(root, ".next", "static", "chunk.js"), Buffer.alloc(7));
    const font = path.join(root, "lib", "cardFonts", "NotoEmoji.ttf");
    fs.mkdirSync(path.dirname(font), { recursive: true });
    fs.writeFileSync(font, Buffer.alloc(11));
    fs.writeFileSync(
      path.join(server, "route.js.nft.json"),
      JSON.stringify({ version: 1, files: ["../../../../../lib/cardFonts/NotoEmoji.ttf"] }),
    );
    const report = collectReport(root);
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0].fontBytes).toBe(11);
    expect(report.staticBytes).toBe(7);
    const text = formatReport(report);
    expect(text).toContain("app/api/reports/route.js");
    expect(text).toContain("Routes carrying lib/cardFonts");
  });
});
