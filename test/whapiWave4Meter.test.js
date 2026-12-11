/* ============================================================================
   גל Whapi 4 — מדידה:
   (א) מד בקשות כולל (config.waRequests): פונקציות טהורות + רושם CAS
       fail-open + גלגול חודש.
   (ב) שליחות: byKind.send מתקפל באותה כתיבה של recordWaSend, זהה
       לאוכלוסיית waQuota.requests.
   (ג) נוכחות: התביעה המוצלחת של גל 3 סופרת presence פעם אחת בדיוק לכל
       PUT; נתיב ה־fail-open יורה PUT בלי ספירה (מתועד) ובלי לזרוק.
   (ד) פינים: כל pin/unpin בפועל נספר כשמועבר meterCtx; כשל מד לא משנה
       את תוצאת הנעיצה.
   (ה) ‏/api/health: שתי פגיעות בתוך ה־TTL = סבב Whapi אחד; ‏?live=1 מכריח
       טרי; חלקי המסד טריים גם בפגיעת מטמון; האבטחה ללא שינוי; קריאות
       ה־health נספרות רק בסבב טרי.
   ============================================================================ */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/* ---------- מצב משותף + לקוח מזויף לדף ה־health ולרושם ---------- */
const h = vi.hoisted(() => ({
  row: null,
  version: 0,
  failCas: false,
  whapiCalls: { health: 0, settings: 0 },
}));

function makeFakeSupabase() {
  return {
    rpc: async (_fn, args) => {
      if (h.failCas) return { data: null, error: { message: "cas boom" } };
      if (args.p_expected_updated_at != null && args.p_expected_updated_at !== `v${h.version}`) {
        return { data: null, error: null }; /* conflict */
      }
      if (args.p_patch?.config) h.row.config = args.p_patch.config;
      h.version += 1;
      return { data: `v${h.version}`, error: null };
    },
    from(table) {
      if (table === "diag_events") {
        return { insert: async () => ({ error: null }) };
      }
      const chain = {
        select: () => chain,
        eq: () => chain,
        single: async () => ({
          data: { ...h.row, updated_at: `v${h.version}` },
          error: null,
        }),
        maybeSingle: async () => ({
          data: { ...h.row, updated_at: `v${h.version}` },
          error: null,
        }),
      };
      return chain;
    },
  };
}

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body, init) => ({ body, status: init?.status || 200 }),
  },
}));
vi.mock("@/lib/supabaseAdmin", () => ({ getAdminSupabase: () => makeFakeSupabase() }));
vi.mock("@/lib/env", () => ({
  envValue: (name) =>
    ({ WHAPI_TOKEN: "tok", KUPA_GROUP_SLUG: "g1", WHATSAPP_WEBHOOK_SECRET: "whsec" })[name] || "",
  hasEnv: (name) => name === "WHAPI_TOKEN" || name === "KUPA_GROUP_SLUG",
}));
vi.mock("@/lib/cronAuth", () => ({
  authorizedAdmin: (req) => new URL(req.url).searchParams.get("secret") === "adm",
}));
vi.mock("@/lib/groupSlug", () => ({ resolveEffectiveSlug: async () => "g1" }));

import {
  applyWaRequest,
  waRequestsView,
  emptyWaRequests,
} from "../lib/wa/quota.js";
import { recordWaRequest } from "../lib/wa/requestMeter.js";
import { recordWaSend } from "../lib/wa/healthServer.js";
import { ensurePin } from "../lib/waPins.js";
import { GET as healthGET, resetHealthWhapiCacheForTests } from "../app/api/health/route.js";

/* ---------- לקוח CAS מזויף מקומי (כמו wave5Quota) ---------- */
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
    from(table) {
      if (table === "diag_events") {
        return { insert: async () => ({ error: null }) };
      }
      const chain = {
        select: () => chain,
        eq: () => chain,
        single: async () => ({
          data: { id: 7, config: state.config, updated_at: state.updatedAt },
          error: null,
        }),
        maybeSingle: async () => ({
          data: { id: 7, config: state.config, updated_at: state.updatedAt },
          error: null,
        }),
      };
      return chain;
    },
  };
  return { sb, state };
}

const NOV_2026 = Date.UTC(2026, 10, 8, 10, 0); // 12:00 שעון ישראל, 8.11.2026

