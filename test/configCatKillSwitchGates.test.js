/* ============================================================================
   גל A5 — שערי מתג־הכיבוי: אותם שערי botOn בדיוק, שכבה אחת נוספת.
   כשהדגל דלוק (h.killed) — שקט מוחלט בכל שער: webhook הוואטסאפ (כולל
   איפוס נוכחות ושליטת־בוט), wa-reminders (לפני הכלב), תזכורות התשלום
   והכרזת settlement-closed. כשהדגל כבוי — כל נתיב מתנהג בדיוק כמו היום.
   lib/featureFlags ממוקה כאן (היחידה שלו נבדקת בקובץ הייעודי); שאר
   הארנס בדפוסי הבדיקות הקיימות של שערי botOn.
   ============================================================================ */
import { describe, it, expect, vi, beforeEach } from "vitest";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "pub-key";
process.env.WHAPI_TOKEN = "tok";
process.env.WHAPI_GROUP_ID = "grp@g.us";

const h = vi.hoisted(() => ({
  killed: false,
  row: null,
  updates: [],
  sendToGroup: vi.fn(async () => ({ ok: true })),
  setPresenceOffline: vi.fn(async () => ({})),
  maybeRemindPending: vi.fn(() => null),
  maybeRemindBitIdle: vi.fn(() => null),
  watchdog: vi.fn(async () => ({ action: null })),
  getUser: vi.fn(async () => ({ data: { user: { id: "owner-1" } }, error: null })),
  msgText: "מה קורה",
  cmds: [],
}));

vi.mock("@/lib/featureFlags", () => ({
  WHATSAPP_BOT_KILL_SWITCH_FLAG: "whatsapp-bot-kill-switch",
  isWhatsAppBotKilled: vi.fn(async () => h.killed),
  effectiveBotOn: (config, kill) => Boolean(config?.botOn) && !kill,
  isBotEffectivelyOn: vi.fn(async (config) => Boolean(config?.botOn) && !h.killed),
}));

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body, init) => ({ body, status: init?.status || 200 }),
  },
}));

vi.mock("@/lib/supabaseAdmin", () => ({
  getAdminSupabase: () => ({
    rpc: async (_fn, args) => {
      h.updates.push(args.p_patch);
      return { data: "2026-10-24T20:00:01.000Z", error: null };
    },
    from(table) {
      if (table === "diag_events") {
        return { insert: async () => ({ error: null }) };
      }
      const chain = {
        select: () => chain,
        eq: () => chain,
        single: async () => ({ data: h.row, error: null }),
        maybeSingle: async () => ({ data: h.row, error: null }),
        update: (payload) => {
          h.updates.push(payload);
          return { eq: async () => ({ error: null }) };
        },
      };
      return chain;
    },
  }),
  pingViewers: vi.fn(async () => {}),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { getUser: h.getUser } }),
}));

vi.mock("@/lib/push", () => ({ notifyGameStart: vi.fn(async () => {}) }));
vi.mock("@/lib/monitor", () => ({ reportError: vi.fn(async () => {}) }));
vi.mock("@/lib/cronAuth", () => ({
  authorizedCron: (req) => req.headers.get("x-test-auth") === "1",
}));
vi.mock("@/lib/env", () => ({
  envValue: (name) =>
    ({
      WHATSAPP_WEBHOOK_SECRET: "s3",
      WHAPI_TOKEN: "tok",
      WHAPI_GROUP_ID: "grp@g.us",
      WHATSAPP_OWNER: "972500000000",
      KUPA_GROUP_SLUG: "g1",
      WA_REMINDERS_TOKEN: "remind-tok",
    })[name] || "",
  hasEnv: () => true,
  serverSiteUrl: () => "https://x",
}));
vi.mock("@/lib/whatsapp", () => ({
  parseCommands: () => h.cmds,
  applyCommands: () => ({ live: h.row?.live, reply: null, ownerDm: null }),
  extractMessage: () => ({ text: h.msgText, chatId: "grp@g.us", id: "m1" }),
  isAllowed: () => true,
  sendToGroup: h.sendToGroup,
  sendImageToGroup: vi.fn(async () => ({ ok: true })),
  listGroups: vi.fn(async () => ({ groups: [] })),
  BOT_MARK: "🤖",
  setPresenceOffline: h.setPresenceOffline,
  maybeRemindPending: h.maybeRemindPending,
  maybeRemindBitIdle: h.maybeRemindBitIdle,
}));
vi.mock("@/lib/wa/healthServer", () => ({
  trackWaSend: async (_ctx, fn) => fn(),
  recordWaSend: vi.fn(async () => {}),
  recordGateSwallow: vi.fn(async () => {}),
}));
vi.mock("@/lib/wa/watchdog", () => ({ runWatchdog: h.watchdog }));
vi.mock("@/lib/waPins", () => ({
  isNightShareText: () => false,
  nightIsoFromText: () => null,
  jerusalemIso: () => "2026-10-24",
  pinAfterSend: vi.fn(async () => ({})),
  normalizePins: (p) => p || {},
}));

const { POST: whatsappPOST } = await import("../app/api/whatsapp/route.js");
const { GET: waRemindersGET } = await import("../app/api/wa-reminders/route.js");
const { POST: settlementClosedPOST } = await import("../app/api/settlement-closed/route.js");
const { runPaymentReminders } = await import("../lib/runPaymentReminders.js");
const { paymentPlan } = await import("../lib/paymentTracking.js");

