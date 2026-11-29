/* ============================================================================
   גל Whapi 3 — שער botOn לאיפוס הנוכחות ב־webhook:
   - בוט כבוי + הודעת בעלים (קבוצה או DM, פקודת שליטה או שיחה רגילה):
     אין קריאת נוכחות ואין תשובה — הרחבת השקט המוחלט של גל 2 (D5) גם
     לאיפוס, שהיה רץ עד הגל לפני טעינת השורה ולפני כל שער.
   - בוט דלוק: האיפוס נורה (עם הקשר ה־throttle המתמיד), ושליטת־הבוט
     והתנהגות הפקודות ללא שינוי.
   הארנס כמו whapiWave2Whatsapp, עם setPresenceOffline חשוף לבדיקה.
   ============================================================================ */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  sendToGroup: vi.fn(async () => ({ ok: true })),
  setPresenceOffline: vi.fn(async () => ({ ok: true })),
  row: null,
  updates: [],
  diag: [],
  msgText: "מה קורה",
  chatId: "grp@g.us",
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
  extractMessage: () => ({ text: h.msgText, chatId: h.chatId, id: "m1" }),
  isAllowed: () => true,
  sendToGroup: h.sendToGroup,
  listGroups: vi.fn(async () => ({ groups: [] })),
  BOT_MARK: "🤖",
  setPresenceOffline: h.setPresenceOffline,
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
  h.msgText = "מה קורה";
  h.chatId = "grp@g.us";
  h.sendToGroup.mockImplementation(async () => ({ ok: true }));
  h.setPresenceOffline.mockImplementation(async () => ({ ok: true }));
  h.row = {
    id: 7,
    slug: "g1",
    live: { players: [{ name: "אבי" }], applied: {} },
    config: { botOn: false },
    data: { sessions: [] },
  };
});

describe("גל 3 — שער נוכחות: בוט כבוי = אפס קריאות נוכחות", () => {
  it("הודעת שיחה רגילה של הבעלים בקבוצה, בוט כבוי: בלי נוכחות, בלי תשובה", async () => {
    const res = await POST(makeReq());
    expect(res.body).toMatchObject({ ok: true, skipped: "bot off" });
    expect(h.setPresenceOffline).not.toHaveBeenCalled();
    expect(h.sendToGroup).not.toHaveBeenCalled();
  });

  it.each(["בוט הדלק", "בוט כבה", "בוט"])(
    "פקודת שליטה «%s», בוט כבוי: בלי נוכחות, בלי תשובה, בלי פעולה (הארכת D5)",
    async (text) => {
      h.msgText = text;
      const res = await POST(makeReq());
      expect(res.body).toMatchObject({ ok: true, skipped: "bot off" });
      expect(h.setPresenceOffline).not.toHaveBeenCalled();
      expect(h.sendToGroup).not.toHaveBeenCalled();
    }
  );

  it("הודעת בעלים ב־DM פרטי, בוט כבוי: בלי נוכחות", async () => {
    h.chatId = "972500000000@s.whatsapp.net";
    const res = await POST(makeReq());
    expect(res.body).toMatchObject({ ok: true, skipped: "bot off" });
    expect(h.setPresenceOffline).not.toHaveBeenCalled();
    expect(h.sendToGroup).not.toHaveBeenCalled();
  });
});

describe("גל 3 — שער נוכחות: בוט דלוק = התנהגות של היום + הקשר מתמיד", () => {
  beforeEach(() => {
    h.row = { ...h.row, config: { botOn: true } };
  });

  it("הודעת בעלים, בוט דלוק: האיפוס נורה עם presenceCtx של שורת הקבוצה", async () => {
    const res = await POST(makeReq());
    expect(res.body).toMatchObject({ ok: true, skipped: "not a command" });
    expect(h.setPresenceOffline).toHaveBeenCalledTimes(1);
    expect(h.setPresenceOffline).toHaveBeenCalledWith(
      "tok",
      expect.objectContaining({
        presenceCtx: expect.objectContaining({ groupId: 7 }),
      })
    );
  });

  it("«בוט» (מצב), בוט דלוק: נוכחות נורתה ושליטת־הבוט עונה כמו היום", async () => {
    h.msgText = "בוט";
    const res = await POST(makeReq());
    expect(res.body).toMatchObject({ ok: true, botControl: "state" });
    expect(h.setPresenceOffline).toHaveBeenCalledTimes(1);
    expect(h.sendToGroup).toHaveBeenCalledWith(expect.stringContaining("פעיל"), expect.anything());
  });

  it("«בוט כבה», בוט דלוק: נוכחות נורתה (הבוט היה דלוק כשההודעה הגיעה) והכיבוי עם תשובה", async () => {
    h.msgText = "בוט כבה";
    const res = await POST(makeReq());
    expect(res.body).toMatchObject({ ok: true, botControl: "off" });
    expect(h.setPresenceOffline).toHaveBeenCalledTimes(1);
    expect(h.sendToGroup).toHaveBeenCalledWith(
      expect.stringContaining("הבוט כבוי"),
      expect.anything()
    );
  });
});