describe("גל 4 (א) — מד הבקשות, טהור", () => {
  it("סופר לפי סוג, סוג לא־ידוע נופל ל־other, ו־total הוא סכום byKind", () => {
    let r = applyWaRequest(null, "send", { now: NOV_2026 });
    r = applyWaRequest(r, "presence", { now: NOV_2026 });
    r = applyWaRequest(r, "health", { now: NOV_2026, count: 2 });
    r = applyWaRequest(r, "weird", { now: NOV_2026 });
    expect(r.month).toBe("2026-11");
    expect(r.byKind).toEqual({ send: 1, presence: 1, pin: 0, health: 2, other: 1 });
    expect(r.total).toBe(5);
  });

  it("גלגול חודש (ירושלים) מאפס את המד", () => {
    const prev = { month: "2026-10", total: 900, byKind: { send: 900, presence: 0, pin: 0, health: 0, other: 0 } };
    const r = applyWaRequest(prev, "pin", { now: NOV_2026 });
    expect(r).toMatchObject({ month: "2026-11", total: 1 });
    expect(r.byKind.pin).toBe(1);
    expect(r.byKind.send).toBe(0);
  });

  it("תצוגה: חודש ישן מוצג כאפס; רמות ok/near/full מול תקציב 1,000", () => {
    expect(waRequestsView({ month: "2026-10", total: 999, byKind: {} }, NOV_2026).total).toBe(0);
    expect(waRequestsView({ month: "2026-11", total: 100, byKind: { send: 100 } }, NOV_2026)).toMatchObject({
      total: 100, remaining: 900, level: "ok", requestsLimit: 1000,
    });
    expect(waRequestsView({ month: "2026-11", total: 850, byKind: {} }, NOV_2026).level).toBe("near");
    expect(waRequestsView({ month: "2026-11", total: 1000, byKind: {} }, NOV_2026).level).toBe("full");
    expect(waRequestsView(undefined, NOV_2026)).toMatchObject({ total: 0, byKind: emptyWaRequests().byKind });
  });
});

describe("גל 4 (א) — recordWaRequest דרך CAS", () => {
  it("מצטבר על ה־config הטרי ושומר מפתחות אחרים", async () => {
    const { sb, state } = casFakeSupabase({ botOn: true });
    expect(await recordWaRequest({ supabase: sb, groupId: 7, kind: "health", count: 2 })).toBe(true);
    expect(await recordWaRequest({ supabase: sb, groupId: 7, kind: "health", count: 2 })).toBe(true);
    expect(state.config.botOn).toBe(true);
    expect(state.config.waRequests.total).toBe(4);
    expect(state.config.waRequests.byKind.health).toBe(4);
  });

  it("כשל CAS → false, בלי חריגה; חסר groupId/kind → false בלי כתיבה", async () => {
    const boom = {
      rpc: async () => ({ data: null, error: { message: "boom" } }),
      from: () => ({
        select: () => ({
          eq: () => ({
            single: async () => ({ data: { id: 7, config: {}, updated_at: 1 }, error: null }),
          }),
        }),
      }),
    };
    await expect(recordWaRequest({ supabase: boom, groupId: 7, kind: "pin" })).resolves.toBe(false);
    const { sb, state } = casFakeSupabase({});
    await expect(recordWaRequest({ supabase: sb, groupId: null, kind: "pin" })).resolves.toBe(false);
    await expect(recordWaRequest({ supabase: sb, groupId: 7 })).resolves.toBe(false);
    expect(state.config.waRequests).toBeUndefined();
  });
});

describe("גל 4 (ב) — שליחות מתקפלות למד באותה כתיבה של recordWaSend", () => {
  it("byKind.send זהה ל־waQuota.requests; בלי quotaChat — אין ספירה", async () => {
    const { sb, state } = casFakeSupabase({ botOn: true });
    await recordWaSend({ supabase: sb, groupId: 7, ok: true, where: "whatsapp/reply", quotaChat: "group" });
    await recordWaSend({ supabase: sb, groupId: 7, ok: false, error: new Error("boom"), where: "whatsapp/reply", quotaChat: "group" });
    expect(state.config.waQuota.requests).toBe(2);
    expect(state.config.waRequests.byKind.send).toBe(2);
    expect(state.config.waRequests.total).toBe(2);

    const plain = casFakeSupabase({ botOn: true });
    await recordWaSend({ supabase: plain.sb, groupId: 7, ok: true, where: "whatsapp/reply" });
    expect(plain.state.config.waRequests).toBeUndefined();
  });
});

