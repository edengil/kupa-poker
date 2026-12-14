import { afterEach, describe, expect, it } from "vitest";
import {
  SENTRY_REDACTED,
  scrubSentryString,
  scrubSentryUrl,
  scrubSentryValue,
  sentryBeforeBreadcrumb,
  sentryBeforeSend,
} from "../lib/sentryScrub.js";
import { buildSentryOptions, getSentryDsn } from "../lib/sentryOptions.js";
import { envValue } from "../lib/env.js";

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

/* אירוע מלוכלך מייצג: מייל וטלפון בהודעה, כותרות רגישות, גוף בקשה,
   פרמטר טוקן ב־URL ופרטי משתמש מזהים. */
function dirtyEvent() {
  return {
    message: "נכשל עבור player@example.com בטלפון 052-1234567",
    level: "error",
    exception: {
      values: [
        {
          type: "Error",
          value: "boom for admin@kupa.example or +972-50-9876543",
          stacktrace: { frames: [{ filename: "app.js", vars: { note: "ok" } }] },
        },
      ],
    },
    request: {
      url: "https://poker.example/g/group-slug-123?token=abc123&page=2",
      method: "POST",
      headers: {
        authorization: "Bearer super-secret-token",
        cookie: "sb-access-token=xyz",
        "content-type": "application/json",
      },
      data: { phone: "0501234567", amount: 100 },
      cookies: { session: "should-not-leak" },
    },
    user: { id: "user-42", email: "user@example.com", ip_address: "1.2.3.4", username: "user42" },
    extra: { contact: "call 03-7654321", api_key: "key-123", note: "רגיל" },
    tags: { area: "live" },
  };
}

