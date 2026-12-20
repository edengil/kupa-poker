import { describe, it, expect } from "vitest";
import {
  browserStackCredentials,
  buildCaps,
  buildBrowserStackEndpoint,
  BROWSERSTACK_CORE_DEVICES,
} from "../e2e-browserstack/caps.mjs";

/* B9 — ולידציית מבנה הקונפיג בלי מפתחות אמיתיים: בלי מפתחות אין נקודת
   חיבור (והסוויטה מדלגת); עם מפתחות מזויפים — נקודת החיבור נבנית נכון. */
const WITH_KEYS = { BROWSERSTACK_USERNAME: "u1", BROWSERSTACK_ACCESS_KEY: "k1" };

describe("B9 BrowserStack caps", () => {
  it("בלי מפתחות: אין credentials ואין endpoint", () => {
    expect(browserStackCredentials({})).toBeNull();
    expect(buildBrowserStackEndpoint(BROWSERSTACK_CORE_DEVICES[0], {})).toBeNull();
  });

  it("מפתח אחד בלבד לא מספיק", () => {
    expect(browserStackCredentials({ BROWSERSTACK_USERNAME: "u1" })).toBeNull();
    expect(browserStackCredentials({ BROWSERSTACK_ACCESS_KEY: "k1" })).toBeNull();
  });

  it("עם מפתחות: ה־endpoint מקודד caps של WebKit על מכשיר iPhone אמיתי", () => {
    const url = buildBrowserStackEndpoint(BROWSERSTACK_CORE_DEVICES[0], WITH_KEYS);
    expect(url.startsWith("wss://cdp.browserstack.com/playwright?caps=")).toBe(true);
    const caps = JSON.parse(decodeURIComponent(url.split("?caps=")[1]));
    expect(caps.browser).toBe("playwright-webkit");
    expect(caps.device).toBe("iPhone 15");
    expect(caps["browserstack.username"]).toBe("u1");
    expect(caps.project).toBe("kupa-poker");
  });

  it("רשימת מכשירי הליבה: שני אייפונים בלבד", () => {
    expect(BROWSERSTACK_CORE_DEVICES).toHaveLength(2);
    for (const d of BROWSERSTACK_CORE_DEVICES) expect(d.device).toMatch(/^iPhone /);
    expect(buildCaps(BROWSERSTACK_CORE_DEVICES[1], WITH_KEYS)["browserstack.local"]).toBe(false);
  });
});