/* ---------- נוכחות: הארנס כמו whapiWave3PresenceThrottle ---------- */
function makeSharedRow() {
  return { id: 7, config: {}, version: 0 };
}
function makePresenceFakeSupabase(shared, { failCas = false } = {}) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: { id: shared.id, config: shared.config, updated_at: `v${shared.version}` },
            error: null,
          }),
        }),
      }),
    }),
    rpc: async (_fn, args) => {
      if (failCas) return { data: null, error: { message: "cas boom" } };
      if (args.p_expected_updated_at != null && args.p_expected_updated_at !== `v${shared.version}`) {
        return { data: null, error: null };
      }
      if (args.p_patch?.config) shared.config = args.p_patch.config;
      shared.version += 1;
      return { data: `v${shared.version}`, error: null };
    },
  };
}

describe("גל 4 (ג) — נוכחות נספרת על תביעת ה־CAS", () => {
  let nowMs;
  let putCount;

  beforeEach(() => {
    nowMs = NOV_2026;
    putCount = 0;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        if (String(url).includes("/presences/me")) putCount += 1;
        return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
      })
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function freshSendModule() {
    vi.resetModules();
    return import("../lib/wa/send.js");
  }

  it("תביעה מוצלחת = PUT אחד = presence +1; מופע שני בתוך החלון — בלי PUT ובלי ספירה נוספת", async () => {
    const shared = makeSharedRow();
    const sb = makePresenceFakeSupabase(shared);

    const A = await freshSendModule();
    const r1 = await A.setPresenceOffline("tok", { presenceCtx: { supabase: sb, groupId: 7 } });
    expect(r1.ok).toBe(true);
    expect(putCount).toBe(1);
    expect(shared.config.waRequests.byKind.presence).toBe(1);
    expect(shared.config.waRequests.total).toBe(1);

    const B = await freshSendModule();
    const r2 = await B.setPresenceOffline("tok", { presenceCtx: { supabase: sb, groupId: 7 } });
    expect(r2).toEqual({ skipped: "throttled-db" });
    expect(putCount).toBe(1);
    expect(shared.config.waRequests.byKind.presence).toBe(1);

    /* אחרי החלון — PUT שני וספירה שנייה */
    nowMs += 10 * 60 * 1000 + 1000;
    const r3 = await B.setPresenceOffline("tok", { presenceCtx: { supabase: sb, groupId: 7 } });
    expect(r3.ok).toBe(true);
    expect(putCount).toBe(2);
    expect(shared.config.waRequests.byKind.presence).toBe(2);
  });

  it("fail-open: כשל CAS → ה־PUT יוצא, לא נספר (מתועד), ואין חריגה", async () => {
    const shared = makeSharedRow();
    const sb = makePresenceFakeSupabase(shared, { failCas: true });
    const A = await freshSendModule();
    const r = await A.setPresenceOffline("tok", { presenceCtx: { supabase: sb, groupId: 7 } });
    expect(r.ok).toBe(true);
    expect(putCount).toBe(1);
    expect(shared.config.waRequests).toBeUndefined();
  });
});