describe("sentry scrubber", () => {
  it("strips emails, phones, tokens, sensitive headers, request body and user identifiers", () => {
    const cleaned = sentryBeforeSend(dirtyEvent());
    const serialized = JSON.stringify(cleaned);

    for (const leaked of [
      "player@example.com",
      "admin@kupa.example",
      "user@example.com",
      "052-1234567",
      "050-9876543",
      "0501234567",
      "03-7654321",
      "super-secret-token",
      "sb-access-token=xyz",
      "should-not-leak",
      "abc123",
      "key-123",
      "1.2.3.4",
      "user42",
      "group-slug-123",
    ]) {
      expect(serialized).not.toContain(leaked);
    }

    // השמטות מבניות: אין גוף בקשה, אין cookies, אין פרטי משתמש מזהים
    expect(cleaned.request.data).toBeUndefined();
    expect(cleaned.request.cookies).toBeUndefined();
    expect(cleaned.user).toEqual({ id: "user-42" });
    // כותרות רגישות מוחלפות, כותרת רגילה נשארת
    expect(cleaned.request.headers.authorization).toBe(SENTRY_REDACTED);
    expect(cleaned.request.headers.cookie).toBe(SENTRY_REDACTED);
    expect(cleaned.request.headers["content-type"]).toBe("application/json");
    // פרמטר רגיל ב־URL נשאר, הטוקן מוחלף וה־slug מקוצר
    expect(cleaned.request.url).toContain("page=2");
    // ה־slug הוחלף בסימן הקיצור (מקודד־URL בצורתו הסופית) — העיקר שאינו שם
    expect(cleaned.request.url).toContain("/g/%E2%80%A6");
    // תוכן לא רגיש שורד
    expect(cleaned.extra.note).toBe("רגיל");
    expect(cleaned.tags.area).toBe("live");
    expect(cleaned.request.method).toBe("POST");
  });

  it("passes a clean event through unchanged", () => {
    const clean = {
      message: "night settled",
      level: "info",
      request: {
        url: "https://poker.example/preview",
        method: "GET",
        headers: { "x-area": "live" },
      },
      user: { id: "user-7" },
      extra: { count: 3, label: "סיום ערב" },
    };
    const snapshot = JSON.parse(JSON.stringify(clean));
    expect(sentryBeforeSend(clean)).toEqual(snapshot);
  });

  it("scrubs breadcrumbs the same way", () => {
    const cleaned = sentryBeforeBreadcrumb({
      category: "fetch",
      message: "GET failed for a@b.co.il",
      data: { url: "https://x.example/path?secret=hunter2&keep=1", status: 500 },
    });
    const serialized = JSON.stringify(cleaned);
    expect(serialized).not.toContain("a@b.co.il");
    expect(serialized).not.toContain("hunter2");
    expect(serialized).toContain("keep=1");
    expect(cleaned.data.status).toBe(500);
  });

  /* רגרסיות QA (NO-GO על dd0fbbc): כל שחזור כאן הדליף לפני התיקון. */
  it("redacts group slug in relative paths and free text (S1)", () => {
    expect(scrubSentryString("visit /g/my-secret-slug/live now")).toBe("visit /g/…/live now");
    expect(scrubSentryString("visit /g/my-secret-slug/live now")).not.toContain("my-secret-slug");
    const crumb = sentryBeforeBreadcrumb({
      message: "nav",
      data: { url: "/g/my-secret-slug/live" },
    });
    expect(JSON.stringify(crumb)).not.toContain("my-secret-slug");
    expect(crumb.data.url).toBe("/g/…/live");
    // מחרוזות בלי /g/ עוברות זהות
    expect(scrubSentryString("visit /preview/world now")).toBe("visit /preview/world now");
  });

  it("returns the redaction marker instead of raw values beyond depth 8 (S2)", () => {
    let deep = { password: "VALDEEP9" };
    for (let i = 0; i < 11; i++) deep = { wrap: deep };
    const cleaned = scrubSentryValue(deep);
    expect(JSON.stringify(cleaned)).not.toContain("VALDEEP9");
    expect(JSON.stringify(cleaned)).toContain(SENTRY_REDACTED);

    let deepPhone = { note: "call 052-1234567" };
    for (let i = 0; i < 11; i++) deepPhone = { wrap: deepPhone };
    expect(JSON.stringify(scrubSentryValue(deepPhone))).not.toContain("052-1234567");
  });

  it("redacts 077 landlines, dotted phones, hbp_ tokens and pwd/pass keys", () => {
    expect(scrubSentryString("call 077-1234567 end")).not.toContain("077-1234567");
    expect(scrubSentryString("call 0771234567 end")).not.toContain("0771234567");
    expect(scrubSentryString("call 052.123.4567 end")).not.toContain("052.123.4567");
    expect(scrubSentryString("key hbp_AbC123xYz-9 end")).not.toContain("hbp_AbC123xYz-9");
    expect(scrubSentryString("key hbp_AbC123xYz-9 end")).not.toContain("hbp_");
    expect(scrubSentryValue({ pwd: "VALPWD2" })).toEqual({ pwd: SENTRY_REDACTED });
    expect(scrubSentryValue({ pass: "VALPASS2", passwd: "VALPASSWD2" })).toEqual({
      pass: SENTRY_REDACTED,
      passwd: SENTRY_REDACTED,
    });
  });

  it("redacts signature, otp, key, secret_key, auth and session URL params", () => {
    for (const param of ["signature", "otp", "key", "secret_key", "auth", "session"]) {
      const url = scrubSentryUrl(`https://x.example/g/sluggy?${param}=VALPARAM9&page=2`);
      expect(url).not.toContain("VALPARAM9");
      expect(url).toContain("page=2");
      expect(scrubSentryString(`go /api/x?${param}=VALPARAM9 end`)).not.toContain("VALPARAM9");
    }
    expect(scrubSentryValue({ otp: "VALOTP9", signature: "VALSIG9" })).toEqual({
      otp: SENTRY_REDACTED,
      signature: SENTRY_REDACTED,
    });
  });

  it("scrubs standalone strings and urls", () => {
    expect(scrubSentryString("mail me at test@example.org")).toBe(`mail me at ${SENTRY_REDACTED}`);
    expect(scrubSentryString("טלפון +972 52 123 4567")).toBe(`טלפון ${SENTRY_REDACTED}`);
    expect(scrubSentryUrl("https://a.example/g/sluggy?refresh_token=zzz&x=1")).toContain("x=1");
    expect(scrubSentryUrl("https://a.example/g/sluggy?refresh_token=zzz&x=1")).not.toContain("zzz");
  });
});

describe("sentry env gating", () => {
  it("registers NEXT_PUBLIC_SENTRY_DSN in lib/env.js with an empty default", () => {
    delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    expect(envValue("NEXT_PUBLIC_SENTRY_DSN")).toBe("");
  });

  it("does not initialize anything when the DSN is not configured", () => {
    delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    expect(getSentryDsn()).toBe("");
    expect(buildSentryOptions()).toBeNull();
  });

  it("builds gated options with privacy defaults when the DSN is configured", () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = "https://public@o0.ingest.de.sentry.io/123";
    const options = buildSentryOptions();
    expect(options.dsn).toBe("https://public@o0.ingest.de.sentry.io/123");
    expect(options.sendDefaultPii).toBe(false);
    expect(options.beforeSend).toBe(sentryBeforeSend);
    expect(options.beforeBreadcrumb).toBe(sentryBeforeBreadcrumb);
  });
});
