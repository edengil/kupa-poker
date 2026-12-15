import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/* ============================================================================
   פריט #40 — אינטגרציית Sentry ב־reportError (lib/monitor):
   (1) עם DSN: נתיב ה־capture של Sentry נורה, עם payload מנוקה
       (מייל/טלפון/טוקן ב־message/stack/where לא יוצאים גולמיים).
   (2) בלי DSN: אין capture, ו־reportError עובד כרגיל (console + מייל).
   (3) captureException שזורק לא שובר את reportError ולא את שאר הערוצים.
   (4) נתיב Honeybadger עדיין נקרא.
   ============================================================================ */

const h = vi.hoisted(() => ({
  configure: vi.fn(),
  notify: vi.fn(),
  captureException: vi.fn(() => "event-id-1"),
  sendAlertEmail: vi.fn(async () => true),
}));
vi.mock("@honeybadger-io/js", () => ({ default: { configure: h.configure, notify: h.notify } }));
vi.mock("@sentry/nextjs", () => ({ captureException: h.captureException }));
vi.mock("@/lib/alertMail", () => ({ sendAlertEmail: h.sendAlertEmail }));
vi.mock("../lib/alertMail", () => ({ sendAlertEmail: h.sendAlertEmail }));

import { reportError } from "../lib/monitor.js";
import { _resetHoneybadgerForTests } from "../lib/honeybadger.js";
import { _resetSentryReportForTests } from "../lib/sentryReport.js";

const unhandled = [];
process.on("unhandledRejection", (e) => unhandled.push(String((e && e.message) || e)));

const DSN = "https://public@o0.ingest.de.sentry.io/123";

beforeEach(() => {
  vi.clearAllMocks();
  unhandled.length = 0;
  _resetHoneybadgerForTests();
  _resetSentryReportForTests();
  h.captureException.mockImplementation(() => "event-id-1");
  h.sendAlertEmail.mockImplementation(async () => true);
  process.env.HONEYBADGER_API_KEY = "k";
  process.env.NEXT_PUBLIC_SENTRY_DSN = DSN;
  delete process.env.ERROR_ALERT_WEBHOOK;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  delete process.env.HONEYBADGER_API_KEY;
  delete process.env.NEXT_PUBLIC_SENTRY_DSN;
  delete process.env.ERROR_ALERT_WEBHOOK;
  vi.restoreAllMocks();
});

describe("reportError Sentry wiring (#40)", () => {
  it("(1) triggers Sentry capture with a scrubbed payload when DSN is set", async () => {
    const err = new Error(
      "send failed for eden@example.com phone 052-1234567 Bearer abc.def-123 see https://x.example/?token=VALTOK9",
    );
    await reportError(err, "reports/send eden@example.com");
    expect(h.captureException).toHaveBeenCalledTimes(1);
    const [sentErr, opts] = h.captureException.mock.calls[0];
    const serialized = JSON.stringify({
      message: sentErr.message,
      stack: sentErr.stack,
      name: sentErr.name,
      opts,
    });
    for (const leaked of ["eden@example.com", "052-1234567", "abc.def-123", "VALTOK9"]) {
      expect(serialized).not.toContain(leaked);
    }
    expect(sentErr.message).toContain("[נמחק]");
    // המקור לא שונה
    expect(err.message).toContain("eden@example.com");
  });

  it("(2) without DSN: no capture, reportError still works (email path unchanged)", async () => {
    delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    await expect(reportError(new Error("orig failure"), "qa/no-dsn")).resolves.not.toThrow();
    expect(h.captureException).not.toHaveBeenCalled();
    expect(h.sendAlertEmail).toHaveBeenCalled();
    expect(console.error).toHaveBeenCalled();
  });

  it("(3) throwing captureException does not break reportError or other channels", async () => {
    h.captureException.mockImplementation(() => { throw new Error("sentry sync boom"); });
    process.env.ERROR_ALERT_WEBHOOK = "https://hooks.example/qa";
    const fetchSpy = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal("fetch", fetchSpy);
    await expect(reportError(new Error("orig failure"), "qa/sentry-throws")).resolves.not.toThrow();
    expect(h.sendAlertEmail).toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalled();
    expect(h.notify).toHaveBeenCalled();
  });

  it("(3b) captureException returning a rejected promise produces no unhandled rejection", async () => {
    h.captureException.mockImplementation(() => Promise.reject(new Error("sentry async boom")));
    await reportError(new Error("orig failure"), "qa/sentry-async");
    await new Promise((r) => setTimeout(r, 300));
    expect(h.sendAlertEmail).toHaveBeenCalled();
    expect(unhandled).toEqual([]);
  });

  it("(4) Honeybadger path is still invoked alongside Sentry", async () => {
    await reportError(new Error("orig failure"), "qa/both");
    expect(h.notify).toHaveBeenCalled();
    expect(h.captureException).toHaveBeenCalled();
    expect(h.sendAlertEmail).toHaveBeenCalled();
  });
});
