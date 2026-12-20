import { describe, it, expect } from "vitest";
import {
  simpleAnalyticsEnabled,
  SIMPLE_ANALYTICS_SCRIPT_SRC,
  SIMPLE_ANALYTICS_NOSCRIPT_SRC,
} from "@/lib/simpleAnalytics";

/* C7 — שער הפיילוט: ברירת המחדל כבויה, ורק "1" מפורש מדליק. */
describe("C7 SimpleAnalytics gate", () => {
  it("כבוי כשמשתנה הסביבה חסר", () => {
    expect(simpleAnalyticsEnabled({})).toBe(false);
  });

  it("כבוי לכל ערך שאינו 1", () => {
    for (const v of ["0", "true", "yes", "", " 1"]) {
      expect(simpleAnalyticsEnabled({ NEXT_PUBLIC_SA_ENABLED: v })).toBe(false);
    }
  });

  it("דלוק רק עם NEXT_PUBLIC_SA_ENABLED=1", () => {
    expect(simpleAnalyticsEnabled({ NEXT_PUBLIC_SA_ENABLED: "1" })).toBe(true);
  });

  it("מצביע על כתובות ההטמעה הרשמיות של SimpleAnalytics", () => {
    expect(SIMPLE_ANALYTICS_SCRIPT_SRC).toBe("https://scripts.simpleanalyticscdn.com/latest.js");
    expect(SIMPLE_ANALYTICS_NOSCRIPT_SRC).toBe("https://queue.simpleanalyticscdn.com/noscript.gif");
  });
});
