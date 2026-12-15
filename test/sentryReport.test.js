import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/* ============================================================================
   פריט #40 — חיווט Sentry ישיר (lib/sentryReport.js):
   - בלי DSN: no-op מוחלט (captureException לא נקרא), מחזיר false.
   - עם DSN: captureException נקרא עם Error/context מנוקים — מייל,
     טלפון וטוקן מה־message/stack/where/context לא יוצאים גולמיים.
   - כשל של ה־SDK (זריקה סינכרונית או promise נדחה) לעולם לא זורק.
   ============================================================================ */

const h = vi.hoisted(() => ({
  captureException: vi.fn(() => "event-id-1"),
}));
vi.mock("@sentry/nextjs", () => ({ captureException: h.captureException }));

import { reportToSentry, isSentryReportEnabled, _resetSentryReportForTests } from "../lib/sentryReport.js";

const originalEnv = { ...process.env };
const DSN = "https://public@o0.ingest.de.sentry.io/123";

beforeEach(() => {
  vi.clearAllMocks();
  h.captureException.mockImplementation(() => "event-id-1");
  _resetSentryReportForTests();
  delete process.env.NEXT_PUBLIC_SENTRY_DSN;
});
afterEach(() => {
  process.env = { ...originalEnv };
  vi.restoreAllMocks();
});

describe("reportToSentry (lib/sentryReport)", () => {
  it("is a complete no-op without a DSN", () => {
    expect(isSentryReportEnabled()).toBe(false);
    expect(reportToSentry(new Error("boom"), "somewhere")).toBe(false);
    expect(h.captureException).not.toHaveBeenCalled();
  });

  it("captures a scrubbed copy when DSN is set (original untouched)", () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = DSN;
    expect(isSentryReportEnabled()).toBe(true);
    const err = new Error(
      "send failed for eden@example.com phone 052-1234567 Bearer abc.def-123 see https://x.example/?token=VALTOK9",
    );
    err.cause = new Error("root for admin@kupa.example");
    expect(reportToSentry(err, "reports/send eden@example.com", { token: "VALCTX9", note: "call 050-7654321" })).toBe(true);
    expect(h.captureException).toHaveBeenCalledTimes(1);
    const [sentErr, opts] = h.captureException.mock.calls[0];
    expect(sentErr).not.toBe(err);
    expect(sentErr).toBeInstanceOf(Error);
    const serialized = JSON.stringify({
      message: sentErr.message,
      stack: sentErr.stack,
      cause: sentErr.cause && sentErr.cause.message,
      opts,
    });
    for (const leaked of ["eden@example.com", "admin@kupa.example", "052-1234567", "050-7654321", "abc.def-123", "VALTOK9", "VALCTX9"]) {
      expect(serialized).not.toContain(leaked);
    }
    expect(sentErr.message).toContain("[נמחק]");
    expect(opts.tags.where).not.toContain("eden@example.com");
    expect(opts.extra.where).not.toContain("eden@example.com");
    // המקור לא שונה
    expect(err.message).toContain("eden@example.com");
    expect(err.cause.message).toContain("admin@kupa.example");
  });

  it("handles non-Error values by scrubbing their string form", () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = DSN;
    expect(reportToSentry("plain failure for eden@example.com", "x")).toBe(true);
    const [sentErr] = h.captureException.mock.calls[0];
    expect(sentErr.message).not.toContain("eden@example.com");
  });

  it("never throws when captureException throws synchronously", () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = DSN;
    h.captureException.mockImplementation(() => { throw new Error("sdk sync boom"); });
    expect(() => reportToSentry(new Error("boom"), "x")).not.toThrow();
    expect(reportToSentry(new Error("boom"), "x")).toBe(false);
  });

  it("swallows a rejected promise returned by captureException", async () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = DSN;
    const unhandled = [];
    const onUnhandled = (e) => unhandled.push(String((e && e.message) || e));
    process.on("unhandledRejection", onUnhandled);
    try {
      h.captureException.mockImplementation(() => Promise.reject(new Error("sdk async boom")));
      expect(reportToSentry(new Error("boom"), "x")).toBe(true);
      await new Promise((r) => setTimeout(r, 50));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
