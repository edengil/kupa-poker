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

/* Issue #42: זוגות מפתח=ערך בטקסט חופשי וטוקנים במקטעי נתיב. */
describe("sentry scrubber — free-form KV pairs and URL path tokens (Issue #42)", () => {
  it("redacts free-form KV pairs in = form for several key names", () => {
    for (const key of ["password", "token", "secret", "api_key", "access_token", "session", "client_secret"]) {
      const out = scrubSentryString(`failed ${key}=VALKV42 end`);
      expect(out, key).not.toContain("VALKV42");
      expect(out, key).toBe(`failed ${key}=${SENTRY_REDACTED} end`);
    }
    expect(scrubSentryString("login password=hunter2 done")).toBe(
      `login password=${SENTRY_REDACTED} done`,
    );
  });

  it("redacts free-form KV pairs in colon form", () => {
    expect(scrubSentryString("password: hunter2 end")).toBe(`password: ${SENTRY_REDACTED} end`);
    expect(scrubSentryString("Authorization: Bearer abc123xyz end")).not.toContain("abc123xyz");
    expect(scrubSentryString("token: VALTOK42, retry")).toBe(`token: ${SENTRY_REDACTED}, retry`);
    expect(scrubSentryString("otp: 123456 end")).not.toContain("123456");
  });

  it("redacts JSON-style quoted KV pairs", () => {
    expect(scrubSentryString('{"password": "hunter2", "ok": 1}')).toBe(
      `{"password": "${SENTRY_REDACTED}", "ok": 1}`,
    );
    expect(scrubSentryString(`{'refresh_token': 'VALRT42'}`)).toBe(
      `{'refresh_token': '${SENTRY_REDACTED}'}`,
    );
    expect(scrubSentryString('{"secret": "my hidden value"}')).toBe(
      `{"secret": "${SENTRY_REDACTED}"}`,
    );
    expect(scrubSentryString('cfg "api_key": VALAK42 end')).not.toContain("VALAK42");
  });

  it("redacts tokens in URL path segments after keyword segments", () => {
    const out = scrubSentryUrl("https://x.example/reset/abc123token456?next=/home");
    expect(out).not.toContain("abc123token456");
    expect(out).toContain("next=/home");
    expect(scrubSentryString("go https://x.example/invite/InviteToken-42_x now")).not.toContain(
      "InviteToken-42_x",
    );
    expect(scrubSentryString("open /verify/verifyToken123 please")).toBe(
      `open /verify/${SENTRY_REDACTED} please`,
    );
    expect(scrubSentryString("open /reset/abc123token456.")).toBe(
      `open /reset/${SENTRY_REDACTED}.`,
    );
  });

  it("redacts opaque path segments even without a keyword segment", () => {
    const opaque = "Ab3dEf6hIj9Kl2Mn4Op5Qr7St8";
    expect(scrubSentryUrl(`https://x.example/share/${opaque}`)).not.toContain(opaque);
    expect(scrubSentryString(`link /files/${opaque} end`)).toBe(`link /files/${SENTRY_REDACTED} end`);
    const hex = "0123456789abcdef0123456789abcdef";
    expect(scrubSentryString(`link /download/${hex} end`)).not.toContain(hex);
  });

  it("passes clean messages and clean URLs through unchanged (no over-redaction)", () => {
    for (const clean of [
      "night settled with 3 players, total 450",
      "הערב הסתיים, סכום 1,250 ש״ח, הכל תקין",
      "author: Eden, note: the compass points north, passage: open",
      "visit /preview/world now",
      "route /auth/login and /auth/callback and /api/whatsapp stay",
      "time: 12:30, count: 42, status: ok",
    ]) {
      expect(scrubSentryString(clean), clean).toBe(clean);
    }
    expect(scrubSentryUrl("https://poker.example/preview")).toBe("https://poker.example/preview");
    expect(scrubSentryUrl("https://x.example/api/whatsapp?page=2&filter=active")).toBe(
      "https://x.example/api/whatsapp?page=2&filter=active",
    );
    expect(scrubSentryString("go https://x.example/preview?page=2 end")).toBe(
      "go https://x.example/preview?page=2 end",
    );
  });
});

/* Senior #2 memo (Issue #42): מחרוזות שחייבות לשרוד מילה־במילה, וכללי
   נתיב/שאילתה מצומצמים. */
