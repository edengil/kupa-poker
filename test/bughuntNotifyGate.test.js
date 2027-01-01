/* ממצא ציד־באגים 1 (1.1.2027): מסלול ה־settlement של notify-transfers
   לא שולח הוראות תשלום לשחקנים כשהחלוקה הידנית שבורה (manualError) —
   התוכנית המוגשת אז היא תוכנית־רפאים מחושבת־מחדש. המנהל מקבל שגיאה
   ברורה (409); בערב תקין הפושים יוצאים כרגיל. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NIGHT_24_10 } from "./fixtures/night-2026-10-24.js";
import { POT_SINK_NAME } from "../lib/nightShare.js";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "anon-key";

const h = vi.hoisted(() => ({
  pushToTargets: vi.fn(async () => ({ sent: 1 })),
  row: null,
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "u1", email: "admin@x" } }, error: null }),
    },
  }),
}));
vi.mock("@/lib/supabaseAdmin", () => ({
  getAdminSupabase: () => ({
    from(table) {
      if (table === "groups") {
        const chain = {
          select: () => chain,
          eq: () => chain,
          single: async () => ({ data: h.row, error: null }),
        };
        return chain;
      }
      /* push_subscriptions: שרשרת eq שניתנת ל־await */
      const subs = [
        { id: 1, endpoint: "e1", p256dh: "p", auth: "a", player_name: "קובי סעדה" },
        { id: 2, endpoint: "e2", p256dh: "p", auth: "a", player_name: "עדן גיל" },
        { id: 3, endpoint: "e3", p256dh: "p", auth: "a", player_name: "נתנאל כהן" },
      ];
      const chain = {
        select: () => chain,
        eq: () => chain,
        then: (resolve) => resolve({ data: subs }),
      };
      return chain;
    },
  }),
}));
vi.mock("@/lib/push", () => ({ pushToTargets: h.pushToTargets }));
vi.mock("@/lib/monitor", () => ({ reportError: vi.fn(async () => {}) }));
vi.mock("next/server", () => ({
  NextResponse: { json: (body, init) => ({ body, status: init?.status || 200 }) },
}));

const { POST } = await import("../app/api/notify-transfers/route.js");

const APPROVED = { settlementApprovedAt: "2026-10-25T00:00:00.000Z" };
const FAILING_MS = {
  ...NIGHT_24_10.manualSettlement,
  manualPayments: [{ from: "דור לירז", to: POT_SINK_NAME, amount: 500 }],
};

function req(body) {
  return {
    headers: { get: (k) => (k === "authorization" ? "Bearer <redacted>" : null) },
    json: async () => body,
  };
}
const settleBody = { slug: "g1", sessionId: NIGHT_24_10.id, action: "settlement" };

beforeEach(() => {
  vi.clearAllMocks();
  h.pushToTargets.mockResolvedValue({ sent: 1 });
});

describe("notify-transfers settlement — שער manualError", () => {
  it("חלוקה ידנית שבורה: 409 עם שגיאה ברורה, אפס פושים", async () => {
    const session = { ...NIGHT_24_10, ...APPROVED, manualSettlement: FAILING_MS };
    h.row = { id: "g1", slug: "g1", data: { sessions: [session] } };
    const res = await POST(req(settleBody));
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("החלוקה הידנית של הערב לא נטענה");
    expect(h.pushToTargets).not.toHaveBeenCalled();
  });

  it("ערב תקין מאושר: הפושים יוצאים כרגיל", async () => {
    const session = { ...NIGHT_24_10, ...APPROVED };
    h.row = { id: "g1", slug: "g1", data: { sessions: [session] } };
    const res = await POST(req(settleBody));
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.sent).toBeGreaterThan(0);
    expect(h.pushToTargets).toHaveBeenCalled();
  });
});
