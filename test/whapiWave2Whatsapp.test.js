/* ============================================================================
   גל Whapi 2 — webhook הוואטסאפ:
   - D5, שקט מוחלט: בוט כבוי + פקודת שליטה («בוט הדלק» / «בוט» / «בוט כבה»)
     = בלי תשובה, בלי כתיבת config, בלי פעולה. ההדלקה רק מהאפליקציה.
   - בוט דולק: שליטת־בוט עובדת בדיוק כמו היום («בוט כבה» מכבה עם תשובה).
   - מעקב גל 1 #6: בדיקת נתיב ישירה ל־remindIfDue — תזכורת בשלה דרך
     הודעה שאינה פקודה נשלחת; מפסק פתוח מדלג עליה בשקט.
   הארנס כמו whatsappRouteHealth.
   ============================================================================ */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  sendToGroup: vi.fn(async () => ({ ok: true })),
  row: null,
  updates: [],
  diag: [],
  msgText: "בוט הדלק",
  cmds: [],
  reminded: null,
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
        return {
          insert: async (row) => {
            h.diag.push(row);
            return { error: null };
          },
        };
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
vi.mock("@/lib/push", () => ({ notifyGameStart: vi.fn(async () => {}) }));
vi.mock("@/lib/monitor", () => ({ reportError: vi.fn(async () => {}) }));
vi.mock("@/lib/env", () => ({
  envValue: (name) =>
    ({
      WHATSAPP_WEBHOOK_SECRET: "whsec",
      WHAPI_TOKEN: "tok",
      WHAPI_GROUP_ID: "grp@g.us",
      WHATSAPP_OWNER: "972500000000",
      KUPA_GROUP_SLUG: "g1",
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
  listGroups: vi.fn(async () => ({ groups: [] })),
  BOT_MARK: "🤖",
  setPresenceOffline: vi.fn(async () => ({})),
  maybeRemindPending: () => h.reminded,
  maybeRemindBitIdle: () => null,
}));
vi.mock("@/lib/poker/personalHighlights", () => ({ knownPlayerNames: () => [] }));
vi.mock("@/lib/poker/helpers", () => ({ AL: () => ({}), canon: (n) => n }));
vi.mock("@/lib/poker/db", () => ({ normalize: (d) => ({ sessions: [], ...(d || {}) }) }));
vi.mock("@/lib/lastSession", () => ({ latestSession: () => null }));
vi.mock("@/lib/waPins", () => ({
  isNightShareText: () => false,
  nightIsoFromText: () => null,
  jerusalemIso: () => "2026-10-24",
  pinAfterSend: vi.fn(async () => ({})),
  normalizePins: (p) => p || {},
}));

import { POST } from "../app/api/whatsapp/route.js";

function makeReq() {
  return {
    url: "https://x/api/whatsapp?secret=whsec",
    json: async () => ({}),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.updates = [];
  h.diag = [];
  h.cmds = [];
  h.reminded = null;
  h.msgText = "בוט הדלק";
  h.sendToGroup.mockImplementation(async () => ({ ok: true }));
  h.row = {
    id: 7,
    slug: "g1",
    live: { players: [{ name: "אבי" }], applied: {} },
    config: { botOn: false },
    data: { sessions: [] },
  };
});

describe("D5 — שקט מוחלט כשהבוט כבוי", () => {
  it.each(["בוט הדלק", "בוט כבה", "בוט"])(
    "«%s» כשהבוט כבוי: בלי תשובה, בלי כתיבה, בלי פעולה",
    async (text) => {
      h.msgText = text;
      const res = await POST(makeReq());
      expect(res.body).toMatchObject({ ok: true, skipped: "bot off" });
      expect(h.sendToGroup).not.toHaveBeenCalled();
      expect(h.updates.find((u) => u.config && "botOn" in u.config)).toBeUndefined();
    }
  );

  it("כשהבוט דולק — «בוט כבה» מכבה עם תשובה, כמו היום", async () => {
    h.row = { ...h.row, config: { botOn: true } };
    h.msgText = "בוט כבה";
    const res = await POST(makeReq());
    expect(res.body).toMatchObject({ ok: true, botControl: "off" });
    const cfgWrite = h.updates.find((u) => u.config && "botOn" in u.config && !u.config.botHealth);
    expect(cfgWrite?.config?.botOn).toBe(false);
    expect(h.sendToGroup).toHaveBeenCalledWith(
      expect.stringContaining("הבוט כבוי"),
      expect.anything()
    );
  });

  it("כשהבוט דולק — «בוט» מדווח מצב עם תשובה", async () => {
    h.row = { ...h.row, config: { botOn: true } };
    h.msgText = "בוט";
    const res = await POST(makeReq());
    expect(res.body).toMatchObject({ ok: true, botControl: "state" });
    expect(h.sendToGroup).toHaveBeenCalledWith(expect.stringContaining("פעיל"), expect.anything());
  });
});

describe("remindIfDue — בדיקת נתיב ישירה (מעקב גל 1 #6)", () => {
  it("הודעה שאינה פקודה + תזכורת בשלה → התזכורת נשלחת", async () => {
    h.row = { ...h.row, config: { botOn: true } };
    h.msgText = "מה קורה";
    const now = Date.now();
    h.reminded = {
      live: { players: [{ name: "אבי" }], pendingRemindedAt: now, pendingDmRemindedAt: now },
      attemptLive: { players: [{ name: "אבי" }], pendingRemindAttemptAt: now },
      ownerDm: "יש ממתינים לאישור",
      reply: null,
      legs: { dm: true, group: false },
      episode: { key: "דן|100|1", count: 1 },
    };
    const res = await POST(makeReq());
    expect(res.body).toMatchObject({ ok: true, reminded: true });
    /* גל Whapi 3: אפשרויות השליחה נושאות גם presenceCtx (תפר ה־throttle
       המתמיד) — הטענה על הטקסט והיעד כמו קודם. */
    expect(h.sendToGroup).toHaveBeenCalledWith(
      "יש ממתינים לאישור",
      expect.objectContaining({ token: "tok", groupId: "972500000000" })
    );
    /* חותמת האפיזודה נחתה על הלייב */
    const stamp = h.updates.find((u) => u.live?.pendingRemindCount === 1);
    expect(stamp).toBeTruthy();
  });

  it("מפסק מכסה פתוח → הנדנוד מדלג בשקט, שום שליחה", async () => {
    h.row = { ...h.row, config: { botOn: true, waQuotaDeadAt: Date.now() } };
    h.msgText = "מה קורה";
    h.reminded = {
      live: { players: [{ name: "אבי" }] },
      attemptLive: { players: [{ name: "אבי" }] },
      ownerDm: "יש ממתינים לאישור",
      reply: null,
      legs: { dm: true, group: false },
    };
    const res = await POST(makeReq());
    expect(res.body).toMatchObject({ ok: true, skipped: "not a command" });
    expect(h.sendToGroup).not.toHaveBeenCalled();
  });
});
