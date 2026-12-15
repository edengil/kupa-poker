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

/* Issue #42: זוגות מפתח=ערך בטקסט חופשי וטוקנים במקטעי נתיב. */
describe("honeybadger sanitizer — free-form KV pairs and URL path tokens (Issue #42)", () => {
  it("redacts free-form KV pairs in = form for several key names", () => {
    for (const key of ["password", "token", "secret", "api_key", "access_token", "session", "client_secret"]) {
      const out = sanitizeHbText(`failed ${key}=VALKV42 end`);
      expect(out, key).not.toContain("VALKV42");
      expect(out, key).toBe(`failed ${key}=[נמחק] end`);
    }
    expect(sanitizeHbText("login password=hunter2 done")).toBe("login password=[נמחק] done");
  });

  it("redacts free-form KV pairs in colon form", () => {
    expect(sanitizeHbText("password: hunter2 end")).toBe("password: [נמחק] end");
    expect(sanitizeHbText("Authorization: Bearer abc123xyz end")).not.toContain("abc123xyz");
    expect(sanitizeHbText("token: VALTOK42, retry")).toBe("token: [נמחק], retry");
    expect(sanitizeHbText("otp: 123456 end")).not.toContain("123456");
  });

  it("redacts JSON-style quoted KV pairs", () => {
    expect(sanitizeHbText('{"password": "hunter2", "ok": 1}')).toBe(
      '{"password": "[נמחק]", "ok": 1}',
    );
    expect(sanitizeHbText(`{'refresh_token': 'VALRT42'}`)).toBe(`{'refresh_token': '[נמחק]'}`);
    expect(sanitizeHbText('{"secret": "my hidden value"}')).toBe('{"secret": "[נמחק]"}');
    expect(sanitizeHbText('cfg "api_key": VALAK42 end')).not.toContain("VALAK42");
  });

  it("redacts tokens in URL path segments after keyword segments", () => {
    expect(sanitizeHbText("go https://x.example/reset/abc123token456?next=/home now")).not.toContain(
      "abc123token456",
    );
    expect(sanitizeHbText("go https://x.example/invite/InviteToken-42_x now")).not.toContain(
      "InviteToken-42_x",
    );
    expect(sanitizeHbText("open /verify/verifyToken123 please")).toBe("open /verify/[נמחק] please");
    expect(sanitizeHbText("open /reset/abc123token456.")).toBe("open /reset/[נמחק].");
  });

  it("redacts opaque path segments even without a keyword segment", () => {
    const opaque = "Ab3dEf6hIj9Kl2Mn4Op5Qr7St8";
    expect(sanitizeHbText(`link https://x.example/share/${opaque} end`)).not.toContain(opaque);
    expect(sanitizeHbText(`link /files/${opaque} end`)).toBe("link /files/[נמחק] end");
    const hex = "0123456789abcdef0123456789abcdef";
    expect(sanitizeHbText(`link /download/${hex} end`)).not.toContain(hex);
  });

  it("passes clean messages and clean URLs through unchanged (no over-redaction)", () => {
    for (const clean of [
      "night settled with 3 players, total 450",
      "הערב הסתיים, סכום 1,250 ש״ח, הכל תקין",
      "author: Eden, note: the compass points north, passage: open",
      "monkey=banana and donkey=cart stay",
      "visit /preview/world now",
      "route /auth/login and /auth/callback and /api/whatsapp stay",
      "time: 12:30, count: 42, status: ok",
      "go https://x.example/preview?page=2&filter=active end",
    ]) {
      expect(sanitizeHbText(clean), clean).toBe(clean);
    }
  });

  it("redacts path tokens and KV pairs inside notice values too", () => {
    const out = sanitizeHbValue({ note: "open /reset/abc123token456 password=hunter2" });
    expect(out.note).not.toContain("abc123token456");
    expect(out.note).not.toContain("hunter2");
  });
});

/* Senior #2 memo (Issue #42): מחרוזות שחייבות לשרוד מילה־במילה, כללי
   נתיב/שאילתה מצומצמים, וקיצור slug של /g/ כמו ב־Sentry. */
