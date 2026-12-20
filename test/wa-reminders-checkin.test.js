import { describe, it, expect, vi, beforeEach } from "vitest";

/* ============================================================================
   רגרסיית QA — שער ה־check-in של /api/wa-reminders (פריט B2).
   ה־QA אימת שהנתיב תקין לגמרי (403/500 → אין פינג; ריצה תקינה → פינג
   אחד) — הטסטים האלה נועלים את ההתנהגות שלא תישבר בתיקוני הצד השני.
   ============================================================================ */

const h = vi.hoisted(() => ({
  row: null,
  throwDb: false,
  pingWa: vi.fn(async () => true),
  pingWaSentry: vi.fn(async () => true),
}));

vi.mock("next/server", () => ({ NextResponse: { json: (body, init) => ({ body, status: init?.status || 200 }) } }));
vi.mock("@/lib/cronAuth", () => ({ authorizedCron: (req) => req.headers.get("x-test-auth") === "1" }));
vi.mock("@/lib/monitor", () => ({ reportError: vi.fn(async () => {}) }));
vi.mock("@/lib/honeybadgerCheckin", () => ({
  pingWaRemindersCheckin: h.pingWa,
  pingCronDailyCheckin: vi.fn(async () => true),
  pingHoneybadgerCheckin: vi.fn(async () => true),
}));
vi.mock("@/lib/sentryCheckin", () => ({
  pingWaRemindersSentryCheckin: h.pingWaSentry,
  pingCronDailySentryCheckin: vi.fn(async () => true),
  pingSentryCheckin: vi.fn(async () => true),
}));
vi.mock("@/lib/env", () => ({
  envValue: (name) =>
    ({ KUPA_GROUP_SLUG: "g1", WHAPI_TOKEN: "tok", WHATSAPP_OWNER: "972500000000", WHAPI_GROUP_ID: "grp@g.us", WA_REMINDERS_TOKEN: "" })[name] || "",
}));
vi.mock("@/lib/whatsapp", () => ({
  sendToGroup: vi.fn(async () => ({ ok: true })),
  maybeRemindPending: vi.fn(() => null),
  maybeRemindBitIdle: vi.fn(() => null),
}));
vi.mock("@/lib/supabaseAdmin", () => ({
  getAdminSupabase: () => {
    if (h.throwDb) throw new Error("db exploded");
    return {
      rpc: async () => ({ data: "2026-10-24T20:00:01.000Z", error: null }),
      from() {
        const chain = {
          select: () => chain,
          eq: () => chain,
          single: async () => ({ data: h.row, error: null }),
          maybeSingle: async () => ({ data: h.row, error: null }),
        };
        return chain;
      },
    };
  },
}));

import { GET } from "../app/api/wa-reminders/route.js";

function makeReq(auth) {
  const headers = { get: (k) => (k === "x-test-auth" ? (auth ? "1" : "0") : null) };
  return { url: "https://x/api/wa-reminders", headers };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.throwDb = false;
  h.row = { id: 7, slug: "g1", live: null, config: { botOn: true } };
});

describe("wa-reminders check-in gating", () => {
  it("403 -> no ping", async () => {
    const res = await GET(makeReq(false));
    expect(res.status).toBe(403);
    expect(h.pingWa).not.toHaveBeenCalled();
    expect(h.pingWaSentry).not.toHaveBeenCalled();
  });

  it("ok run (no reminder needed) -> exactly one ping", async () => {
    const res = await GET(makeReq(true));
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(h.pingWa).toHaveBeenCalledTimes(1);
    /* ‏dual-ping (B4 שלב 2): אותו שער בדיוק גם ל־Sentry Crons */
    expect(h.pingWaSentry).toHaveBeenCalledTimes(1);
  });

  it("internal failure (db throws) -> 500 and no ping", async () => {
    h.throwDb = true;
    const res = await GET(makeReq(true));
    expect(res.status).toBe(500);
    expect(h.pingWa).not.toHaveBeenCalled();
  });
});
