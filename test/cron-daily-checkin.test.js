import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* ============================================================================
   רגרסיית QA — שער ה־check-in של /api/cron-daily (פריט B2):
   הפינג יורה רק כשהריצה באמת הצליחה. במקור הפינג נורה גם כשריצה נכשלה
   כולה (כל הרצים זרקו, תשובה 200 עם reports:{ok:false}) — check-in
   שמאותת "חי" על ריצה מתה. כשל מדווח בכל צורה (זריקה, ok:false,
   כשל פר־פריט ב־results, גיבוי חלקי) = אין פינג.
   ============================================================================ */

const h = vi.hoisted(() => ({
  row: null,
  hour: 8,
  failMode: null, // null | "throw" | "okfalse" | "itemfail"
  backupsPartial: false,
  pingCron: vi.fn(async () => true),
  pingCronSentry: vi.fn(async () => true),
  reportError: vi.fn(async () => {}),
}));
const runner = (name) => async () => {
  if (h.failMode === "throw") throw new Error(name + " exploded");
  if (h.failMode === "okfalse") return { ok: false, error: name + " failed" };
  if (h.failMode === "itemfail") return { ok: true, results: [{ key: "k1", sent: false }] };
  return { ok: true };
};

vi.mock("@/lib/runPeriodReports", () => ({ runPeriodReports: runner("reports") }));
vi.mock("@/lib/runPaymentReminders", () => ({ runPaymentReminders: runner("payments") }));
vi.mock("@/lib/runNoticeEmails", () => ({ runNoticeEmails: runner("notices") }));
vi.mock("@/lib/runNoticePushes", () => ({ runNoticePushes: runner("pushes") }));
vi.mock("@/lib/groupSnapshots", () => ({
  runGroupSnapshots: async () => {
    if (h.failMode === "throw") throw new Error("backups exploded");
    if (h.backupsPartial) return { groups: 2, snapshotted: 1, failed: 1, errors: ["g2 failed"] };
    return { groups: 1, snapshotted: 1, failed: 0, errors: [] };
  },
}));
vi.mock("@/lib/paymentReminder", () => ({ jerusalemHour: () => h.hour }));
vi.mock("@/lib/groupSlug", () => ({ resolveEffectiveSlug: async () => "kupa" }));
vi.mock("@/lib/monitor", () => ({ reportError: h.reportError }));
vi.mock("@/lib/honeybadgerCheckin", () => ({
  pingCronDailyCheckin: h.pingCron,
  pingWaRemindersCheckin: vi.fn(async () => true),
  pingHoneybadgerCheckin: vi.fn(async () => true),
}));
vi.mock("@/lib/sentryCheckin", () => ({
  pingCronDailySentryCheckin: h.pingCronSentry,
  pingCronDailySentryCheckinSettled: h.pingCronSentry,
  pingWaRemindersSentryCheckin: vi.fn(async () => true),
  pingSentryCheckin: vi.fn(async () => true),
}));
vi.mock("@/lib/supabaseAdmin", () => ({
  getAdminSupabase: () => ({
    from() {
      const chain = {
        select() { return chain; },
        eq() { return chain; },
        async single() { return { data: h.row, error: null }; },
      };
      return chain;
    },
  }),
}));
vi.mock("@/lib/groupCas", () => ({
  /* ה־CAS באמת כותב ל־row המדומה, כדי שירי שני באותו יום יראה תביעות */
  updateGroupCas: async (_sb, _id, fn) => {
    const out = fn(h.row);
    h.row = { ...h.row, ...out };
    return { ok: true };
  },
}));

const { GET } = await import("../app/api/cron-daily/route.js");
const url = (qs = "", auth = true) =>
  new Request(`https://x.example/api/cron-daily${qs}`, {
    headers: auth ? { authorization: "Bearer cron-test" } : {},
  });

beforeEach(() => {
  vi.clearAllMocks();
  h.row = { id: "g1", slug: "kupa", config: {} };
  h.hour = 8;
  h.failMode = null;
  h.backupsPartial = false;
  delete process.env.WHATSAPP_WEBHOOK_SECRET;
  process.env.CRON_SECRET = "cron-test";
});
afterEach(() => {
  delete process.env.CRON_SECRET;
});

describe("cron-daily check-in gating", () => {
  it("403 -> no ping", async () => {
    const res = await GET(url("", false));
    expect(res.status).toBe(403);
    expect(h.pingCron).not.toHaveBeenCalled();
  });

  it("hour skip -> no ping", async () => {
    h.hour = 5;
    const res = await GET(url());
    expect(res.status).toBe(200);
    expect(h.pingCron).not.toHaveBeenCalled();
  });

  it("clean run -> exactly one ping", async () => {
    const res = await GET(url());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(h.pingCron).toHaveBeenCalledTimes(1);
    /* ‏dual-ping (B4 שלב 2): אותו שער בדיוק גם ל־Sentry Crons */
    expect(h.pingCronSentry).toHaveBeenCalledTimes(1);
  });

  it("ALL runners throw -> NO ping (regression: dead run must not signal alive)", async () => {
    h.failMode = "throw";
    const res = await GET(url());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.reports.ok).toBe(false);
    expect(h.pingCron).not.toHaveBeenCalled();
    expect(h.pingCronSentry).not.toHaveBeenCalled();
    expect(h.reportError).toHaveBeenCalled();
  });

  it("runners return ok:false without throwing -> no ping", async () => {
    h.failMode = "okfalse";
    const res = await GET(url());
    expect(res.status).toBe(200);
    expect(h.pingCron).not.toHaveBeenCalled();
  });

  it("per-item failure inside results (sent:false, runner ok:true) -> no ping", async () => {
    h.failMode = "itemfail";
    const res = await GET(url());
    expect(res.status).toBe(200);
    expect(h.pingCron).not.toHaveBeenCalled();
  });

  it("partial backups failure (failed>0, errors non-empty) -> no ping", async () => {
    h.backupsPartial = true;
    const res = await GET(url());
    expect(res.status).toBe(200);
    expect(h.pingCron).not.toHaveBeenCalled();
  });

  it("second fire same day (all claimed, nothing ran) -> ping once (run is alive)", async () => {
    await GET(url());
    vi.clearAllMocks();
    const res = await GET(url());
    expect(res.status).toBe(200);
    expect(h.pingCron).toHaveBeenCalledTimes(1);
  });
});
