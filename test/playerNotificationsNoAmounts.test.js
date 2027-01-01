/* ============================================================================
   הכרעות עדן 1.1.2027 — התראות לשחקנים:
   1. כל נמען מקבל רק התראות שקשורות אליו (העברות שהוא צד להן בלבד).
   2. בהתראות לשחקנים לא מופיעים סכומים כלל — אין ₪ ואין מספרי סכום,
      גם כשהמנהל אישר הצגת סכומים לערב (כלל 3). אישור הסכומים ממשיך
      לחול על תצוגת החלוקה באפליקציה, לא על התראות.
   התראות המנהל (פריטי adminOnly, פוש «אישור תשלום» לעדן) לא חלק
   מההכרעות — הן נשארות עם הסכום, והטסטים כאן נועלים גם את זה.

   הכיסוי: מגירת ההתראות (collectNotices/noticesForViewer), תכנון
   הפושים (planNoticePushes), מיילי הגיבוי (planNoticeEmails),
   תזכורת הוואטסאפ הקבוצתית (buildPaymentReminderText) ומסלול
   ה־settlement של notify-transfers מקצה לקצה.
   ============================================================================ */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  collectNotices,
  noticesForViewer,
  planNoticeEmails,
  planNoticePushes,
} from "../lib/notifications.js";
import { buildPaymentReminderText, unpaidTransfers } from "../lib/paymentReminder.js";
import { paymentPlan } from "../lib/paymentTracking.js";
import { NIGHT_24_10 } from "./fixtures/night-2026-10-24.js";

const night = (id, iso, entries, extra = {}) => ({
  id,
  iso,
  d: Number(iso.slice(8, 10)),
  mo: Number(iso.slice(5, 7)),
  y: Number(iso.slice(0, 4)),
  entries,
  ...extra,
});
const dbOf = (sessions, extra = {}) => ({ roster: [], aliases: {}, yearly: [], sessions, ...extra });

/* ערב פתוח עם אישור סכומים מלא — בדיוק המקרה שבו ההתנהגות הישנה
   הייתה מציגה סכום לשחקן. */
const AMOUNTS_APPROVED = {
  settlementApprovedAt: "2026-09-24T00:00:00.000Z",
  settlementAmountsApprovedAt: "2026-09-24T00:00:00.000Z",
};
const openDb = () =>
  dbOf(
    [
      night("n1", "2026-09-23", [
        { name: "אופיר", amount: -30 },
        { name: "קובי", amount: 30 },
      ], AMOUNTS_APPROVED),
    ],
    { roster: ["אופיר סנה", "קובי סעדה", "עדן גיל"] }
  );

describe("התראות העברה — בלי סכומים לשחקן, שיוך לנמען בלבד", () => {
  it("גוף השחקן בלי ₪ ובלי סכום ההעברה — גם עם אישור סכומים; פריטי המנהל עם הסכום", () => {
    const items = collectNotices(openDb(), new Date(2026, 8, 25, 12));
    const playerItems = items.filter((i) => i.kind === "transfer" && !i.adminOnly);
    const adminItems = items.filter((i) => i.kind === "transfer" && i.adminOnly);
    expect(playerItems.length).toBeGreaterThan(0);
    for (const item of playerItems) {
      expect(item.body).not.toContain("₪");
      expect(item.body).not.toContain("30");
    }
    expect(adminItems.length).toBeGreaterThan(0);
    expect(adminItems.some((i) => i.body.includes("30₪"))).toBe(true);
  });

  it("שיוך: המקבל לא מקבל התראת שחקן, צד שלישי לא מקבל כלום, המשלם מקבל את שלו נקי", () => {
    const items = collectNotices(openDb(), new Date(2026, 8, 25, 12));
    expect(noticesForViewer(items, "קובי סעדה").filter((i) => i.kind === "transfer")).toEqual([]);
    expect(noticesForViewer(items, "שגיא גיל")).toEqual([]);
    const payer = noticesForViewer(items, "אופיר סנה").filter((i) => i.kind === "transfer");
    expect(payer).toHaveLength(1);
    expect(payer[0].body).not.toContain("₪");
  });

  it("פוש: רק למנוי של צד להעברה; גוף השחקן נקי, גוף המנהל עם הסכום", () => {
    const data = openDb();
    const items = collectNotices(data, new Date(2026, 8, 25, 12));
    const subscriptions = [
      { id: 1, endpoint: "e1", player_name: "אופיר סנה" },
      { id: 2, endpoint: "e2", player_name: "קובי סעדה" },
      { id: 3, endpoint: "e3", player_name: "עדן גיל" },
    ];
    const { due } = planNoticePushes({ db: data, items, subscriptions, sent: {} });
    expect(due.filter((d) => d.player === "קובי סעדה")).toEqual([]);
    const payerPush = due.filter((d) => d.player === "אופיר סנה");
    expect(payerPush).toHaveLength(1);
    expect(payerPush[0].body).not.toContain("₪");
    expect(payerPush[0].body).not.toContain("30");
    const adminPush = due.filter((d) => d.player === "עדן גיל");
    expect(adminPush.length).toBeGreaterThan(0);
    expect(adminPush.some((d) => d.body.includes("₪"))).toBe(true);
  });

  it("מייל גיבוי: יוצא רק לנמען שבקהל הפריט, ובלי סכום", () => {
    const data = openDb();
    const items = collectNotices(data, new Date(2026, 8, 25, 12));
    const item = items.find((i) => i.kind === "transfer" && !i.adminOnly);
    const firstSeen = { [`${item.id}|אופיר סנה`]: "2026-09-24T00:00:00.000Z" };
    const views = [
      { name: "אופיר סנה", email: "ofir@example.com", at: "2026-09-25T10:00:00.000Z" },
      { name: "אופיר סנה", email: "ofir@example.com", at: "2026-09-26T10:00:00.000Z" },
      { name: "אופיר סנה", email: "ofir@example.com", at: "2026-09-27T10:00:00.000Z" },
      { name: "קובי סעדה", email: "kobi@example.com", at: "2026-09-25T10:00:00.000Z" },
      { name: "קובי סעדה", email: "kobi@example.com", at: "2026-09-26T10:00:00.000Z" },
      { name: "קובי סעדה", email: "kobi@example.com", at: "2026-09-27T10:00:00.000Z" },
    ];
    const { due } = planNoticeEmails({
      db: data,
      items: [item],
      views,
      sent: {},
      firstSeen,
      now: new Date("2026-09-28T00:00:00.000Z"),
    });
    expect(due).toHaveLength(1);
    expect(due[0].player).toBe("אופיר סנה");
    expect(due[0].body).not.toContain("₪");
    expect(due[0].body).not.toContain("30");
  });
});