describe("honeybadger sanitizer — Senior #2 memo regressions (Issue #42)", () => {
  it("must-survive strings pass byte-for-byte (tiered vocab, status/null skips)", () => {
    for (const clean of [
      "deriveAliases: key missing from NAME_ALIASES: X",
      "token_exchange:403",
      "calendar_token_failed:403",
      "session: null",
      "author: Eden",
      "password: null",
      "auth: pending, session: active, code: missing, pass: none",
      "session: hunter2 is prose, not a secret",
    ]) {
      expect(sanitizeHbText(clean), clean).toBe(clean);
    }
  });

  it("weak keys still redact in = form and in JSON-quoted form", () => {
    expect(sanitizeHbText("session=abc123val end")).toBe("session=[נמחק] end");
    expect(sanitizeHbText('{"session": "abc123val"}')).toBe('{"session": "[נמחק]"}');
    expect(sanitizeHbText('{"code": "abc123val"}')).toBe('{"code": "[נמחק]"}');
    expect(sanitizeHbText("password: hunter2 end")).toBe("password: [נמחק] end");
  });

  it("redacts the group slug in /g/<slug> like Sentry does", () => {
    expect(sanitizeHbText("visit /g/my-secret-slug/live now")).toBe("visit /g/…/live now");
    expect(sanitizeHbText("visit /g/my-secret-slug/live now")).not.toContain("my-secret-slug");
    expect(sanitizeHbText("visit /preview/world now")).toBe("visit /preview/world now");
  });

  it("real routes survive: hyphenated word slugs and segments after /w/, /api/, /preview/, /auth/", () => {
    for (const clean of [
      "go /w/payment-reminders and /api/settlement-closed and /preview/cron-daily end",
      "link /blog/payment-reminders-2024 end",
      "go /api/Ab3dEf6hIj9Kl2Mn4Op5Qr7St8 end",
      "route /auth/login and /auth/register stay",
    ]) {
      expect(sanitizeHbText(clean), clean).toBe(clean);
    }
  });

  it("redacts the RSVP two-part path token shape", () => {
    const out = sanitizeHbText("open /api/rsvp-confirm/abcdefgh.abcdefghijklmnop12 end");
    expect(out).not.toContain("abcdefghijklmnop12");
    expect(out).toBe("open /api/rsvp-confirm/[נמחק] end");
  });

  it("route-scoped query rules: t only on /api/rsvp-confirm, code/state only on /callback", () => {
    const rsvp = sanitizeHbText("go https://x.example/api/rsvp-confirm?t=SECRET_T_VAL&page=2 end");
    expect(rsvp).not.toContain("SECRET_T_VAL");
    expect(rsvp).toContain("page=2");
    expect(sanitizeHbText("go https://x.example/other?t=keepme&page=2 end")).toBe(
      "go https://x.example/other?t=keepme&page=2 end",
    );
    const cb = sanitizeHbText("go https://x.example/auth/callback?code=CODEVAL42&state=STATEVAL42&page=2 end");
    expect(cb).not.toContain("CODEVAL42");
    expect(cb).not.toContain("STATEVAL42");
    expect(cb).toContain("page=2");
    expect(sanitizeHbText("go https://x.example/other?code=keepcode&state=keepstate end")).toBe(
      "go https://x.example/other?code=keepcode&state=keepstate end",
    );
    expect(sanitizeHbText("open /api/rsvp-confirm?t=SECRET_T_VAL end")).not.toContain("SECRET_T_VAL");
    expect(sanitizeHbText("go https://x.example/preview?force=1&live=1&a=2&q=hi&keep=1 end")).toBe(
      "go https://x.example/preview?force=1&live=1&a=2&q=hi&keep=1 end",
    );
  });
});

