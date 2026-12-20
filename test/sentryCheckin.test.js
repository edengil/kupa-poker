import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/* ============================================================================
   פריט B4 שלב 2 — dual-ping ל־Sentry Crons (lib/sentryCheckin.js):
   - בלי DSN: no-op מוחלט (captureCheckIn לא נקרא), מחזיר false.
   - עם DSN: check-in ‏ok אחד עם ה־slug וה־monitorConfig של תוכנית
     ההגירה (upsert מהקוד) — cron-daily ב־crontab ‏`0 5,6 * * *`,
     ‏wa-reminders באינטרוול 2 דקות.
   - כשל של ה־SDK (זריקה / promise נדחה) לעולם לא זורק החוצה.
   ============================================================================ */

const h = vi.hoisted(() => ({
  captureCheckIn: vi.fn(() => "check-in-id-1"),
}));
vi.mock("@sentry/nextjs", () => ({ captureCheckIn: h.captureCheckIn }));

import {
  pingSentryCheckin,
  pingCronDailySentryCheckin,
  pingWaRemindersSentryCheckin,
  SENTRY_MONITOR_CRON_DAILY,
  SENTRY_MONITOR_WA_REMINDERS,
} from "../lib/sentryCheckin.js";

const originalEnv = { ...process.env };
const DSN = "https://public@o0.ingest.de.sentry.io/123";

beforeEach(() => {
  vi.clearAllMocks();
  h.captureCheckIn.mockImplementation(() => "check-in-id-1");
  delete process.env.NEXT_PUBLIC_SENTRY_DSN;
});
afterEach(() => {
  process.env = { ...originalEnv };
  vi.restoreAllMocks();
});

describe("pingSentryCheckin (lib/sentryCheckin)", () => {
  it("is a complete no-op without a DSN", () => {
    expect(pingCronDailySentryCheckin()).toBe(false);
    expect(pingWaRemindersSentryCheckin()).toBe(false);
    expect(h.captureCheckIn).not.toHaveBeenCalled();
  });

  it("cron-daily: one ok heartbeat with the plan's crontab upsert config", () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = DSN;
    expect(pingCronDailySentryCheckin()).toBe(true);
    expect(h.captureCheckIn).toHaveBeenCalledTimes(1);
    const [checkIn, config] = h.captureCheckIn.mock.calls[0];
    expect(checkIn).toEqual({ monitorSlug: "kupa-cron-daily", status: "ok" });
    expect(config).toEqual({
      schedule: { type: "crontab", value: "0 5,6 * * *" },
      checkinMargin: 15,
      timezone: "UTC",
      failureIssueThreshold: 1,
      recoveryThreshold: 1,
    });
    expect(SENTRY_MONITOR_CRON_DAILY.slug).toBe("kupa-cron-daily");
  });

  it("wa-reminders: one ok heartbeat with the plan's 2-minute interval upsert config", () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = DSN;
    expect(pingWaRemindersSentryCheckin()).toBe(true);
    expect(h.captureCheckIn).toHaveBeenCalledTimes(1);
    const [checkIn, config] = h.captureCheckIn.mock.calls[0];
    expect(checkIn).toEqual({ monitorSlug: "kupa-wa-reminders", status: "ok" });
    expect(config).toEqual({
      schedule: { type: "interval", value: 2, unit: "minute" },
      checkinMargin: 5,
      timezone: "UTC",
      failureIssueThreshold: 3,
      recoveryThreshold: 1,
    });
    expect(SENTRY_MONITOR_WA_REMINDERS.slug).toBe("kupa-wa-reminders");
  });

  it("never throws when captureCheckIn throws synchronously", () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = DSN;
    h.captureCheckIn.mockImplementation(() => { throw new Error("sdk sync boom"); });
    expect(() => pingCronDailySentryCheckin()).not.toThrow();
    expect(pingCronDailySentryCheckin()).toBe(false);
  });

  it("swallows a rejected promise returned by captureCheckIn", async () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = DSN;
    const unhandled = [];
    const onUnhandled = (e) => unhandled.push(String((e && e.message) || e));
    process.on("unhandledRejection", onUnhandled);
    try {
      h.captureCheckIn.mockImplementation(() => Promise.reject(new Error("sdk async boom")));
      expect(pingWaRemindersSentryCheckin()).toBe(true);
      await new Promise((r) => setTimeout(r, 50));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("deps injection: uses the injected capture impl", () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = DSN;
    const injected = vi.fn(() => "id-x");
    expect(pingSentryCheckin(SENTRY_MONITOR_CRON_DAILY, { captureCheckInImpl: injected })).toBe(true);
    expect(injected).toHaveBeenCalledTimes(1);
    expect(h.captureCheckIn).not.toHaveBeenCalled();
  });
});
