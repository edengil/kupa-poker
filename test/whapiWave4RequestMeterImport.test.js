/* ============================================================================
   מעקב גל Whapi 4 (B15) — כיסוי ישיר לנתיב הייבוא הדינמי של recordWaRequest.

   lib/wa/requestMeter.js טוען את לקוח האדמין דינמית
   ‏(await import("@/lib/supabaseAdmin")) רק כשלא הוזרק supabase — כך
   מודולים שמייבאים את הרושם בעקיפין (waPins) לא גוררים את לקוח האדמין
   לגרף הסטטי. כל הטסטים הישירים הקיימים של הרושם מזריקים supabase,
   ולכן הענף הזה לא כוסה ישירות (רק בעקיפין דרך נתיב /api/health).
   כאן: קריאה בלי הזרקה חייבת לכתוב דרך לקוח האדמין מהייבוא הדינמי;
   כשל בייבוא/במפעל הלקוח = false בלי חריגה (fail-open); ועם הזרקה —
   לקוח האדמין לא נדרש בכלל.
   ============================================================================ */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ sb: null, throwAdmin: false, adminCalls: 0 }));

vi.mock("@/lib/supabaseAdmin", () => ({
  getAdminSupabase: () => {
    h.adminCalls += 1;
    if (h.throwAdmin) throw new Error("admin factory boom");
    return h.sb;
  },
}));

import { recordWaRequest } from "../lib/wa/requestMeter.js";

/* לקוח CAS מזויף — אותו דפוס כמו whapiWave4Meter.test.js */
function casFakeSupabase(initialConfig = {}) {
  const state = { config: initialConfig, updatedAt: 1000 };
  const sb = {
    rpc: async (fn, args) => {
      if (fn !== "write_group_cas") throw new Error(`unexpected rpc ${fn}`);
      if (args.p_expected_updated_at != null && args.p_expected_updated_at !== state.updatedAt) {
        return { data: null, error: null };
      }
      if (args.p_patch?.config) state.config = args.p_patch.config;
      state.updatedAt += 1;
      return { data: state.updatedAt, error: null };
    },
    from() {
      const chain = {
        select: () => chain,
        eq: () => chain,
        single: async () => ({
          data: { id: 7, config: state.config, updated_at: state.updatedAt },
          error: null,
        }),
      };
      return chain;
    },
  };
  return { sb, state };
}

const NOV_2026 = Date.UTC(2026, 10, 8, 10, 0);

describe("B15 — recordWaRequest: נתיב הייבוא הדינמי של לקוח האדמין", () => {
  beforeEach(() => {
    h.throwAdmin = false;
    h.adminCalls = 0;
  });

  it("בלי supabase מוזרק — כותב דרך לקוח האדמין מהייבוא הדינמי ומצטבר", async () => {
    const { sb, state } = casFakeSupabase({ botOn: true });
    h.sb = sb;
    await expect(
      recordWaRequest({ groupId: 7, kind: "health", count: 2, now: NOV_2026 })
    ).resolves.toBe(true);
    await expect(
      recordWaRequest({ groupId: 7, kind: "pin", now: NOV_2026 })
    ).resolves.toBe(true);
    expect(h.adminCalls).toBe(2);
    expect(state.config.botOn).toBe(true);
    expect(state.config.waRequests.byKind.health).toBe(2);
    expect(state.config.waRequests.byKind.pin).toBe(1);
    expect(state.config.waRequests.total).toBe(3);
  });

  it("מפעל לקוח האדמין זורק — false בלי חריגה (fail-open גם בענף הדינמי)", async () => {
    h.sb = casFakeSupabase({}).sb;
    h.throwAdmin = true;
    await expect(
      recordWaRequest({ groupId: 7, kind: "health", now: NOV_2026 })
    ).resolves.toBe(false);
    expect(h.adminCalls).toBe(1);
  });

  it("עם supabase מוזרק — לקוח האדמין לא נדרש בכלל", async () => {
    const { sb, state } = casFakeSupabase({});
    h.sb = null;
    h.throwAdmin = true; /* אם הענף הדינמי היה נדרש — היה זורק */
    await expect(
      recordWaRequest({ supabase: sb, groupId: 7, kind: "send", now: NOV_2026 })
    ).resolves.toBe(true);
    expect(h.adminCalls).toBe(0);
    expect(state.config.waRequests.byKind.send).toBe(1);
  });

  it("בלי groupId/kind — false בלי לגעת בייבוא הדינמי", async () => {
    h.sb = casFakeSupabase({}).sb;
    await expect(recordWaRequest({ kind: "pin", now: NOV_2026 })).resolves.toBe(false);
    await expect(recordWaRequest({ groupId: 7, now: NOV_2026 })).resolves.toBe(false);
    expect(h.adminCalls).toBe(0);
  });
});
