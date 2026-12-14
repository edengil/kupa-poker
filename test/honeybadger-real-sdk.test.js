import { describe, expect, it } from "vitest";
import Honeybadger from "@honeybadger-io/js";
import { sanitizeHbNotice } from "../lib/honeybadgerSanitize.js";

/* ============================================================================
   רגרסיית QA (H1) — אינטגרציה מול ה־SDK האמיתי ‎@honeybadger-io/js 6.17.4,
   בלי mock: בונים notice כמו Client.makeNotice, מריצים את ה־beforeNotify
   האמיתי (sanitizeHbNotice), ובונים את ה־payload כמו Client.__buildPayload.
   ה־payload הסופי — מה שיוצא מהמכונה ל־Honeybadger — חייב להיות נקי לגמרי.

   רקע: המנקה המקורי נכתב למבנה מקונן בדוי ({error:{...}}) שלא קיים ב־SDK;
   ה־notice האמיתי שטוח, וה־message/stack/cause הגולמיים דלפו ל־payload.
   ============================================================================ */

const SECRETS = ["eden@example.com", "052-1234567", "VALTOK9", "admin@kupa.example", "050-7654321"];

describe("honeybadger real SDK notice -> payload (no mock)", () => {
  it("the final payload contains no secrets anywhere", () => {
    Honeybadger.configure({ apiKey: "qa-fake-key", environment: "test", beforeNotify: sanitizeHbNotice });
    const err = new Error("send failed for eden@example.com phone 052-1234567 token=VALTOK9");
    err.cause = new Error("root cause for admin@kupa.example");
    const notice = Honeybadger.makeNotice(err, {
      context: { where: "qa", note: "call 050-7654321" },
      tags: ["qa"],
    });
    expect(notice).toBeTruthy();
    /* ה־notice שטוח — אין error/request מקוננים */
    expect(notice.error).toBeUndefined();
    expect(typeof notice.message).toBe("string");

    expect(sanitizeHbNotice(notice)).toBe(true);
    expect(notice.message).not.toContain("eden@example.com");
    expect(notice.message).not.toContain("052-1234567");
    expect(String(notice.stack).split("\n")[0]).not.toContain("eden@example.com");
    expect(notice.cause.message).not.toContain("admin@kupa.example");
    expect(JSON.stringify(notice.context)).not.toContain("050-7654321");

    notice.__breadcrumbs = notice.__breadcrumbs || [];
    const payload = Honeybadger.__buildPayload(notice);
    const serialized = JSON.stringify(payload);
    for (const secret of SECRETS) {
      expect(serialized, `payload leaks ${secret}`).not.toContain(secret);
    }
    expect(payload.error.message).toContain("[נמחק]");
    expect(payload.error.causes).toHaveLength(1);
    expect(payload.error.causes[0].message).toContain("[נמחק]");
    expect(payload.request.context.note).toContain("[נמחק]");
  });

  it("request-side fields (url/params/session/headers/cgiData/details) are clean in the payload", () => {
    Honeybadger.configure({ apiKey: "qa-fake-key", environment: "test", beforeNotify: sanitizeHbNotice });
    const notice = Honeybadger.makeNotice(new Error("boom"), {
      context: { where: "qa" },
      tags: ["qa", "call 052-1234567"],
    });
    notice.url = "https://x.example/path?secret_key=VALSECRET1&ok=1";
    notice.params = { auth: "VALAUTH1", q: "eden@example.com" };
    notice.session = { user: "eden@example.com" };
    notice.headers = { Authorization: "Bearer VALBEARER1", "X-Ok": "fine" };
    notice.cgiData = { HTTP_X: "eden@example.com" };
    notice.details = { note: "call 052-1234567" };
    notice.__breadcrumbs = [
      { category: "custom", message: "for eden@example.com", metadata: { token: "VALTOK1" }, timestamp: "t" },
    ];
    sanitizeHbNotice(notice);
    const payload = Honeybadger.__buildPayload(notice);
    const serialized = JSON.stringify(payload);
    for (const secret of ["VALSECRET1", "VALAUTH1", "VALBEARER1", "VALTOK1", "eden@example.com", "052-1234567"]) {
      expect(serialized, `payload leaks ${secret}`).not.toContain(secret);
    }
    expect(payload.request.params.auth).toBe("[נמחק]");
    expect(payload.error.tags.join(" ")).not.toContain("052-1234567");
  });
});