describe("sentry scrubber — Senior #2 memo regressions (Issue #42)", () => {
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
      expect(scrubSentryString(clean), clean).toBe(clean);
    }
  });

  it("weak keys still redact in = form and in JSON-quoted form", () => {
    expect(scrubSentryString("session=abc123val end")).toBe(`session=${SENTRY_REDACTED} end`);
    expect(scrubSentryString('{"session": "abc123val"}')).toBe(`{"session": "${SENTRY_REDACTED}"}`);
    expect(scrubSentryString('{"code": "abc123val"}')).toBe(`{"code": "${SENTRY_REDACTED}"}`);
    expect(scrubSentryString("password: hunter2 end")).toBe(`password: ${SENTRY_REDACTED} end`);
  });

  it("redacts credential/credentials object keys (SENSITIVE_KEY_RE)", () => {
    expect(scrubSentryValue({ credential: "VALCRED42", credentials: "VALCRED43" })).toEqual({
      credential: SENTRY_REDACTED,
      credentials: SENTRY_REDACTED,
    });
  });

  it("real routes survive: hyphenated word slugs and segments after /w/, /api/, /preview/, /auth/", () => {
    for (const clean of [
      "go /w/payment-reminders and /api/settlement-closed and /preview/cron-daily end",
      "link /blog/payment-reminders-2024 end",
      "go /api/Ab3dEf6hIj9Kl2Mn4Op5Qr7St8 end",
      "route /auth/login and /auth/register stay",
    ]) {
      expect(scrubSentryString(clean), clean).toBe(clean);
    }
  });

  it("redacts the RSVP two-part path token shape", () => {
    const out = scrubSentryString("open /api/rsvp-confirm/abcdefgh.abcdefghijklmnop12 end");
    expect(out).not.toContain("abcdefghijklmnop12");
    expect(out).toBe(`open /api/rsvp-confirm/${SENTRY_REDACTED} end`);
  });

  it("route-scoped query rules: t only on /api/rsvp-confirm, code/state only on /callback", () => {
    const rsvp = scrubSentryUrl("https://x.example/api/rsvp-confirm?t=SECRET_T_VAL&page=2");
    expect(rsvp).not.toContain("SECRET_T_VAL");
    expect(rsvp).toContain("page=2");
    expect(scrubSentryUrl("https://x.example/other?t=keepme&page=2")).toBe(
      "https://x.example/other?t=keepme&page=2",
    );
    const cb = scrubSentryUrl("https://x.example/auth/callback?code=CODEVAL42&state=STATEVAL42&page=2");
    expect(cb).not.toContain("CODEVAL42");
    expect(cb).not.toContain("STATEVAL42");
    expect(cb).toContain("page=2");
    expect(scrubSentryUrl("https://x.example/other?code=keepcode&state=keepstate")).toBe(
      "https://x.example/other?code=keepcode&state=keepstate",
    );
    /* אותו כלל גם בטקסט חופשי */
    expect(scrubSentryString("go https://x.example/other?code=keepcode end")).toBe(
      "go https://x.example/other?code=keepcode end",
    );
    expect(scrubSentryString("open /api/rsvp-confirm?t=SECRET_T_VAL end")).not.toContain("SECRET_T_VAL");
    /* פרמטרים תמימים נשמרים */
    expect(scrubSentryUrl("https://x.example/preview?force=1&live=1&a=2&q=hi&keep=1")).toBe(
      "https://x.example/preview?force=1&live=1&a=2&q=hi&keep=1",
    );
  });
});

