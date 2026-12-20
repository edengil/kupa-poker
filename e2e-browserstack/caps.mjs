/* B9 — בניית יכולות (caps) ונקודת החיבור של BrowserStack Playwright.
   המפתחות מגיעים אך ורק ממשתני סביבה:
     BROWSERSTACK_USERNAME, BROWSERSTACK_ACCESS_KEY
   שום מפתח לא נכתב במאגר. בלי מפתחות — buildBrowserStackEndpoint מחזיר
   null והסוויטה מדלגת על עצמה (test.skip) במקום לקרוס. */

export const BROWSERSTACK_CDP_ENDPOINT = "wss://cdp.browserstack.com/playwright";

export function browserStackCredentials(env = process.env) {
  const username = env.BROWSERSTACK_USERNAME || "";
  const accessKey = env.BROWSERSTACK_ACCESS_KEY || "";
  return username && accessKey ? { username, accessKey } : null;
}

/* מכשירי הליבה של הסוויטה: אייפונים אמיתיים עם Safari אמיתי (WebKit).
   אלו בדיוק המכשירים שסימולטור ה־Chromium המקומי לא מדמה: התקנת PWA,
   standalone ו־safe-area נבדקים כאן בריצה הלילית, לא בשער PR. */
export const BROWSERSTACK_CORE_DEVICES = [
  { name: "iphone-15-safari", device: "iPhone 15", osVersion: "17" },
  { name: "iphone-14-safari", device: "iPhone 14", osVersion: "16" },
];

export function buildCaps(deviceDef, env = process.env, overrides = {}) {
  const creds = browserStackCredentials(env);
  return {
    browser: "playwright-webkit",
    device: deviceDef.device,
    os_version: deviceDef.osVersion,
    project: "kupa-poker",
    build: env.BROWSERSTACK_BUILD_NAME || "kupa-core-nightly",
    name: deviceDef.name,
    "browserstack.username": creds?.username || "",
    "browserstack.accessKey": creds?.accessKey || "",
    "browserstack.local": false,
    ...overrides,
  };
}

export function buildBrowserStackEndpoint(deviceDef, env = process.env) {
  if (!browserStackCredentials(env)) return null;
  const caps = buildCaps(deviceDef, env);
  return `${BROWSERSTACK_CDP_ENDPOINT}?caps=${encodeURIComponent(JSON.stringify(caps))}`;
}
