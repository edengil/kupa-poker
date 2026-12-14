import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* ============================================================================
   פריטים A2+B2 — חיווט Honeybadger:
   - בלי מפתח: no-op מוחלט (ה־SDK לא מאותחל ולא נקרא).
   - עם מפתח: configure פעם אחת עם הסביבה הנכונה, ו־notify יוצא דרך
     reportToHoneybadger; כשל של ה־SDK לא זורק הלאה.
   - מנקה הפרטיות: מיילים, טלפונים ישראליים, Authorization/cookies,
     פרמטרי secret/token ומפתחות רגישים — נמחקים; טקסט רגיל נשאר.
   - ‏check-ins: פינג נורה לכתובת הנכונה עם המזהה מהסביבה; בלי מזהה
     אין פינג; כשל פינג מחזיר false ולא זורק.
   ============================================================================ */

const hbMock = vi.hoisted(() => ({
  configure: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("@honeybadger-io/js", () => ({
  default: { configure: hbMock.configure, notify: hbMock.notify },
}));

import {
  honeybadgerEnvironment,
  isHoneybadgerEnabled,
  reportToHoneybadger,
  _resetHoneybadgerForTests,
} from "../lib/honeybadger.js";
import { sanitizeHbNotice, sanitizeHbText, sanitizeHbValue } from "../lib/honeybadgerSanitize.js";
import {
  pingHoneybadgerCheckin,
  pingCronDailyCheckin,
  pingWaRemindersCheckin,
} from "../lib/honeybadgerCheckin.js";
import { envValue } from "../lib/env.js";

const originalEnv = { ...process.env };
const HB_KEYS = [
  "HONEYBADGER_API_KEY",
  "NEXT_PUBLIC_HONEYBADGER_API_KEY",
  "HONEYBADGER_CHECKIN_CRON_DAILY",
  "HONEYBADGER_CHECKIN_WA_REMINDERS",
  "VERCEL_ENV",
];

beforeEach(() => {
  for (const k of HB_KEYS) delete process.env[k];
  hbMock.configure.mockReset();
  hbMock.notify.mockReset();
  _resetHoneybadgerForTests();
});

afterEach(() => {
  process.env = { ...originalEnv };
  vi.restoreAllMocks();
});

describe("honeybadger server wiring (A2)", () => {
  it("registers all honeybadger env names in lib/env.js", () => {
    for (const k of HB_KEYS.slice(0, 4)) {
      expect(envValue(k)).toBe("");
    }
  });

  it("is a complete no-op without an API key", () => {
    expect(isHoneybadgerEnabled()).toBe(false);
    expect(reportToHoneybadger(new Error("boom"), "somewhere")).toBe(false);
    expect(hbMock.configure).not.toHaveBeenCalled();
    expect(hbMock.notify).not.toHaveBeenCalled();
  });

  it("configures once with the production environment and notifies", () => {
    process.env.HONEYBADGER_API_KEY = "test-key-not-real";
    process.env.VERCEL_ENV = "production";
    expect(isHoneybadgerEnabled()).toBe(true);
    expect(honeybadgerEnvironment()).toBe("production");
    expect(reportToHoneybadger(new Error("boom"), "cron-daily/reports")).toBe(true);
    expect(reportToHoneybadger(new Error("again"), "x")).toBe(true);
    expect(hbMock.configure).toHaveBeenCalledTimes(1);
    const cfg = hbMock.configure.mock.calls[0][0];
    expect(cfg.apiKey).toBe("test-key-not-real");
    expect(cfg.environment).toBe("production");
    expect(typeof cfg.beforeNotify).toBe("function");
    expect(hbMock.notify).toHaveBeenCalledTimes(2);
    const [, opts] = hbMock.notify.mock.calls[0];
    expect(opts.context.where).toBe("cron-daily/reports");
  });

  it("never throws when the SDK fails (fail-open)", () => {
    process.env.HONEYBADGER_API_KEY = "test-key-not-real";
    hbMock.notify.mockImplementation(() => {
      throw new Error("sdk down");
    });
    expect(() => reportToHoneybadger(new Error("boom"), "x")).not.toThrow();
    expect(reportToHoneybadger(new Error("boom"), "x")).toBe(false);
  });

  it("sanitizes context before notify", () => {
    process.env.HONEYBADGER_API_KEY = "test-key-not-real";
    reportToHoneybadger(new Error("boom"), "x", { email: "a@b.co.il", note: "call 052-1234567" });
    const [, opts] = hbMock.notify.mock.calls[0];
    expect(JSON.stringify(opts.context)).not.toContain("a@b.co.il");
    expect(JSON.stringify(opts.context)).not.toContain("052-1234567");
  });
});

describe("honeybadger privacy sanitizer", () => {
  it("strips emails and Israeli phone numbers from text", () => {
    const out = sanitizeHbText(
      "mail eden@example.com or +972-52-1234567 or 0521234567 or 03-7654321",
    );
    expect(out).not.toContain("eden@example.com");
    expect(out).not.toContain("972");
    expect(out).not.toContain("0521234567");
    expect(out).not.toContain("03-7654321");
    expect(out).toContain("[נמחק]");
  });

  it("strips secret/token params and bearer tokens from text", () => {
    const out = sanitizeHbText("url ?secret=abc123&token=zzz Bearer abc.def-123 keep this");
    expect(out).not.toContain("abc123");
    expect(out).not.toContain("zzz");
    expect(out).not.toContain("abc.def-123");
    expect(out).toContain("keep this");
  });

  it("redacts sensitive keys recursively, keeps normal values", () => {
    const out = sanitizeHbValue({
      headers: { Authorization: "Bearer xyz", Cookie: "a=b", "X-Ok": "fine" },
      user: { name: "Eden", password: "p", nested: { api_key: "k", note: "hi eden@example.com" } },
      count: 3,
    });
    expect(out.headers.Authorization).toBe("[נמחק]");
    expect(out.headers.Cookie).toBe("[נמחק]");
    expect(out.headers["X-Ok"]).toBe("fine");
    expect(out.user.password).toBe("[נמחק]");
    expect(out.user.nested.api_key).toBe("[נמחק]");
    expect(out.user.nested.note).not.toContain("eden@example.com");
    expect(out.user.name).toBe("Eden");
    expect(out.count).toBe(3);
  });

  it("beforeNotify sanitizes the notice and returns true", () => {
    const notice = {
      error: { message: "failed for eden@example.com", stack: "at 052-1234567" },
      context: { token: "t", where: "wa-reminders" },
      request: { headers: { authorization: "Bearer q" }, url: "https://x/?secret=s1" },
    };
    expect(sanitizeHbNotice(notice)).toBe(true);
    expect(notice.error.message).not.toContain("eden@example.com");
    expect(notice.error.stack).not.toContain("052-1234567");
    expect(notice.context.token).toBe("[נמחק]");
    expect(notice.context.where).toBe("wa-reminders");
    expect(notice.request.headers.authorization).toBe("[נמחק]");
    expect(notice.request.url).not.toContain("s1");
  });

  it("does not mutate the original object in sanitizeHbValue", () => {
    const src = { email: "a@b.com" };
    sanitizeHbValue(src);
    expect(src.email).toBe("a@b.com");
  });
});

describe("honeybadger check-ins (B2)", () => {
  it("does not ping without an id", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true }));
    await expect(pingCronDailyCheckin({ fetchImpl })).resolves.toBe(false);
    await expect(pingWaRemindersCheckin({ fetchImpl })).resolves.toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("pings the correct check-in URL with the configured id", async () => {
    process.env.HONEYBADGER_CHECKIN_CRON_DAILY = "chk-daily-1";
    process.env.HONEYBADGER_CHECKIN_WA_REMINDERS = "chk-wa-2";
    const fetchImpl = vi.fn(async () => ({ ok: true }));
    await expect(pingCronDailyCheckin({ fetchImpl })).resolves.toBe(true);
    await expect(pingWaRemindersCheckin({ fetchImpl })).resolves.toBe(true);
    expect(fetchImpl.mock.calls[0][0]).toBe("https://api.honeybadger.io/v1/check_in/chk-daily-1");
    expect(fetchImpl.mock.calls[1][0]).toBe("https://api.honeybadger.io/v1/check_in/chk-wa-2");
    expect(fetchImpl.mock.calls[0][1].method).toBe("GET");
  });

  it("a failing ping returns false and never throws", async () => {
    process.env.HONEYBADGER_CHECKIN_CRON_DAILY = "chk-daily-1";
    const fetchImpl = vi.fn(async () => {
      throw new Error("network down");
    });
    await expect(
      pingHoneybadgerCheckin("HONEYBADGER_CHECKIN_CRON_DAILY", { fetchImpl }),
    ).resolves.toBe(false);
  });
});