/* Issue #42 סבב 2: רגרסיות QA (A1–A4, ‏B1–B2, ‏sig). */
describe("sentry scrubber — round 2 QA regressions (Issue #42)", () => {
  it("A1: multi-word Authorization values (Basic and Digest) do not leak", () => {
    const basic = scrubSentryString("Authorization: Basic dXNlcjpwYXNz123");
    expect(basic).not.toContain("dXNlcjpwYXNz123");
    expect(basic).toContain(SENTRY_REDACTED);
    const basicMid = scrubSentryString("failed Authorization: Basic dXNlcjpwYXNz123 retry");
    expect(basicMid).not.toContain("dXNlcjpwYXNz123");
    const digest = scrubSentryString(
      'Authorization: Digest username="u", response="deadbeefcafe1234567890abcdef"',
    );
    expect(digest).not.toContain("deadbeefcafe1234567890abcdef");
    const digestBare = scrubSentryString(
      'Digest username="u", response="deadbeefcafe1234567890abcdef" end',
    );
    expect(digestBare).not.toContain("deadbeefcafe1234567890abcdef");
    const cookie = scrubSentryString("Cookie: sessionid=abc123secret; theme=dark");
    expect(cookie).not.toContain("abc123secret");
    /* אזכור בפרוזה בלי נקודתיים שורד */
    expect(scrubSentryString("the authorization header was missing")).toBe(
      "the authorization header was missing",
    );
  });

  it("A2: x-api-key and x-access-token redact in colon form", () => {
    expect(scrubSentryString("x-api-key: KEYVALUE98765 end")).not.toContain("KEYVALUE98765");
    expect(scrubSentryString("x-access-token: KEYVALUE98765 end")).not.toContain("KEYVALUE98765");
    expect(scrubSentryString("api-key: KEYVALUE98765 end")).not.toContain("KEYVALUE98765");
    expect(scrubSentryString("api_key: KEYVALUE98765 end")).not.toContain("KEYVALUE98765");
  });

  it("A3: URL userinfo password is dropped and the hostname survives", () => {
    const url = scrubSentryUrl("https://user:p4ssw0rdvalue@db.example.com/x");
    expect(url).not.toContain("p4ssw0rdvalue");
    expect(url).toContain("db.example.com");
    const text = scrubSentryString("go https://user:p4ssw0rdvalue@db.example.com/x end");
    expect(text).not.toContain("p4ssw0rdvalue");
    expect(text).toContain("db.example.com");
  });

  it("B1: author/passage/compass/authority object keys survive, real secrets redact", () => {
    const out = scrubSentryValue({
      author: "Eden",
      passage: "open",
      compass: "north",
      authority: "local",
      credentials: "VALCRED1",
      password: "VALPASS1",
      accessToken: "VALTOK1",
      api_key: "VALKEY1",
    });
    expect(out.author).toBe("Eden");
    expect(out.passage).toBe("open");
    expect(out.compass).toBe("north");
    expect(out.authority).toBe("local");
    expect(out.credentials).toBe(SENTRY_REDACTED);
    expect(out.password).toBe(SENTRY_REDACTED);
    expect(out.accessToken).toBe(SENTRY_REDACTED);
    expect(out.api_key).toBe(SENTRY_REDACTED);
  });

  it("B2: a shared non-circular reference survives on second use; a true cycle redacts", () => {
    const shared = { note: "hello" };
    const out = scrubSentryValue({ a: shared, b: shared });
    expect(out.a).toEqual({ note: "hello" });
    expect(out.b).toEqual({ note: "hello" });
    const cyclic = { note: "x" };
    cyclic.self = cyclic;
    const cleaned = scrubSentryValue(cyclic);
    expect(cleaned.self).toBe(SENTRY_REDACTED);
  });

  it("sig: exact sig query param redacts, sig object key and prose survive", () => {
    expect(scrubSentryUrl("https://x.example/p?sig=SIGVAL42&a=1")).not.toContain("SIGVAL42");
    expect(scrubSentryUrl("https://x.example/p?sig=SIGVAL42&a=1")).toContain("a=1");
    expect(scrubSentryString("go https://x.example/p?sig=SIGVAL42&a=1 end")).not.toContain("SIGVAL42");
    expect(scrubSentryString("go https://x.example/p?a=1&sig=SIGVAL42 end")).not.toContain("SIGVAL42");
    expect(scrubSentryValue({ sig: "keepme" })).toEqual({ sig: "keepme" });
    expect(scrubSentryString("sig: keepme end")).toBe("sig: keepme end");
  });
});

describe("Issue #42 — QA/Junior fix round", () => {
  it("substring key names are not sensitive: secretary/tokenize survive", () => {
    expect(scrubSentryString("secretary: Jane called about the meeting")).toBe(
      "secretary: Jane called about the meeting",
    );
    expect(scrubSentryString("tokenize=abc123 done")).toBe("tokenize=abc123 done");
  });

  it("escaped JSON inside a string is scrubbed", () => {
    const out = scrubSentryString('payload={"data": "{\\"password\\": \\"hunter2ESC\\"}"}');
    expect(out).not.toContain("hunter2ESC");
    expect(scrubSentryString('note "{\\"session\\": \\"abc123SESSIONID\\"}" end')).not.toContain("abc123SESSIONID");
  });

  it("weak-key colon values that are credential-shaped are scrubbed; prose survives", () => {
    expect(scrubSentryString("session: abc123SESSIONID logged")).not.toContain("abc123SESSIONID");
    expect(scrubSentryString("your verification code: 123456 please")).not.toContain("123456");
    expect(scrubSentryString("session: hunter2 is prose, not a secret")).toBe(
      "session: hunter2 is prose, not a secret",
    );
    expect(scrubSentryString("auth: pending, session: active")).toBe("auth: pending, session: active");
  });

  it("fragment params are scrubbed", () => {
    expect(scrubSentryString("go https://x.com/cb#access_token=fragSECRET99&x=1 end")).not.toContain("fragSECRET99");
  });

  it("Basic prose survives; Basic base64 is scrubbed", () => {
    expect(scrubSentryString("Basic math: 2+2=4, basic training session")).toBe(
      "Basic math: 2+2=4, basic training session",
    );
    expect(scrubSentryString("Basic authentication failed")).toBe("Basic authentication failed");
    expect(scrubSentryString("creds Basic dXNlcjpwYXNz end")).not.toContain("dXNlcjpwYXNz");
  });

  it("route-scoped scan is bounded: long spaceless code= string stays fast", () => {
    const s = "/callback?code=x&".repeat(3000);
    const t0 = Date.now();
    scrubSentryString(s);
    expect(Date.now() - t0).toBeLessThan(3000);
  });
});