/* Issue #42 סבב 2: רגרסיות QA (A1–A4, ‏B3, ‏sig). */
describe("honeybadger sanitizer — round 2 QA regressions (Issue #42)", () => {
  it("A1: multi-word Authorization values (Basic and Digest) do not leak", () => {
    const basic = sanitizeHbText("Authorization: Basic dXNlcjpwYXNz123");
    expect(basic).not.toContain("dXNlcjpwYXNz123");
    expect(basic).toContain("[נמחק]");
    const basicMid = sanitizeHbText("failed Authorization: Basic dXNlcjpwYXNz123 retry");
    expect(basicMid).not.toContain("dXNlcjpwYXNz123");
    const digest = sanitizeHbText(
      'Authorization: Digest username="u", response="deadbeefcafe1234567890abcdef"',
    );
    expect(digest).not.toContain("deadbeefcafe1234567890abcdef");
    const digestBare = sanitizeHbText(
      'Digest username="u", response="deadbeefcafe1234567890abcdef" end',
    );
    expect(digestBare).not.toContain("deadbeefcafe1234567890abcdef");
    const cookie = sanitizeHbText("Cookie: sessionid=abc123secret; theme=dark");
    expect(cookie).not.toContain("abc123secret");
    /* אזכור בפרוזה בלי נקודתיים שורד */
    expect(sanitizeHbText("the authorization header was missing")).toBe(
      "the authorization header was missing",
    );
  });

  it("A2: x-api-key and x-access-token redact in colon form", () => {
    expect(sanitizeHbText("x-api-key: KEYVALUE98765 end")).not.toContain("KEYVALUE98765");
    expect(sanitizeHbText("x-access-token: KEYVALUE98765 end")).not.toContain("KEYVALUE98765");
    expect(sanitizeHbText("api-key: KEYVALUE98765 end")).not.toContain("KEYVALUE98765");
    expect(sanitizeHbText("api_key: KEYVALUE98765 end")).not.toContain("KEYVALUE98765");
  });

  it("A3: embedded URL userinfo password is dropped and the hostname survives", () => {
    const text = sanitizeHbText("go https://user:p4ssw0rdvalue@db.example.com/x end");
    expect(text).not.toContain("p4ssw0rdvalue");
    expect(text).toContain("db.example.com");
  });

  it("B3: an innocent primitive at depth 7 survives; deep objects are still capped", () => {
    let deep = "innocent";
    for (let i = 0; i < 7; i++) deep = { w: deep };
    let cur = sanitizeHbValue(deep);
    for (let i = 0; i < 7; i++) cur = cur.w;
    expect(cur).toBe("innocent");
    let deepNum = 42;
    for (let i = 0; i < 7; i++) deepNum = { w: deepNum };
    let curNum = sanitizeHbValue(deepNum);
    for (let i = 0; i < 7; i++) curNum = curNum.w;
    expect(curNum).toBe(42);
    let deepObj = { leaf: "x" };
    for (let i = 0; i < 8; i++) deepObj = { w: deepObj };
    expect(JSON.stringify(sanitizeHbValue(deepObj))).toContain("[נמחק]");
  });

  it("sig: exact sig query param redacts, sig object key and prose survive", () => {
    expect(sanitizeHbText("go https://x.example/p?sig=SIGVAL42&a=1 end")).not.toContain("SIGVAL42");
    expect(sanitizeHbText("go https://x.example/p?a=1&sig=SIGVAL42 end")).not.toContain("SIGVAL42");
    expect(sanitizeHbText("go https://x.example/p?sig=SIGVAL42&a=1 end")).toContain("a=1");
    expect(sanitizeHbValue({ sig: "keepme" })).toEqual({ sig: "keepme" });
    expect(sanitizeHbText("sig: keepme end")).toBe("sig: keepme end");
  });
});

describe("Issue #42 — QA/Junior fix round", () => {
  it("substring key names are not sensitive: secretary/tokenize survive", () => {
    expect(sanitizeHbText("secretary: Jane called about the meeting")).toBe(
      "secretary: Jane called about the meeting",
    );
    expect(sanitizeHbText("tokenize=abc123 done")).toBe("tokenize=abc123 done");
  });

  it("escaped JSON inside a string is scrubbed", () => {
    const out = sanitizeHbText('payload={"data": "{\\"password\\": \\"hunter2ESC\\"}"}');
    expect(out).not.toContain("hunter2ESC");
    expect(sanitizeHbText('note "{\\"session\\": \\"abc123SESSIONID\\"}" end')).not.toContain("abc123SESSIONID");
  });

  it("weak-key colon values that are credential-shaped are scrubbed; prose survives", () => {
    expect(sanitizeHbText("session: abc123SESSIONID logged")).not.toContain("abc123SESSIONID");
    expect(sanitizeHbText("your verification code: 123456 please")).not.toContain("123456");
    expect(sanitizeHbText("session: hunter2 is prose, not a secret")).toBe(
      "session: hunter2 is prose, not a secret",
    );
    expect(sanitizeHbText("auth: pending, session: active")).toBe("auth: pending, session: active");
  });

  it("fragment params are scrubbed (OAuth implicit flow)", () => {
    expect(sanitizeHbText("go https://x.com/cb#access_token=fragSECRET99&x=1 end")).not.toContain("fragSECRET99");
  });

  it("Basic prose survives; Basic base64 is scrubbed", () => {
    expect(sanitizeHbText("Basic math: 2+2=4, basic training session")).toBe(
      "Basic math: 2+2=4, basic training session",
    );
    expect(sanitizeHbText("Basic authentication failed")).toBe("Basic authentication failed");
    expect(sanitizeHbText("creds Basic dXNlcjpwYXNz end")).not.toContain("dXNlcjpwYXNz");
  });

  it("route-scoped scan is bounded: long spaceless code= string stays fast", () => {
    const s = "/callback?code=x&".repeat(3000);
    const t0 = Date.now();
    sanitizeHbText(s);
    expect(Date.now() - t0).toBeLessThan(3000);
  });
});

