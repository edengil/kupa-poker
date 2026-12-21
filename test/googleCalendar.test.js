import { describe, it, expect, vi, afterEach } from "vitest";
import {
  calendarConfigured,
  localDateTime,
  addHours,
  removeEventAttendee,
} from "../lib/googleCalendar.js";

describe("localDateTime", () => {
  it("בונה מחרוזת מקומית", () => {
    expect(localDateTime("2026-10-06", "20:00")).toBe("2026-10-06T20:00:00");
  });
  it("ברירת מחדל 20:00 כשהשעה לא תקינה", () => {
    expect(localDateTime("2026-10-06", "")).toBe("2026-10-06T20:00:00");
    expect(localDateTime("2026-10-06", "25:99")).toBe("2026-10-06T20:00:00");
  });
});

describe("addHours", () => {
  it("מוסיף 4 שעות וחוצה חצות", () => {
    expect(addHours("2026-10-06T20:00:00", 4)).toBe("2026-10-07T00:00:00");
  });
  it("מחזיר null על קלט לא תקין", () => {
    expect(addHours("not-a-date", 4)).toBeNull();
  });
});

describe("removeEventAttendee", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("מסיר אורח בשקט — ה־PATCH נושא sendUpdates=none", async () => {
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID", "cid");
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_SECRET", "csecret");
    vi.stubEnv("GOOGLE_CALENDAR_REFRESH_TOKEN", "rtok");
    const calls = [];
    const ok = (payload) => ({ ok: true, json: async () => payload, text: async () => "" });
    vi.stubGlobal("fetch", async (url, opts = {}) => {
      calls.push({ url: String(url), method: opts.method || "GET" });
      if (String(url).includes("oauth2.googleapis.com")) return ok({ access_token: "tok" });
      if ((opts.method || "GET") === "PATCH") return ok({});
      return ok({ attendees: [{ email: "stay@x.com" }, { email: "gone@x.com" }] });
    });

    await removeEventAttendee("evt1", "gone@x.com");

    const patch = calls.find((c) => c.method === "PATCH");
    expect(patch).toBeTruthy();
    expect(patch.url).toContain("sendUpdates=none");
    expect(patch.url).not.toContain("sendUpdates=all");
  });
});

describe("calendarConfigured", () => {
  it("מחזיר boolean (async)", async () => {
    expect(typeof (await calendarConfigured())).toBe("boolean");
  });
  it("false כשאין env ואין DB", async () => {
    // בלי משתני סביבה ובלי groupId — אמור להיות false
    expect(await calendarConfigured(null)).toBe(false);
  });
});