describe("התראות סיכום ושיאים — בלי סכומים", () => {
  it("גוף הסיכום לשחקן בלי הנטו ובלי ₪", () => {
    const data = dbOf([
      night("dec", "2025-12-15", [
        { name: "קובי סעדה", amount: 40 },
        { name: "אופיר סנה", amount: -40 },
      ]),
    ]);
    const items = noticesForViewer(collectNotices(data, new Date(2026, 0, 15, 12)), "קובי סעדה");
    const summary = items.find((i) => i.kind === "summary");
    expect(summary).toBeTruthy();
    expect(summary.body).not.toContain("₪");
    expect(summary.body).not.toContain("40");
  });

  it("גוף התראת השיאים בלי ₪ ובלי סכום השיא", () => {
    const sessions = [];
    for (let i = 1; i <= 5; i++) {
      sessions.push(night(`o${i}`, `2026-07-${String(i).padStart(2, "0")}`, [
        { name: "א", amount: 10 },
        { name: "ב", amount: -10 },
      ]));
    }
    sessions.push(night("big", "2026-07-10", [
      { name: "א", amount: 80 },
      { name: "ב", amount: -80 },
    ]));
    const items = collectNotices(dbOf(sessions), new Date(2026, 6, 12, 12));
    const record = items.find((i) => i.kind === "record");
    expect(record).toBeTruthy();
    expect(record.body).not.toContain("₪");
    expect(record.body).not.toContain("80");
    expect(record.body).toContain("א");
  });
});

describe("תזכורת וואטסאפ קבוצתית — בלי סכומים גם עם אישור סכומים", () => {
  it("הטקסט כולו בלי ₪, ושורת החייב בלי הסכום", () => {
    const s = {
      id: "s1",
      iso: "2026-09-14",
      d: 14,
      mo: 9,
      y: 2026,
      cps: 1,
      settlementApprovedAt: "2026-09-15T00:00:00.000Z",
      settlementAmountsApprovedAt: "2026-09-15T00:00:00.000Z",
      entries: [
        { name: "א", amount: -100 },
        { name: "ב", amount: 100 },
      ],
    };
    const text = buildPaymentReminderText(s, unpaidTransfers(s), {
      siteUrl: "https://example.com",
      slug: "kupa",
      paymentStats: { א: { medianHours: 5, samples: 3 } },
    });
    expect(text).toContain("• א ← ב");
    expect(text).not.toContain("₪");
    expect(text).not.toContain("100");
  });
});

/* --- מסלול ה־settlement של notify-transfers, באותה רתמה כמו
       bughuntNotifyGate: פוש יוצא רק למשלמים, ובלי סכום תמיד. --- */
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

describe("notify-transfers settlement — פוש רק למשלם ובלי סכום (גם עם אישור סכומים)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.pushToTargets.mockResolvedValue({ sent: 1 });
  });

  it("הגופים בלי ₪, והיעדים הם רק מנויים של משלמים בתוכנית", async () => {
    const session = {
      ...NIGHT_24_10,
      settlementApprovedAt: "2026-10-25T00:00:00.000Z",
      settlementAmountsApprovedAt: "2026-10-25T00:00:00.000Z",
    };
    h.row = { id: "g1", slug: "g1", data: { sessions: [session] } };
    const req = {
      headers: { get: (k) => (k === "authorization" ? "Bearer <redacted>" : null) },
      json: async () => ({ slug: "g1", sessionId: session.id, action: "settlement" }),
    };
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(res.body.sent).toBeGreaterThan(0);
    expect(h.pushToTargets).toHaveBeenCalled();

    const plan = paymentPlan(session);
    const payers = new Set(
      plan.transfers
        .filter((t, i) => !plan.paid[i] && !plan.received[i])
        .map((t) => t.from)
    );
    const subPlayerByEndpoint = { e1: "קובי סעדה", e2: "עדן גיל", e3: "נתנאל כהן" };
    for (const [targets, payload] of h.pushToTargets.mock.calls) {
      expect(payload.body).not.toContain("₪");
      for (const line of payload.body.split("\n")) {
        expect(line.startsWith("יש לך העברה ל־")).toBe(true);
      }
      for (const target of targets) {
        expect(payers.has(subPlayerByEndpoint[target.endpoint])).toBe(true);
      }
    }
  });
});