describe("גל 4 (ד) — פינים נספרים דרך meterCtx", () => {
  let fetchMock;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("pin מוצלח = pin +1; החלפת פין = unpin+pin = +2 נוספים", async () => {
    const { sb, state } = casFakeSupabase({});
    fetchMock.mockResolvedValue({ ok: true, text: async () => "" });
    const meterCtx = { supabase: sb, groupId: 7 };

    const out1 = await ensurePin("night", "msg-1", { iso: "2026-11-08" }, {
      token: "tok", pins: {}, meterCtx,
    });
    expect(out1.ok).toBe(true);
    expect(state.config.waRequests.byKind.pin).toBe(1);

    const out2 = await ensurePin("night", "msg-2", { iso: "2026-11-08" }, {
      token: "tok", pins: { night: { messageId: "msg-1", iso: "2026-11-08" } }, meterCtx,
    });
    expect(out2.ok).toBe(true);
    expect(state.config.waRequests.byKind.pin).toBe(3);
    expect(state.config.waRequests.total).toBe(3);
  });

  it("מעקב B15: כתיבת מד איטית לא מעכבת את קריאת ה־pin, והספירה נוחתת עד החזרה", async () => {
    const { sb, state } = casFakeSupabase({});
    /* שער על כתיבת ה־CAS של המד: ה־rpc לא חוזר עד שמשחררים אותו */
    let releaseMeter;
    const meterGate = new Promise((res) => { releaseMeter = res; });
    const origRpc = sb.rpc;
    sb.rpc = async (...args) => {
      await meterGate;
      return origRpc(...args);
    };
    fetchMock.mockResolvedValue({ ok: true, text: async () => "" });

    const pending = ensurePin("night", "msg-1", { iso: "2026-11-08" }, {
      token: "tok", pins: {}, meterCtx: { supabase: sb, groupId: 7 },
    });
    /* נותנים ללולאת האירועים סיבוב: על הקוד הסדרתי הישן קריאת ה־pin
       הייתה יוצאת רק אחרי שחרור השער; עכשיו היא יוצאת מיד, במקביל למד */
    await new Promise((res) => setTimeout(res, 10));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain("/messages/msg-1/pin");

    releaseMeter();
    const out = await pending;
    expect(out.ok).toBe(true);
    /* סמנטיקת המדידה לא השתנתה: הספירה נחתה עד ש־ensurePin חזר */
    expect(state.config.waRequests.byKind.pin).toBe(1);
    expect(state.config.waRequests.total).toBe(1);
  });

  it("בלי meterCtx — אין ספירה וההתנהגות זהה; כשל מד לא משנה את תוצאת הנעיצה", async () => {
    fetchMock.mockResolvedValue({ ok: true, text: async () => "" });
    const plain = await ensurePin("night", "msg-1", {}, { token: "tok", pins: {} });
    expect(plain.ok).toBe(true);

    const boomMeter = {
      rpc: async () => ({ data: null, error: { message: "boom" } }),
      from: () => ({
        select: () => ({
          eq: () => ({
            single: async () => ({ data: { id: 7, config: {}, updated_at: 1 }, error: null }),
          }),
        }),
      }),
    };
    const out = await ensurePin("night", "msg-9", {}, {
      token: "tok", pins: {}, meterCtx: { supabase: boomMeter, groupId: 7 },
    });
    expect(out.ok).toBe(true);
    expect(out.pins.night.messageId).toBe("msg-9");
  });
});