function closedNight() {
  const s = {
    id: "night-1",
    iso: "2026-10-30",
    d: 30,
    mo: 10,
    y: 2026,
    cps: 2,
    endedAt: Date.parse("2026-10-30T20:00:00.000Z"),
    entries: [
      { name: "קובי סעדה", amount: -100 },
      { name: "אופיר סנה", amount: 100 },
    ],
  };
  const plan = paymentPlan(s);
  s.payments = { plan: plan.fingerprint, paid: plan.transfers.map(() => true) };
  return s;
}

function waReq() {
  return { url: "https://x/api/whatsapp?secret=s3", json: async () => ({}) };
}

function cronReq() {
  const headers = {
    get: (k) => {
      if (k === "x-test-auth") return "1";
      if (k === "authorization") return null;
      return null;
    },
  };
  return { url: "https://x/api/wa-reminders", headers };
}

function settlementReq() {
  return new Request("https://x/api/settlement-closed", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer user-token" },
    body: JSON.stringify({ slug: "g1", sessionId: "night-1" }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.killed = false;
  h.updates = [];
  h.cmds = [];
  h.msgText = "מה קורה";
  h.sendToGroup.mockImplementation(async () => ({ ok: true }));
  h.setPresenceOffline.mockImplementation(async () => ({}));
  h.maybeRemindPending.mockReturnValue(null);
  h.maybeRemindBitIdle.mockReturnValue(null);
  h.watchdog.mockImplementation(async () => ({ action: null }));
  h.getUser.mockImplementation(async () => ({ data: { user: { id: "owner-1" } }, error: null }));
  h.row = {
    id: 7,
    slug: "g1",
    live: { players: [{ name: "אבי" }], applied: {} },
    config: { botOn: true },
    data: { sessions: [closedNight()] },
  };
});

describe("webhook וואטסאפ — מתג־הכיבוי מעל botOn", () => {
  it("דגל דלוק + botOn דולק: שקט מוחלט — בלי נוכחות, בלי תשובה, בלי כתיבה", async () => {
    h.killed = true;
    const res = await whatsappPOST(waReq());
    expect(res.body).toMatchObject({ ok: true, skipped: "bot off" });
    expect(h.setPresenceOffline).not.toHaveBeenCalled();
    expect(h.sendToGroup).not.toHaveBeenCalled();
  });

  it("דגל דלוק: גם «בוט כבה» לא מקבל תשובה ולא כותב config (כמו botOn כבוי)", async () => {
    h.killed = true;
    h.msgText = "בוט כבה";
    const res = await whatsappPOST(waReq());
    expect(res.body).toMatchObject({ ok: true, skipped: "bot off" });
    expect(h.sendToGroup).not.toHaveBeenCalled();
    expect(h.updates.find((u) => u.config && "botOn" in u.config && !u.config.botHealth)).toBeUndefined();
  });

  it("דגל כבוי: «בוט כבה» עובד בדיוק כמו היום (תשובה + כתיבת botOn=false)", async () => {
    h.msgText = "בוט כבה";
    const res = await whatsappPOST(waReq());
    expect(res.body).toMatchObject({ ok: true, botControl: "off" });
    expect(h.sendToGroup).toHaveBeenCalledWith(expect.stringContaining("הבוט כבוי"), expect.anything());
  });

  it("דגל כבוי: הודעה רגילה עוברת את השער הראשי כמו היום (not a command)", async () => {
    const res = await whatsappPOST(waReq());
    expect(res.body).toMatchObject({ ok: true, skipped: "not a command" });
    expect(h.setPresenceOffline).toHaveBeenCalled();
  });
});

describe("wa-reminders — מתג־הכיבוי מעל botOn", () => {
  it("דגל דלוק: skipped bot off — הכלב לא רץ, אין בדיקת תזכורת, אין שליחה", async () => {
    h.killed = true;
    const res = await waRemindersGET(cronReq());
    expect(res.body).toMatchObject({ ok: true, skipped: "bot off" });
    expect(h.watchdog).not.toHaveBeenCalled();
    expect(h.maybeRemindPending).not.toHaveBeenCalled();
    expect(h.sendToGroup).not.toHaveBeenCalled();
  });

  it("דגל כבוי: הנתיב רץ כמו היום (כלב רץ, אין תזכורת בשלה)", async () => {
    const res = await waRemindersGET(cronReq());
    expect(res.body).toMatchObject({ ok: true, reminded: null });
    expect(h.watchdog).toHaveBeenCalled();
  });
});

describe("runPaymentReminders — מתג־הכיבוי מעל botOn", () => {
  it("דגל דלוק: skipped bot off, בלי שליחה", async () => {
    h.killed = true;
    const out = await runPaymentReminders({ force: true });
    expect(out).toMatchObject({ ok: true, skipped: "bot off", results: [] });
    expect(h.sendToGroup).not.toHaveBeenCalled();
  });

  it("דגל כבוי: עובר את השער כמו היום (אין ערב בשל → due ריק)", async () => {
    h.row = { ...h.row, data: { sessions: [] } };
    const out = await runPaymentReminders({ force: true });
    expect(out.ok).toBe(true);
    expect(out.skipped).toBeUndefined();
  });
});

describe("settlement-closed — מתג־הכיבוי מעל botOn", () => {
  it("דגל דלוק: skipped bot off גם כשכולם סגרו — בלי שליחה ובלי חותמת", async () => {
    h.killed = true;
    const res = await settlementClosedPOST(settlementReq());
    expect(res.body).toMatchObject({ ok: true, skipped: "bot off" });
    expect(h.sendToGroup).not.toHaveBeenCalled();
  });

  it("דגל כבוי: ההכרזה נשלחת בדיוק כמו היום", async () => {
    const res = await settlementClosedPOST(settlementReq());
    expect(res.body).toMatchObject({ ok: true, sent: true });
    expect(h.sendToGroup).toHaveBeenCalledTimes(1);
  });
});
