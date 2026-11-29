/* ============================================================================
   גל Whapi 2 — חיזוק שרשרת ההדלקה: כשל בשטיפת botOn מהאפליקציה
   (flushStore מחזיר false או זורק) נרשם כמשואת diag ייעודית
   config-boton-flush-fail — לא עוד כשל שקט שמשאיר ערב בלי בוט.
   ============================================================================ */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  flushResult: true,
  flushThrows: false,
  beacons: [],
}));

vi.mock("../lib/store", () => ({
  store: {
    get: async () => null,
    set: async () => true,
  },
  flushStore: async () => {
    if (h.flushThrows) throw new Error("network down");
    return h.flushResult;
  },
}));
vi.mock("../lib/diagReport.js", () => ({
  reportBeacon: (kind, detail) => h.beacons.push({ kind, detail }),
  reportDiag: () => {},
}));

import { setConfig, getConfig } from "../lib/poker/config.js";

beforeEach(() => {
  h.beacons = [];
  h.flushResult = true;
  h.flushThrows = false;
});

describe("setConfig botOn — כשל שטיפה", () => {
  it("flush מחזיר false → משואת config-boton-flush-fail", async () => {
    h.flushResult = false;
    await setConfig({ botOn: true });
    expect(getConfig().botOn).toBe(true); // המטמון המקומי התעדכן כרגיל
    expect(h.beacons).toEqual([
      { kind: "config-boton-flush-fail", detail: expect.stringContaining("botOn=true") },
    ]);
  });

  it("flush זורק → אותה משואה, בלי לזרוק הלאה", async () => {
    h.flushThrows = true;
    await expect(setConfig({ botOn: false })).resolves.toBeUndefined();
    expect(h.beacons).toHaveLength(1);
    expect(h.beacons[0].kind).toBe("config-boton-flush-fail");
  });

  it("flush מצליח → אין משואה; כתיבה בלי botOn לא שוטפת ולא מדווחת", async () => {
    await setConfig({ botOn: true });
    expect(h.beacons).toHaveLength(0);
    h.flushResult = false;
    await setConfig({ defaultBuyin: 75 });
    expect(h.beacons).toHaveLength(0);
  });
});
