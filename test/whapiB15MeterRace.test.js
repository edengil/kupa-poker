/* ============================================================================
   מעקב B15 — מרוץ כתיבות המד בתוך ensurePin (אומץ מטסט ה־QA העוין).

   רקע: תיקון B15-2 הראשון הפך את notePinCall ללא־חוסם על ידי הרצת
   כתיבות recordWaRequest במקביל לקריאות ה־Whapi. תחת latency ריאלי של
   ה־CAS הכתיבות המקביליות של אותו ensurePin התנגשו זו בזו, ומעבר
   ל־retries:3 של recordWaRequest ספירות אבדו בשקט (בטסט העוין: רק
   3/6 נחתו). התיקון: צבירה מקומית בזיכרון + כתיבת מד אחת מצטברת
   בנקודת הניקוז.

   התרחיש כאן הוא תרחיש ה־latency של ה־QA כלשונו: השהיית CAS של
   5ms על קריאה ועל כתיבה + תרחיש החלפת־הפין המלא (החלפת סלוט +
   2 קורבנות מגבלה + נעיצה סופית = 6 קריאות pin/unpin). הוא חייב
   להיכשל על נוסח הכתיבות־המקביליות ולעבור על הצבירה.
   ============================================================================ */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { ensurePin } from "../lib/waPins.js";

/* לקוח CAS מזויף מקומי — זהה לזה של טסט ה־QA (כולל תמיכה בקונפליקטים). */
function casFake(initialConfig = {}, opts = {}) {
  const state = { config: initialConfig, updatedAt: 1000, conflictsLeft: opts.conflicts || 0, rpcCalls: 0 };
  const sb = {
    rpc: async (fn, args) => {
      state.rpcCalls += 1;
      if (state.conflictsLeft > 0) { state.conflictsLeft -= 1; return { data: null, error: null }; }
      if (args.p_expected_updated_at != null && args.p_expected_updated_at !== state.updatedAt) return { data: null, error: null };
      if (args.p_patch?.config) state.config = args.p_patch.config;
      state.updatedAt += 1;
      return { data: state.updatedAt, error: null };
    },
    from() {
      const chain = {
        select: () => chain, eq: () => chain,
        single: async () => ({ data: { id: 7, config: state.config, updated_at: state.updatedAt }, error: null }),
      };
      return chain;
    },
  };
  return { sb, state };
}

/* זרימת החלפת־הפין המלאה של ה־QA: 3 פינים קיימים, נעיצת year חדשה —
   החלפת סלוט (unpin), שני ניסיונות pin שנדחים במגבלה ושני קורבנות
   (unpin ×2), נעיצה סופית מוצלחת. סה״כ 6 קריאות Whapi ‏(pin/unpin). */
function pinSwapFetch(fetchMock) {
  let pinAttempts = 0;
  fetchMock.mockImplementation(async (url, opts) => {
    if (opts?.method === "POST") {
      pinAttempts += 1;
      if (pinAttempts <= 2) return { ok: false, status: 429, text: async () => "limit" };
      return { ok: true, text: async () => "" };
    }
    return { ok: true, text: async () => "" }; // DELETE unpin
  });
}

const PINS = {
  night: { messageId: "n1" }, month: { messageId: "m1" }, year: { messageId: "y1", key: "2026" },
};

describe("B15 — מד הפינים תחת מרוץ CAS (טסט QA מאומץ)", () => {
  let fetchMock;
  beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("תרחיש החלפת־פין מלא בלי latency — בקרה: המד == 6 קריאות שיצאו", async () => {
    const { sb, state } = casFake({});
    pinSwapFetch(fetchMock);
    const out = await ensurePin("year", "new-year", { key: "2027" }, { token: "tok", pins: PINS, meterCtx: { supabase: sb, groupId: 7 } });
    expect(out.ok).toBe(true);
    expect(fetchMock.mock.calls.length).toBe(6);
    expect(state.config.waRequests?.byKind?.pin).toBe(6);
    expect(state.config.waRequests?.total).toBe(6);
  });

  it("תרחיש החלפת־פין מלא עם latency של CAS ‏(5ms קריאה+כתיבה) — המד == כל הקריאות שיצאו", async () => {
    const { sb, state } = casFake({});
    const delay = () => new Promise((r) => setTimeout(r, 5));
    const origRpc = sb.rpc; sb.rpc = async (...a) => { await delay(); return origRpc(...a); };
    const origFrom = sb.from.bind(sb);
    sb.from = (...a) => { const c = origFrom(...a); const os = c.single; c.single = async () => { await delay(); return os(); }; return c; };
    pinSwapFetch(fetchMock);
    const out = await ensurePin("year", "new-year", { key: "2027" }, { token: "tok", pins: PINS, meterCtx: { supabase: sb, groupId: 7 } });
    expect(out.ok).toBe(true);
    const totalCalls = fetchMock.mock.calls.length;
    expect(totalCalls).toBe(6);
    expect(state.config.waRequests?.byKind?.pin).toBe(totalCalls);
    expect(state.config.waRequests?.total).toBe(totalCalls);
    /* צבירה: כל 6 הספירות נחתו בכתיבת CAS מצטברת אחת — גרסת השורה
       זזה פעם אחת בלבד, לא 6 כתיבות מתחרות. */
    expect(state.rpcCalls).toBe(1);
  });
});
