/* נעילה לבאג כרטיס־הסיכום־tofu: הגופנים המצורפים חייבים לכסות עברית,
   והקונפיג חייב להישאר מחווט. ראו lib/cardFonts/README.md. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { cardFontConfigPath } from "../lib/cardFontConfig.js";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FONTS_DIR = path.join(ROOT, "lib", "cardFonts");

/** קורא cmap מינימלי (פורמטים 4 ו־12) מקובץ TTF — מחזיר Set של codepoints. */
function readCmap(file) {
  const buf = readFileSync(file);
  const u16 = (o) => buf.readUInt16BE(o);
  const u32 = (o) => buf.readUInt32BE(o);
  const numTables = u16(4);
  let cmapOff = -1;
  let os2Off = -1;
  let nameOff = -1;
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    const tag = buf.toString("ascii", rec, rec + 4);
    if (tag === "cmap") cmapOff = u32(rec + 8);
    if (tag === "OS/2") os2Off = u32(rec + 8);
    if (tag === "name") nameOff = u32(rec + 8);
  }
  if (cmapOff < 0) throw new Error(`no cmap in ${file}`);
  const cps = new Set();
  const nSub = u16(cmapOff + 2);
  for (let s = 0; s < nSub; s++) {
    const subOff = cmapOff + u32(cmapOff + 4 + s * 8 + 4);
    const fmt = u16(subOff);
    if (fmt === 12) {
      const nGroups = u32(subOff + 12);
      for (let g = 0; g < nGroups; g++) {
        const go = subOff + 16 + g * 12;
        const start = u32(go);
        const end = u32(go + 4);
        for (let cp = start; cp <= end; cp++) cps.add(cp);
      }
    } else if (fmt === 4) {
      const segCount = u16(subOff + 6) / 2;
      const endBase = subOff + 14;
      const startBase = endBase + 2 * segCount + 2;
      for (let g = 0; g < segCount; g++) {
        const end = u16(endBase + g * 2);
        const start = u16(startBase + g * 2);
        if (start === 0xffff && end === 0xffff) continue;
        for (let cp = start; cp <= end; cp++) cps.add(cp);
      }
    }
  }
  const weight = os2Off >= 0 ? u16(os2Off + 4) : null;
  let family = null;
  let typoStyle = null;
  if (nameOff >= 0) {
    const count = u16(nameOff + 2);
    const storage = nameOff + u16(nameOff + 4);
    for (let i = 0; i < count; i++) {
      const rec = nameOff + 6 + i * 12;
      const platform = u16(rec);
      const nid = u16(rec + 6);
      const len = u16(rec + 8);
      const off = u16(rec + 10);
      if (platform !== 3 || (nid !== 1 && nid !== 17)) continue;
      // מחרוזות name של פלטפורמה 3 הן UTF-16BE — מחליפים זוגות בתים ל־LE
      const val = Buffer.from(buf.subarray(storage + off, storage + off + len));
      for (let j = 0; j + 1 < val.length; j += 2) [val[j], val[j + 1]] = [val[j + 1], val[j]];
      const text = val.toString("utf16le");
      if (nid === 1) family = text;
      if (nid === 17) typoStyle = text;
    }
  }
  return { cps, weight, family, typoStyle };
}

const HEBREW = Array.from({ length: 0x05ea - 0x05d0 + 1 }, (_, i) => 0x05d0 + i);

describe("גופני הכרטיס המצורפים — כיסוי גליפים", () => {
  it.each([
    ["Rubik-Regular.ttf", 400],
    ["Rubik-Bold.ttf", 700],
    ["Rubik-ExtraBold.ttf", 800],
  ])("%s מכסה עברית מלאה, לטינית וסימני הכרטיס", (file, weight) => {
    const { cps, weight: w, family } = readCmap(path.join(FONTS_DIR, file));
    expect(family).toBe("Rubik");
    expect(w).toBe(weight);
    for (const cp of HEBREW) expect(cps.has(cp), `U+${cp.toString(16)}`).toBe(true);
    for (const cp of [0x20aa, 0x2014, 0x00b7, 0x2212]) {
      expect(cps.has(cp), `U+${cp.toString(16)}`).toBe(true);
    }
    for (const ch of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789") {
      expect(cps.has(ch.codePointAt(0)), ch).toBe(true);
    }
  });

  it("NotoEmoji מכסה את כל סמלי הכרטיס", () => {
    const { cps } = readCmap(path.join(FONTS_DIR, "NotoEmoji.ttf"));
    for (const cp of [0x1f3c6, 0x1f947, 0x1f948, 0x1f949, 0x1f525, 0x1f329, 0x1f3af, 0x2660, 0xfe0f]) {
      expect(cps.has(cp), `U+${cp.toString(16)}`).toBe(true);
    }
  });
});

describe("חיווט הקונפיג", () => {
  it("fonts.conf נמצא ו־cardFontConfigPath מאתר אותו", () => {
    const p = cardFontConfigPath();
    expect(p).toBeTruthy();
    expect(p.replaceAll("\\", "/")).toMatch(/lib\/cardFonts\/fonts\.conf$/);
    const conf = readFileSync(p, "utf-8");
    expect(conf).toContain("Rubik");
  });

  it("next.config עוקב אחרי קבצי הגופנים לשני נתיבי הרינדור", () => {
    const cfg = readFileSync(path.join(ROOT, "next.config.mjs"), "utf-8");
    expect(cfg).toContain("outputFileTracingIncludes");
    expect(cfg).toContain('"/api/cron-daily"');
    expect(cfg).toContain('"/api/reports"');
    expect(cfg).toContain("lib/cardFonts");
  });

  it("summaryCardPng טוען sharp עצלנית אחרי ensureCardFontConfig (אין import סטטי)", () => {
    const src = readFileSync(path.join(ROOT, "lib", "summaryCardPng.js"), "utf-8");
    expect(src).not.toMatch(/^import sharp /m);
    expect(src).toContain("ensureCardFontConfig");
    expect(src.indexOf("ensureCardFontConfig()")).toBeLessThan(src.indexOf('import("sharp")'));
  });
});
