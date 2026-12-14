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

  it("beforeNotify sanitizes the REAL flat SDK notice shape and returns true", () => {
    /* מבנה ה־notice האמיתי של ‎@honeybadger-io/js 6.17.4 (שטוח, לא מקונן):
       name/message/stack/backtrace/cause/context/tags, וב־payload גם
       url/params/session/headers/cgiData/details/__breadcrumbs. */
    const cause = new Error("root cause for admin@kupa.example, call 050-7654321");
    const notice = {
      name: "Error",
      message: "failed for eden@example.com phone 052-1234567 token=VALTOK9",
      stack: "Error: failed for eden@example.com\n    at x (052-1234567)",
      backtrace: [{ file: "/app/x.js", method: "send for eden@example.com", number: 1, column: 2 }],
      cause,
      context: { token: "t", where: "wa-reminders", note: "call 050-7654321" },
      tags: ["wa-reminders", "call 052-1234567"],
      url: "https://x/?secret=s1&auth=a1",
      params: { password: "p", q: "eden@example.com" },
      session: { user: "eden@example.com" },
      headers: { authorization: "Bearer q", "x-ok": "fine" },
      cgiData: { HTTP_X: "eden@example.com" },
      details: { note: "call 052-1234567" },
      __breadcrumbs: [{ category: "custom", message: "for eden@example.com", metadata: { phone: "052-1234567" }, timestamp: "t" }],
      extra: { phone: "052-1234567" },
    };
    expect(sanitizeHbNotice(notice)).toBe(true);
    const flat = JSON.stringify(notice) + String(notice.cause.message) + String(notice.cause.stack);
    for (const secret of ["eden@example.com", "admin@kupa.example", "052-1234567", "050-7654321", "VALTOK9", "Bearer q", "s1", "a1"]) {
      expect(flat).not.toContain(secret);
    }
    expect(notice.context.token).toBe("[נמחק]");
    expect(notice.context.where).toBe("wa-reminders");
    expect(notice.headers["x-ok"]).toBe("fine");
    expect(notice.params.password).toBe("[נמחק]");
  });

  it("regression (QA): dotted and (0)/4-3 phone formats do not leak", () => {
    for (const s of [
      "call 052.123.4567 end",
      "call 052.1234567 end",
      "call +972 (0)52-1234567 end",
      "call +972-52-1234-567 end",
      "call +972521234567 end",
      "call +972 52 123 4567 end",
      "call +1 202 555 0123 end",
    ]) {
      const out = sanitizeHbText(s);
      expect(out, s).toContain("[נמחק]");
      expect(out, s).not.toMatch(/\d{3}/);
    }
    /* לא למחוק מספרים תמימים: תאריכים וסכומים נשארים */
    expect(sanitizeHbText("order 2026-12-14 total 1234567")).toBe("order 2026-12-14 total 1234567");
  });

  it("regression (QA): extra secret params and sensitive keys do not leak", () => {
    for (const p of ["secret_key", "auth", "session", "key", "signature", "passwd", "otp"]) {
      const out = sanitizeHbText(`go https://x/?${p}=VALSECRET&a=1 end`);
      expect(out, p).not.toContain("VALSECRET");
      expect(out, p).toContain("a=1");
    }
    const out = sanitizeHbValue({ auth: "V1", key: "V2", pwd: "V3", pass: "V4", author: "Eden", note: "hi" });
    expect(out.auth).toBe("[נמחק]");
    expect(out.key).toBe("[נמחק]");
    expect(out.pwd).toBe("[נמחק]");
    expect(out.pass).toBe("[נמחק]");
    /* "author" אינו "auth" — ערך תמים לא נמחק */
    expect(out.author).toBe("Eden");
    expect(out.note).toBe("hi");
  });

  it("regression (QA): hbp_ token with dashes/underscores is fully redacted", () => {
    const out = sanitizeHbText("key hbp_AbC-123_xYz end");
    expect(out).not.toContain("AbC");
    expect(out).not.toContain("123_xYz");
    expect(out).toContain("[נמחק]");
  });

  it("reportToHoneybadger sanitizes the Error itself before notify (original untouched)", () => {
    process.env.HONEYBADGER_API_KEY = "test-key-not-real";
    const err = new Error("send failed for eden@example.com phone 052-1234567");
    err.cause = new Error("root for admin@kupa.example");
    expect(reportToHoneybadger(err, "x")).toBe(true);
    const [sentErr] = hbMock.notify.mock.calls[0];
    expect(sentErr).not.toBe(err);
    expect(sentErr.message).not.toContain("eden@example.com");
    expect(sentErr.message).not.toContain("052-1234567");
    expect(sentErr.stack).not.toContain("eden@example.com");
    expect(sentErr.cause.message).not.toContain("admin@kupa.example");
    expect(err.message).toContain("eden@example.com");
    expect(err.cause.message).toContain("admin@kupa.example");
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

  it("regression (QA): whitespace-only id is treated as unconfigured (no fetch, false)", async () => {
    process.env.HONEYBADGER_CHECKIN_CRON_DAILY = "   ";
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }));
    await expect(
      pingHoneybadgerCheckin("HONEYBADGER_CHECKIN_CRON_DAILY", { fetchImpl }),
    ).resolves.toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("regression (QA): an id with surrounding spaces is trimmed before the request", async () => {
    process.env.HONEYBADGER_CHECKIN_CRON_DAILY = "  chk-9  ";
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }));
    await expect(
      pingHoneybadgerCheckin("HONEYBADGER_CHECKIN_CRON_DAILY", { fetchImpl }),
    ).resolves.toBe(true);
    expect(fetchImpl.mock.calls[0][0]).toBe("https://api.honeybadger.io/v1/check_in/chk-9");
  });

  it("regression (QA): non-ok HTTP responses (403/404/500) return false", async () => {
    process.env.HONEYBADGER_CHECKIN_CRON_DAILY = "chk-daily-1";
    for (const status of [403, 404, 500]) {
      const fetchImpl = vi.fn(async () => ({ ok: false, status }));
      await expect(
        pingHoneybadgerCheckin("HONEYBADGER_CHECKIN_CRON_DAILY", { fetchImpl }),
      ).resolves.toBe(false);
    }
  });
});
