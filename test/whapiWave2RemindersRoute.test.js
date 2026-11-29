/* ============================================================================
   גל Whapi 2 — נתיב wa-reminders האמיתי עם כלב־השמירה האמיתי:
   - משחק בן 6 שעות → התראת קבוצה אחת + מצב כלב נשמר ב־config.
   - חסד שתם בלי פעילות → השעיה באותה ריצה, והתזכורות לא רצות כלל.
   - writeReminderStamp חותם את מונה האפיזודה על הלייב הטרי.
   הארנס כמו waRemindersRoute: supabase מזויף שמכבד write_group_cas.
   ============================================================================ */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  sendToGroup: vi.fn(async () => ({ ok: true })),
  maybeRemindPending: vi.fn(() => null),
  maybeRemindBitIdle: vi.fn(() => null),
  row: null,
  writes: [],
  rpcCalls: [],
}));

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body, init) => ({ body, status: init?.status || 200 }),
  },
}));
vi.mock("@/lib/cronAuth", () => ({ authorizedCron: (req) => req.headers.get("x-test-auth") === "1" }));
vi.mock("@/lib/monitor", () => ({ reportError: vi.fn(async () => {}) }));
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
    rpc: async (fn, args) => {
      h.rpcCalls.push({ fn, args });
      if (fn === "write_group_cas") h.writes.push(args.p_patch);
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
import { liveActivityFingerprint } from "../lib/wa/watchdog.js";
import { maybeRemindPending as realMaybeRemindPending, PENDING_REMIND_MS } from "../lib/wa/reminders.js";
import { writeReminderStamp } from "../lib/wa/reminderWrite.js";
import { getAdminSupabase } from "@/lib/supabaseAdmin";

const H = 60 * 60 * 1000;
const M = 60 * 1000;

function makeReq() {
  const headers = { get: (k) => (k === "x-test-auth" ? "1" : null) };
  return { url: "https://x/api/wa-reminders", headers };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.writes = [];
  h.rpcCalls = [];
  h.maybeRemindPending.mockReturnValue(null);
  h.maybeRemindBitIdle.mockReturnValue(null);
  h.sendToGroup.mockImplementation(async () => ({ ok: true }));
});

describe("wa-reminders + watchdog", () => {
  it("משחק בן 6 שעות: התראה אחת לקבוצה ומצב הכלב נשמר", async () => {
    const startedAt = Date.now() - 6 * H - M;
    h.row = {
      id: 7,
      slug: "g1",
      live: { players: [{ name: "אבי", buyin: 100, cashout: "" }], startedAt, pendingApprovals: [] },
      config: { botOn: true },
    };
    const res = await GET(makeReq());
    expect(res.body).toMatchObject({ ok: true, watchdog: "alerted", reminded: null });
    const alertSend = h.sendToGroup.mock.calls.find(([text]) => String(text).includes("6 שעות"));
    expect(alertSend).toBeTruthy();
    expect(alertSend[1]).toMatchObject({ groupId: "grp@g.us" });
    const wdWrite = h.writes.find((w) => w.config?.watchdog?.alertAt);
    expect(wdWrite.config.watchdog.alertAt).toEqual(expect.any(Number));
    expect(wdWrite.config.watchdog.alertCount).toBe(1);
  });

  it("חסד שתם: השעיה באותה ריצה — התזכורות לא רצות, הלייב עובר לשמור", async () => {
    const startedAt = Date.now() - 7 * H;
    const live = {
      players: [{ name: "אבי", buyin: 100, cashout: "" }],
      startedAt,
      pendingApprovals: [{ name: "דן", amount: 100, at: startedAt + H }],
    };
    h.row = {
      id: 7,
      slug: "g1",
      live,
      data: { sessions: [] },
      config: {
        botOn: true,
        watchdog: {
          fingerprint: liveActivityFingerprint(live),
          lastActivityAt: startedAt,
          alertAt: Date.now() - 31 * M,
          alertCount: 1,
        },
      },
    };
    const res = await GET(makeReq());
    expect(res.body).toMatchObject({ ok: true, watchdog: "suspended", reminded: null });
    /* לולאת התזכורות לא נגעה במשחק המושעה */
    expect(h.maybeRemindPending).not.toHaveBeenCalled();
    expect(h.maybeRemindBitIdle).not.toHaveBeenCalled();
    /* צילום + העברה */
    expect(h.rpcCalls.find((c) => c.fn === "snapshot_group")?.args).toMatchObject({
      p_group_id: 7,
      p_reason: "watchdog-suspend",
    });
    const patch = h.writes.find((w) => w.live === null);
    expect(patch.data.suspendedLive.players).toEqual(live.players);
    expect(patch.data.suspendedLive.pendingApprovals).toEqual(live.pendingApprovals);
    expect(patch.config.botOn).toBe(false);
    expect(patch.config.watchdog).toBeNull();
  });

  it("מפסק פתוח (מכסה מתה) + משחק בן 6.5 שעות: התראת הכלב עדיין מנוסה וחותמת alertAt; התזכורות מדלגות", async () => {
    const startedAt = Date.now() - 6.5 * H;
    h.row = {
      id: 7,
      slug: "g1",
      live: { players: [{ name: "אבי", buyin: 100, cashout: "" }], startedAt, pendingApprovals: [] },
      config: { botOn: true, waQuotaDeadAt: Date.now() },
    };
    /* המכסה מתה — גם ניסיון ההתראה נכשל ב־402 */
    h.sendToGroup.mockImplementation(async () => {
      throw new Error("Whapi send failed (402): quota exceeded");
    });
    const res = await GET(makeReq());
    expect(res.body).toMatchObject({ ok: true, skipped: "quota dead", watchdog: "alerted" });
    /* ההתראה נוסתה פעם אחת בדיוק (דרך trackWaSend) — והתזכורות לא נוסו */
    const alertSend = h.sendToGroup.mock.calls.find(([text]) => String(text).includes("6 שעות"));
    expect(alertSend).toBeTruthy();
    expect(h.sendToGroup).toHaveBeenCalledTimes(1);
    expect(h.maybeRemindPending).not.toHaveBeenCalled();
    /* החסד נמדד מהניסיון: alertAt נחתם במצב הכלב למרות כשל השליחה */
    const wdWrite = h.writes.find((w) => w.config?.watchdog?.alertAt);
    expect(wdWrite.config.watchdog.alertAt).toEqual(expect.any(Number));
    expect(wdWrite.config.watchdog.alertCount).toBe(1);
  });

  it("מפסק פתוח + חסד שתם בלי פעילות: ההשעיה עדיין מתבצעת", async () => {
    const startedAt = Date.now() - 7 * H;
    const live = {
      players: [{ name: "אבי", buyin: 100, cashout: "" }],
      startedAt,
      pendingApprovals: [],
    };
    h.row = {
      id: 7,
      slug: "g1",
      live,
      data: { sessions: [] },
      config: {
        botOn: true,
        waQuotaDeadAt: Date.now(),
        watchdog: {
          fingerprint: liveActivityFingerprint(live),
          lastActivityAt: startedAt,
          alertAt: Date.now() - 31 * M,
          alertCount: 1,
        },
      },
    };
    const res = await GET(makeReq());
    expect(res.body).toMatchObject({ ok: true, watchdog: "suspended", reminded: null });
    expect(h.sendToGroup).not.toHaveBeenCalled();
    expect(h.maybeRemindPending).not.toHaveBeenCalled();
    const patch = h.writes.find((w) => w.live === null);
    expect(patch.data.suspendedLive.players).toEqual(live.players);
    expect(patch.config.botOn).toBe(false);
  });

  it("משחק צעיר: אין התראה, אין כתיבת השעיה — רק בסיס מצב הכלב", async () => {
    const startedAt = Date.now() - H;
    h.row = {
      id: 7,
      slug: "g1",
      live: { players: [{ name: "אבי", buyin: 100, cashout: "" }], startedAt, pendingApprovals: [] },
      config: { botOn: true },
    };
    const res = await GET(makeReq());
    expect(res.body).toMatchObject({ ok: true, reminded: null });
    expect(h.sendToGroup).not.toHaveBeenCalled();
    expect(h.writes.find((w) => w.live === null)).toBeUndefined();
  });
});

