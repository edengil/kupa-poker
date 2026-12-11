/* ============================================================================
   גל A5 — יחידת ConfigCat (lib/featureFlags.js):
   מתג־הכיבוי whatsapp-bot-kill-switch הוא שכבה מעל botOn, fail-open מלא:
   דגל דלוק → מושתק; דגל כבוי / לא קיים / מפתח חסר / SDK נכשל → ההתנהגות
   זהה להיום (רק botOn קובע). ה־SDK וה־env ממוקים; שום רשת ושום מפתח אמיתי.
   ============================================================================ */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  sdkKey: "test-sdk-key",
  sdkValue: false,
  getClientThrows: false,
  getValueRejects: false,
  getClientCalls: [],
  getValueCalls: [],
  disposeCalls: 0,
}));

vi.mock("@configcat/sdk", () => ({
  PollingMode: { AutoPoll: "AutoPoll", ManualPoll: "ManualPoll", LazyLoad: "LazyLoad" },
  getClient: (sdkKey, pollingMode, options) => {
    h.getClientCalls.push({ sdkKey, pollingMode, options });
    if (h.getClientThrows) throw new Error("sdk init boom");
    return {
      getValueAsync: async (key, defaultValue) => {
        h.getValueCalls.push({ key, defaultValue });
        if (h.getValueRejects) throw new Error("config fetch boom");
        return h.sdkValue;
      },
      dispose: () => {
        h.disposeCalls += 1;
      },
    };
  },
}));

vi.mock("@/lib/env", () => ({
  envValue: (name) => (name === "CONFIGCAT_SDK_KEY" ? h.sdkKey : ""),
}));

import {
  WHATSAPP_BOT_KILL_SWITCH_FLAG,
  isWhatsAppBotKilled,
  isBotEffectivelyOn,
  effectiveBotOn,
  __resetFeatureFlagsForTests,
} from "../lib/featureFlags.js";

beforeEach(() => {
  __resetFeatureFlagsForTests();
  h.sdkKey = "test-sdk-key";
  h.sdkValue = false;
  h.getClientThrows = false;
  h.getValueRejects = false;
  h.getClientCalls = [];
  h.getValueCalls = [];
  h.disposeCalls = 0;
});

describe("featureFlags — מתג־הכיבוי של ConfigCat (A5)", () => {
  it("שם הדגל הוא whatsapp-bot-kill-switch, והקריאה משתמשת בו עם ברירת־מחדל false", async () => {
    expect(WHATSAPP_BOT_KILL_SWITCH_FLAG).toBe("whatsapp-bot-kill-switch");
    await isWhatsAppBotKilled();
    expect(h.getValueCalls).toEqual([
      { key: "whatsapp-bot-kill-switch", defaultValue: false },
    ]);
  });

  it("הלקוח נוצר פעם אחת (singleton) עם AutoPoll של 60 שניות", async () => {
    await isWhatsAppBotKilled();
    await isWhatsAppBotKilled();
    expect(h.getClientCalls).toHaveLength(1);
    expect(h.getClientCalls[0].sdkKey).toBe("test-sdk-key");
    expect(h.getClientCalls[0].pollingMode).toBe("AutoPoll");
    expect(h.getClientCalls[0].options).toMatchObject({ pollIntervalSeconds: 60 });
  });

  it("דגל דלוק → מושתק, ו־botOn אפקטיבי כבוי גם כשההגדרה דולקת", async () => {
    h.sdkValue = true;
    await expect(isWhatsAppBotKilled()).resolves.toBe(true);
    await expect(isBotEffectivelyOn({ botOn: true })).resolves.toBe(false);
  });

  it("דגל כבוי → לא מושתק, והבוט דולק בדיוק כמו היום", async () => {
    h.sdkValue = false;
    await expect(isWhatsAppBotKilled()).resolves.toBe(false);
    await expect(isBotEffectivelyOn({ botOn: true })).resolves.toBe(true);
    await expect(isBotEffectivelyOn({ botOn: false })).resolves.toBe(false);
  });

  it("ערך שאינו true ממש (מחרוזת/מספר) לא משתיק — רק true בוליאני", async () => {
    h.sdkValue = "true";
    await expect(isWhatsAppBotKilled()).resolves.toBe(false);
  });

  it("כשל בקריאת הדגל (רשת/CDN) → fail-open: לא מושתק, הבוט ממשיך כרגיל", async () => {
    h.getValueRejects = true;
    await expect(isWhatsAppBotKilled()).resolves.toBe(false);
    await expect(isBotEffectivelyOn({ botOn: true })).resolves.toBe(true);
  });

  it("כשל ביצירת לקוח ה־SDK → fail-open, בלי לזרוק", async () => {
    h.getClientThrows = true;
    await expect(isWhatsAppBotKilled()).resolves.toBe(false);
    await expect(isBotEffectivelyOn({ botOn: true })).resolves.toBe(true);
  });

  it("מפתח SDK חסר → לא מושתק, וה־SDK בכלל לא נוצר", async () => {
    h.sdkKey = "";
    await expect(isWhatsAppBotKilled()).resolves.toBe(false);
    await expect(isBotEffectivelyOn({ botOn: true })).resolves.toBe(true);
    expect(h.getClientCalls).toHaveLength(0);
  });

  it("botOn כבוי מלכתחילה → קצר־מעגל: אין קריאת ConfigCat בכלל", async () => {
    h.sdkValue = true;
    await expect(isBotEffectivelyOn({ botOn: false })).resolves.toBe(false);
    await expect(isBotEffectivelyOn({})).resolves.toBe(false);
    await expect(isBotEffectivelyOn(null)).resolves.toBe(false);
    expect(h.getClientCalls).toHaveLength(0);
    expect(h.getValueCalls).toHaveLength(0);
  });

  it("effectiveBotOn הטהור: botOn וגם לא־מושתק", () => {
    expect(effectiveBotOn({ botOn: true }, false)).toBe(true);
    expect(effectiveBotOn({ botOn: true }, true)).toBe(false);
    expect(effectiveBotOn({ botOn: false }, false)).toBe(false);
    expect(effectiveBotOn(null, false)).toBe(false);
  });
});