/* ---------- /api/health ---------- */
describe("גל 4 (ה) — /api/health: מטמון Whapi + מד", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetHealthWhapiCacheForTests();
    h.version = 0;
    h.failCas = false;
    h.whapiCalls = { health: 0, settings: 0 };
    h.row = {
      id: 7,
      slug: "g1",
      config: { botOn: false },
      data: { sessions: [] },
      live: { players: [] },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        const u = String(url);
        if (u.endsWith("/health")) {
          h.whapiCalls.health += 1;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              status: { text: "CONNECTED" },
              user: { id: "972500000000", pushname: "בוט" },
              channel_id: "ch1",
              uptime: 42,
            }),
          };
        }
        if (u.endsWith("/settings")) {
          h.whapiCalls.settings += 1;
          return {
            ok: true,
            status: 200,
            json: async () => ({ offline_mode: true, webhooks: [] }),
          };
        }
        throw new Error(`unexpected fetch ${u}`);
      })
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const req = (qs) => ({ url: `https://x/api/health?${qs}`, headers: { get: () => null } });

  it("שתי פגיעות בתוך ה־TTL: סבב Whapi אחד; חלקי המסד טריים בפגיעה השנייה; ה־health נספר פעם אחת", async () => {
    const r1 = await healthGET(req("secret=adm"));
    expect(r1.status).toBe(200);
    expect(r1.body.whapiCache).toMatchObject({ cached: false, ttlMs: 5 * 60 * 1000 });
    expect(r1.body.whapi.status).toBe("CONNECTED");
    expect(r1.body.group.botOn).toBe(false);
    /* תצוגת המד בפגיעה הראשונה נקראה לפני כתיבת הספירה — עדיין 0 */
    expect(r1.body.group.waRequests.byKind.health).toBe(0);
    expect(h.whapiCalls).toEqual({ health: 1, settings: 1 });
    /* הספירה נחתה על השורה: 2 קריאות */
    expect(h.row.config.waRequests.byKind.health).toBe(2);
    expect(h.row.config.waRequests.total).toBe(2);

    h.row.config = { ...h.row.config, botOn: true };
    const r2 = await healthGET(req("secret=adm"));
    expect(r2.body.whapiCache.cached).toBe(true);
    expect(r2.body.whapiCache.cachedAt).toBe(r1.body.whapiCache.cachedAt);
    expect(h.whapiCalls).toEqual({ health: 1, settings: 1 });
    /* חלקי המסד טריים גם בפגיעת מטמון */
    expect(r2.body.group.botOn).toBe(true);
    expect(r2.body.group.waRequests.byKind.health).toBe(2);
    /* פגיעת מטמון לא סופרת שוב */
    expect(h.row.config.waRequests.total).toBe(2);
  });

  it("?live=1 עוקף את המטמון, יורה סבב טרי וסופר אותו", async () => {
    await healthGET(req("secret=adm"));
    const r = await healthGET(req("secret=adm&live=1"));
    expect(r.body.whapiCache.cached).toBe(false);
    expect(h.whapiCalls).toEqual({ health: 2, settings: 2 });
    expect(h.row.config.waRequests.byKind.health).toBe(4);
    expect(h.row.config.waRequests.total).toBe(4);
  });

  it("אחרי פקיעת ה־TTL — סבב טרי", async () => {
    const realNow = Date.now();
    let fakeNow = realNow;
    vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
    await healthGET(req("secret=adm"));
    fakeNow = realNow + 5 * 60 * 1000 + 1000;
    const r = await healthGET(req("secret=adm"));
    expect(r.body.whapiCache.cached).toBe(false);
    expect(h.whapiCalls).toEqual({ health: 2, settings: 2 });
  });

  it("מעקב B15: תוצאת שגיאה נשמרת רק ל־TTL הקצר (30 שניות), לא ל־5 דקות", async () => {
    /* סבב Whapi מחזיר שגיאה: /health עונה 401 */
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        const u = String(url);
        if (u.endsWith("/health")) {
          h.whapiCalls.health += 1;
          return { ok: false, status: 401, json: async () => ({}) };
        }
        if (u.endsWith("/settings")) {
          h.whapiCalls.settings += 1;
          return { ok: true, status: 200, json: async () => ({ offline_mode: false, webhooks: [] }) };
        }
        throw new Error(`unexpected fetch ${u}`);
      })
    );
    const realNow = Date.now();
    let fakeNow = realNow;
    vi.spyOn(Date, "now").mockImplementation(() => fakeNow);

    const r1 = await healthGET(req("secret=adm"));
    expect(r1.body.whapi.ok).toBe(false);
    expect(r1.body.whapiCache).toMatchObject({ cached: false, ttlMs: 30 * 1000 });
    expect(h.whapiCalls).toEqual({ health: 1, settings: 1 });

    /* בתוך ה־TTL הקצר — עדיין מטמון, בלי סבב חדש */
    fakeNow = realNow + 10 * 1000;
    const r2 = await healthGET(req("secret=adm"));
    expect(r2.body.whapiCache).toMatchObject({ cached: true, ttlMs: 30 * 1000 });
    expect(h.whapiCalls).toEqual({ health: 1, settings: 1 });

    /* אחרי 30 שניות (הרבה לפני 5 דקות) — סבב טרי, לא נדבק לשגיאה הישנה */
    fakeNow = realNow + 30 * 1000 + 1000;
    const r3 = await healthGET(req("secret=adm"));
    expect(r3.body.whapiCache.cached).toBe(false);
    expect(h.whapiCalls).toEqual({ health: 2, settings: 2 });
  });

  it("אבטחה ללא שינוי: סוד שגוי → 403 ואפס קריאות Whapi", async () => {
    const r = await healthGET(req("secret=wrong"));
    expect(r.status).toBe(403);
    expect(r.body.error).toBe("forbidden");
    expect(h.whapiCalls).toEqual({ health: 0, settings: 0 });
  });
});