describe("writeReminderStamp — מונה אפיזודה", () => {
  it("חותם pendingEpisodeKey/pendingRemindCount על הלייב הטרי", async () => {
    const T = 1_700_000_000_000;
    const live = {
      players: [{ name: "אבי", buyin: 100, cashout: "" }],
      pendingApprovals: [{ name: "דן", amount: 100, at: T }],
    };
    h.row = { id: 7, slug: "g1", live, config: { botOn: true } };
    const now = T + PENDING_REMIND_MS;
    const cand = realMaybeRemindPending(live, now, { groupNudge: true });
    expect(cand?.episode).toEqual({ key: expect.any(String), count: 1 });
    const out = await writeReminderStamp(getAdminSupabase(), 7, cand, now, {
      legs: { group: true, dm: true },
      episode: cand.episode,
    });
    expect(out.written).toBe(true);
    const patch = h.writes.find((w) => w.live?.pendingRemindCount === 1);
    expect(patch).toBeTruthy();
    expect(patch.live.pendingEpisodeKey).toBe(cand.episode.key);
    expect(patch.live.pendingRemindedAt).toBe(now);
  });

  it("מרוץ ticks: מועמד עם מונה נמוך לא חותם אחורה מונה גבוה שכבר על הלייב (אותה אפיזודה)", async () => {
    const T = 1_700_000_000_000;
    const live = {
      players: [{ name: "אבי", buyin: 100, cashout: "" }],
      pendingApprovals: [{ name: "דן", amount: 100, at: T }],
      pendingEpisodeKey: "ep-1",
      pendingRemindCount: 3,
    };
    h.row = { id: 7, slug: "g1", live, config: { botOn: true } };
    const now = T + PENDING_REMIND_MS;
    const reminded = { live, legs: { group: true, dm: false } };
    const out = await writeReminderStamp(getAdminSupabase(), 7, reminded, now, {
      sent: true,
      episode: { key: "ep-1", count: 2 },
    });
    expect(out.written).toBe(true);
    const patch = h.writes.find((w) => w.live?.pendingEpisodeKey === "ep-1");
    expect(patch).toBeTruthy();
    expect(patch.live.pendingRemindCount).toBe(3);
  });
});
