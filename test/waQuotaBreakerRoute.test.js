import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  sendToGroup: vi.fn(async () => ({ ok: true })),
  maybeRemindPending: vi.fn(() => null),
  maybeRemindBitIdle: vi.fn(() => null),
  reportError: vi.fn(async () => {}),
  row: null,
  writes: [],
}));

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body, init) => ({ body, status: init?.status || 200 }),
  },
}));
vi.mock("@/lib/cronAuth", () => ({ authorizedCron: (req) => req.headers.get("x-test-auth") === "1" }));
vi.mock("@/lib/monitor", () => ({ reportError: h.reportError }));
vi.mock("@/lib/env", () => ({
  envValue: (name) =>
    ({ KUPA_GROUP_SLUG: "g1", WHAPI_TOKEN: "tok", WHATSAPP_OWNER: "972500000000", WHAPI_GROUP_ID: "grp@g.us", WA_REMINDERS_TOKEN: "remind-tok" })[name] || "",
}));
vi.mock("@/lib/whatsapp", () => ({
  sendToGroup: h.sendToGroup,
  maybeRemindPending: h.maybeRemindPending,
  maybeRemindBitIdle: h.maybeRemindBitIdle,
}));
vi.mock("@/lib/supabaseAdmin", () => ({
  getAdminSupabase: () => ({
    rpc: async (_fn, args) => {
      h.writes.push(args.p_patch);
      return { data: "2026-10-24T20:00:01.000Z", error: null };
    },
    from() {
      const chain = {
        select: () => chain,
        eq: () => chain,
        single: async () => ({ data: h.row, error: null }),
        maybeSingle: async () => ({ data: h.row, error: null }),
        update: (payload) => {
          h.writes.push(payload);
          return { eq: async () => ({ error: null }) };
        },
      };
      return chain;
    },
  }),
}));

import { GET } from "../app/api/wa-reminders/route.js";

function makeReq(auth = true) {
  const headers = {
    get: (k) => (k === "x-test-auth" ? (auth ? "1" : "0") : null),
  };
  return { url: "https://x/api/wa-reminders", headers };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.writes = [];
  h.row = { id: 7, slug: "g1", live: { players: [{ name: "אבי" }] }, config: { botOn: true } };
  h.maybeRemindPending.mockReturnValue(null);
  h.maybeRemindBitIdle.mockReturnValue(null);
  h.sendToGroup.mockResolvedValue({ ok: true });
});

describe("wa-reminders — מפסק מכסה פתוח (גל Whapi 1)", () => {
  it("מפסק פתוח — דילוג שקט: בלי בדיקת תזכורת, בלי שליחה, בלי כתיבה", async () => {
    h.row = { ...h.row, config: { botOn: true, waQuotaDeadAt: Date.now() } };
    const res = await GET(makeReq());
    expect(res.body).toMatchObject({ ok: true, skipped: "quota dead" });
    expect(h.maybeRemindPending).not.toHaveBeenCalled();
    expect(h.maybeRemindBitIdle).not.toHaveBeenCalled();
    expect(h.sendToGroup).not.toHaveBeenCalled();
    expect(h.reportError).not.toHaveBeenCalled();
    expect(h.writes).toHaveLength(0);
  });

  it("דגל שריד מחודש קודם לא חוסם — הנתיב רץ כרגיל", async () => {
    const stale = Date.now() - 40 * 24 * 3600 * 1000;
    h.row = { ...h.row, config: { botOn: true, waQuotaDeadAt: stale } };
    const res = await GET(makeReq());
    expect(res.body).toMatchObject({ ok: true, reminded: null });
    expect(h.maybeRemindPending).toHaveBeenCalled();
  });

  it("כשל מכסה בשליחת התזכורת — בלי reportError (מכוסה במפסק וב־diag)", async () => {
    h.maybeRemindPending.mockImplementation((_live, now) => ({
      live: { players: [{ name: "אבי" }], pendingRemindedAt: now },
      attemptLive: { players: [{ name: "אבי" }], pendingRemindAttemptAt: now },
      ownerDm: "יש ממתינים",
      reply: null,
    }));
    h.sendToGroup.mockRejectedValueOnce(new Error("Whapi send failed (402): trial version limit"));
    const res = await GET(makeReq());
    expect(res.body).toMatchObject({ ok: true, reminded: "pending", sent: false });
    expect(h.reportError).not.toHaveBeenCalled();
  });

  it("כשל אחר בשליחת התזכורת — reportError עדיין נקרא כרגיל", async () => {
    h.maybeRemindPending.mockImplementation((_live, now) => ({
      live: { players: [{ name: "אבי" }], pendingRemindedAt: now },
      attemptLive: { players: [{ name: "אבי" }], pendingRemindAttemptAt: now },
      ownerDm: "יש ממתינים",
      reply: null,
    }));
    h.sendToGroup.mockRejectedValueOnce(new Error("Whapi send failed (404): not found"));
    const res = await GET(makeReq());
    expect(res.body).toMatchObject({ ok: true, reminded: "pending", sent: false });
    expect(h.reportError).toHaveBeenCalledTimes(1);
  });
});
