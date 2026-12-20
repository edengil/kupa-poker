/* ============================================================================
   גל Whapi 2 — חיזוק שרשרת ההדלקה: כשל בשטיפת botOn מהאפליקציה
   (flushStore מחזיר false או זורק) לא זורק הלאה ולא חוסם את עדכון
   המטמון המקומי — הכתיבה נשארת ב־pending ותנסה שוב בטעינה הבאה.
   (עד הסרת בילד האבחון ב־ג.3 הכשל גם דווח כמשואת diag
   ‏config-boton-flush-fail; המשואה והתראת המייל שעליה הוסרו עם הבילד.)
   ============================================================================ */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  flushResult: true,
  flushThrows: false,
  flushCalls: 0,
}));

vi.mock("../lib/store", () => ({
  store: {
    get: async () => null,
    set: async () => true,
  },
  flushStore: async () => {
    h.flushCalls += 1;
    if (h.flushThrows) throw new Error("network down");
    return h.flushResult;
  },
}));

import { setConfig, getConfig } from "../lib/poker/config.js";

beforeEach(() => {
  h.flushResult = true;
  h.flushThrows = false;
  h.flushCalls = 0;
});

describe("setConfig botOn — כשל שטיפה", () => {
  it("flush מחזיר false → בלי לזרוק, והמטמון המקומי מתעדכן כרגיל", async () => {
    h.flushResult = false;
    await expect(setConfig({ botOn: true })).resolves.toBeUndefined();
    expect(getConfig().botOn).toBe(true);
    expect(h.flushCalls).toBe(1);
  });

  it("flush זורק → בלי לזרוק הלאה", async () => {
    h.flushThrows = true;
    await expect(setConfig({ botOn: false })).resolves.toBeUndefined();
    expect(getConfig().botOn).toBe(false);
    expect(h.flushCalls).toBe(1);
  });

  it("flush מצליח → נשטף פעם אחת; כתיבה בלי botOn לא שוטפת", async () => {
    await setConfig({ botOn: true });
    expect(h.flushCalls).toBe(1);
    await setConfig({ defaultBuyin: 75 });
    expect(h.flushCalls).toBe(1);
  });
});