/* Issue #44: מופעים חוזרים של code= בטקסט חופשי — גם המופע שאחרי & נמחק. */
describe("Issue #44 — repeated code= in free text", () => {
  it("redacts every repeated code= pair in an &-chained free-text string", () => {
    const out = sanitizeHbText("code=AAA111&code=BBB222");
    expect(out).not.toContain("AAA111");
    expect(out).not.toContain("BBB222");
    expect(out).toBe("code=[נמחק]&code=[נמחק]");
    const three = sanitizeHbText("leak code=AAA111&code=BBB222&code=CCC333 end");
    expect(three).not.toContain("BBB222");
    expect(three).not.toContain("CCC333");
  });

  it("redacts a repeated code= in quoted form after &", () => {
    const out = sanitizeHbText('x="code=AAA111&code=BBB222"');
    expect(out).not.toContain("BBB222");
  });

  it("keeps the route-scoped URL rule: non-callback URL code params survive, callback redacts all", () => {
    expect(sanitizeHbText("go https://x.example/other?code=keepcode&state=keepstate end")).toBe(
      "go https://x.example/other?code=keepcode&state=keepstate end",
    );
    expect(sanitizeHbText("failed at /other?code=keep1&code=keep2 end")).toBe(
      "failed at /other?code=keep1&code=keep2 end",
    );
    const cb = sanitizeHbText("go https://x.example/auth/callback?code=CODEVAL42&code=CODEVAL43 end");
    expect(cb).not.toContain("CODEVAL42");
    expect(cb).not.toContain("CODEVAL43");
  });


  it("a ? smuggled inside an earlier free-text value does not fake a query context (QA round)", () => {
    expect(sanitizeHbText("note=foo/bar?x=1&code=SECRET_BBB")).not.toContain("SECRET_BBB");
    expect(sanitizeHbText("code=foo/bar?x=1&code=SECRET_BBB")).not.toContain("SECRET_BBB");
    expect(sanitizeHbText("a=b.c?d&code=REALCODE4")).not.toContain("REALCODE4");
    expect(sanitizeHbText("error=v1.2?&code=SECRET999&code=SECRET888")).not.toContain("SECRET999");
    expect(sanitizeHbText("error=v1.2?&code=SECRET999&code=SECRET888")).not.toContain("SECRET888");
  });

  it("a ? smuggled via colon/JSON/encoded separators does not fake a query context (QA round 2)", () => {
    expect(sanitizeHbText('{"note":"foo/bar?x&code=SECRET_JSON2"}')).not.toContain("SECRET_JSON2");
    expect(sanitizeHbText("password:foo/bar?x&code=SECRET_COLONPAIR")).not.toContain("SECRET_COLONPAIR");
    expect(sanitizeHbText("note:foo/bar?x=1&code=SECRET_COLON")).not.toContain("SECRET_COLON");
    expect(sanitizeHbText("note%3Dfoo/bar?x=1&code=SECRET_ENC")).not.toContain("SECRET_ENC");
    expect(sanitizeHbText("note;foo/bar?x=1&code=SECRET_SEMI")).not.toContain("SECRET_SEMI");
    expect(sanitizeHbText("note-foo/bar?x&code=SECRET_DASH")).not.toContain("SECRET_DASH");
  });
  it("plain text without secrets is untouched", () => {
    expect(sanitizeHbText("the code word is banana & the state is fine")).toBe(
      "the code word is banana & the state is fine",
    );
    expect(sanitizeHbText("status code=200 & mode=fast")).toBe("status code=200 & mode=fast");
  });
});