/* Issue #44: מופעים חוזרים של code= בטקסט חופשי — גם המופע שאחרי & נמחק. */
describe("Issue #44 — repeated code= in free text", () => {
  it("redacts every repeated code= pair in an &-chained free-text string", () => {
    const out = scrubSentryString("code=AAA111&code=BBB222");
    expect(out).not.toContain("AAA111");
    expect(out).not.toContain("BBB222");
    expect(out).toBe(`code=${SENTRY_REDACTED}&code=${SENTRY_REDACTED}`);
    const three = scrubSentryString("leak code=AAA111&code=BBB222&code=CCC333 end");
    expect(three).not.toContain("BBB222");
    expect(three).not.toContain("CCC333");
  });

  it("redacts a repeated code= in quoted form after &", () => {
    const out = scrubSentryString('x="code=AAA111&code=BBB222"');
    expect(out).not.toContain("BBB222");
  });

  it("keeps the route-scoped URL rule: non-callback URL code params survive, callback redacts all", () => {
    expect(scrubSentryString("go https://x.example/other?code=keepcode&state=keepstate end")).toBe(
      "go https://x.example/other?code=keepcode&state=keepstate end",
    );
    expect(scrubSentryString("failed at /other?code=keep1&code=keep2 end")).toBe(
      "failed at /other?code=keep1&code=keep2 end",
    );
    const cb = scrubSentryString("go https://x.example/auth/callback?code=CODEVAL42&code=CODEVAL43 end");
    expect(cb).not.toContain("CODEVAL42");
    expect(cb).not.toContain("CODEVAL43");
  });


  it("a ? smuggled inside an earlier free-text value does not fake a query context (QA round)", () => {
    expect(scrubSentryString("note=foo/bar?x=1&code=SECRET_BBB")).not.toContain("SECRET_BBB");
    expect(scrubSentryString("code=foo/bar?x=1&code=SECRET_BBB")).not.toContain("SECRET_BBB");
    expect(scrubSentryString("a=b.c?d&code=REALCODE4")).not.toContain("REALCODE4");
    expect(scrubSentryString("error=v1.2?&code=SECRET999&code=SECRET888")).not.toContain("SECRET999");
    expect(scrubSentryString("error=v1.2?&code=SECRET999&code=SECRET888")).not.toContain("SECRET888");
  });

  it("a ? smuggled via colon/JSON/encoded separators does not fake a query context (QA round 2)", () => {
    expect(scrubSentryString('{"note":"foo/bar?x&code=SECRET_JSON2"}')).not.toContain("SECRET_JSON2");
    expect(scrubSentryString("password:foo/bar?x&code=SECRET_COLONPAIR")).not.toContain("SECRET_COLONPAIR");
    expect(scrubSentryString("note:foo/bar?x=1&code=SECRET_COLON")).not.toContain("SECRET_COLON");
    expect(scrubSentryString("note%3Dfoo/bar?x=1&code=SECRET_ENC")).not.toContain("SECRET_ENC");
    expect(scrubSentryString("note;foo/bar?x=1&code=SECRET_SEMI")).not.toContain("SECRET_SEMI");
    expect(scrubSentryString("note-foo/bar?x&code=SECRET_DASH")).not.toContain("SECRET_DASH");
  });
  it("plain text without secrets is untouched", () => {
    expect(scrubSentryString("the code word is banana & the state is fine")).toBe(
      "the code word is banana & the state is fine",
    );
    expect(scrubSentryString("status code=200 & mode=fast")).toBe("status code=200 & mode=fast");
  });
});
