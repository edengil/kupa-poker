import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  sendAlertEmail: vi.fn(async () => {}),
}));

vi.mock("@/lib/alertMail", () => ({ sendAlertEmail: h.sendAlertEmail }));

import { isQuotaBreakerOpen, breakerPatchForEvent } from "../lib/wa/breaker.js";
import { recordWaSend } from "../lib/wa/healthServer.js";
import { applyWaEvent, botHealthView } from "../lib/wa/health.js";

/* ============================================================================
   גל Whapi 1 — מפסק־זרם מכסה:
   - לוגיקה טהורה: פתיחה על כשל מכסה, סגירה בהצלחה, גלגול חודש, ניקוי שריד.
   - recordWaSend: מייל פרק אחד בלבד על שני כשלי מכסה רצופים, התאוששות
     מנקה + מייל אחד, כשל שאינו מכסה לא נוגע בדגל, ושריד מחודש קודם
     מתנקה בהצלחה בלי מייל התאוששות ובלי להיתקע מאחורי throttle הבריאות.
   ============================================================================ */

/* חותמות קבועות: 15.11.2026 בצהריים שעון ישראל, וחודש לפניו. */
const NOV = Date.UTC(2026, 10, 15, 10, 0);
const OCT = Date.UTC(2026, 9, 15, 10, 0);
const DEC = Date.UTC(2026, 11, 1, 10, 0);
const QUOTA_ERR = new Error("Whapi send failed (402): trial version limit");

describe("breaker — לוגיקה טהורה", () => {
  it("בלי דגל / בלי config — סגור", () => {
    expect(isQuotaBreakerOpen(null, NOV)).toBe(false);
    expect(isQuotaBreakerOpen({}, NOV)).toBe(false);
    expect(isQuotaBreakerOpen({ waQuotaDeadAt: null }, NOV)).toBe(false);
  });

  it("דגל מהחודש הנוכחי (ירושלים) — פתוח; מחודש קודם — סגור", () => {
    expect(isQuotaBreakerOpen({ waQuotaDeadAt: NOV }, NOV + 60000)).toBe(true);
    expect(isQuotaBreakerOpen({ waQuotaDeadAt: OCT }, NOV)).toBe(false);
    /* גלגול חודש: דגל מנובמבר כבר לא פותח בדצמבר. */
    expect(isQuotaBreakerOpen({ waQuotaDeadAt: NOV }, DEC)).toBe(false);
  });

  it("כשל מכסה כשהמפסק סגור — פותח ומסמן פרק; כשהוא פתוח — בלי פרק חדש", () => {
    const opened = breakerPatchForEvent({}, { ok: false, code: "whapi_quota" }, NOV);
    expect(opened).toEqual({
      patch: { waQuotaDeadAt: NOV },
      episodeOpened: true,
      recovered: false,
    });
    const again = breakerPatchForEvent(
      { waQuotaDeadAt: NOV },
      { ok: false, code: "whapi_quota" },
      NOV + 1000
    );
    expect(again).toEqual({ patch: {}, episodeOpened: false, recovered: false });
  });

  it("כשל מכסה עם דגל שריד מחודש קודם — פרק חדש נפתח", () => {
    const opened = breakerPatchForEvent(
      { waQuotaDeadAt: OCT },
      { ok: false, code: "whapi_quota" },
      NOV
    );
    expect(opened.episodeOpened).toBe(true);
    expect(opened.patch).toEqual({ waQuotaDeadAt: NOV });
  });

  it("הצלחה עם דגל פעיל — מנקה ומסמנת התאוששות", () => {
    const rec = breakerPatchForEvent({ waQuotaDeadAt: NOV }, { ok: true, code: null }, NOV + 1000);
    expect(rec).toEqual({
      patch: { waQuotaDeadAt: null },
      episodeOpened: false,
      recovered: true,
    });
  });

  it("הצלחה עם דגל שריד — מנקה בלי התאוששות; הצלחה בלי דגל — כלום", () => {
    const stale = breakerPatchForEvent({ waQuotaDeadAt: OCT }, { ok: true, code: null }, NOV);
    expect(stale).toEqual({
      patch: { waQuotaDeadAt: null },
      episodeOpened: false,
      recovered: false,
    });
    expect(breakerPatchForEvent({}, { ok: true, code: null }, NOV)).toEqual({
      patch: {},
      episodeOpened: false,
      recovered: false,
    });
  });

  it("כשל שאינו מכסה לא נוגע בדגל — לא פותח ולא מנקה", () => {
    expect(
      breakerPatchForEvent({}, { ok: false, code: "whapi_not_found" }, NOV).patch
    ).toEqual({});
    expect(
      breakerPatchForEvent({ waQuotaDeadAt: NOV }, { ok: false, code: "whapi_send" }, NOV)
    ).toEqual({ patch: {}, episodeOpened: false, recovered: false });
  });
});

/* לקוח Supabase מזויף — אותו דפוס כמו ב־waHealth.test.js. */
function fakeSupabase(initialConfig = {}) {
  const calls = { inserts: [], updates: [] };
  let config = initialConfig;
  const sb = {
    rpc: async (_fn, args) => {
      calls.updates.push(args.p_patch);
      if (args.p_patch?.config) config = args.p_patch.config;
      return { data: "2026-01-01T00:00:01.000Z", error: null };
    },
    from(table) {
      if (table === "diag_events") {
        return {
          insert: async (row) => {
            calls.inserts.push(row);
            return { error: null };
          },
        };
      }
      const chain = {
        select: () => chain,
        eq: () => chain,
        single: async () => ({ data: { config }, error: null }),
        maybeSingle: async () => ({
          data: { config, updated_at: "2026-01-01T00:00:00.000Z" },
          error: null,
        }),
        update: (payload) => {
          calls.updates.push(payload);
          config = payload.config;
          return { eq: async () => ({ error: null }) };
        },
      };
      return chain;
    },
  };
  return { sb, calls, getConfig: () => config };
}

const episodeCalls = () =>
  h.sendAlertEmail.mock.calls.filter((c) => c[1]?.where === "wa-quota-episode");
const recoveredCalls = () =>
  h.sendAlertEmail.mock.calls.filter((c) => c[1]?.where === "wa-quota-recovered");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("recordWaSend — מעברי המפסק", () => {
  it("שני כשלי מכסה רצופים — הדגל נכתב ומייל הפרק נשלח פעם אחת בלבד", async () => {
    const { sb, getConfig } = fakeSupabase({ botOn: true });
    await recordWaSend({ supabase: sb, groupId: 7, ok: false, error: QUOTA_ERR, where: "wa-reminders/pending" });
    expect(getConfig().waQuotaDeadAt).toEqual(expect.any(Number));
    expect(episodeCalls()).toHaveLength(1);
    /* גוף מייל הפרק נושא את רמז המכסה מהמסווג */
    expect(episodeCalls()[0][0]).toContain("Whapi");

    await recordWaSend({ supabase: sb, groupId: 7, ok: false, error: QUOTA_ERR, where: "wa-reminders/pending" });
    expect(getConfig().waQuotaDeadAt).toEqual(expect.any(Number));
    expect(episodeCalls()).toHaveLength(1);
    expect(recoveredCalls()).toHaveLength(0);
    /* מפתחות config אחרים לא נדרסים */
    expect(getConfig().botOn).toBe(true);
  });

  it("התאוששות: הצלחה כשהמפסק פתוח מנקה את הדגל ושולחת מייל התאוששות אחד", async () => {
    const down = applyWaEvent(null, { ok: false, error: QUOTA_ERR }, Date.now() - 60000);
    const { sb, getConfig } = fakeSupabase({ botHealth: down, waQuotaDeadAt: Date.now() - 60000 });
    await recordWaSend({ supabase: sb, groupId: 7, ok: true, where: "whatsapp/reply" });
    expect(getConfig().waQuotaDeadAt).toBeNull();
    expect(recoveredCalls()).toHaveLength(1);
    expect(episodeCalls()).toHaveLength(0);
    expect(botHealthView(getConfig().botHealth).state).toBe("up");

    /* הצלחה נוספת — אין דגל, אין מייל נוסף */
    await recordWaSend({ supabase: sb, groupId: 7, ok: true, where: "whatsapp/reply" });
    expect(recoveredCalls()).toHaveLength(1);
  });

  it("כשל שאינו מכסה לא פותח את המפסק ולא שולח מייל פרק", async () => {
    const { sb, getConfig } = fakeSupabase({});
    await recordWaSend({
      supabase: sb,
      groupId: 7,
      ok: false,
      error: new Error("Whapi send failed (404): not found"),
      where: "whatsapp/reply",
    });
    expect(getConfig().waQuotaDeadAt).toBeUndefined();
    expect(h.sendAlertEmail).not.toHaveBeenCalled();
  });

  it("דגל שריד מחודש קודם מתנקה בהצלחה — בלי מייל התאוששות ובלי דילוג של ה־throttle", async () => {
    /* בריאות "up" עם חותמת הצלחה טרייה: בלי כפיית הכתיבה של המפסק
       ההצלחה הזו לא הייתה כותבת כלל, והשריד היה נשאר. */
    const up = applyWaEvent(null, { ok: true }, Date.now());
    const stale = Date.now() - 40 * 24 * 3600 * 1000;
    const { sb, calls, getConfig } = fakeSupabase({ botHealth: up, waQuotaDeadAt: stale });
    await recordWaSend({ supabase: sb, groupId: 7, ok: true, where: "whatsapp/reply" });
    expect(calls.updates.length).toBeGreaterThan(0);
    expect(getConfig().waQuotaDeadAt).toBeNull();
    expect(recoveredCalls()).toHaveLength(0);
    expect(episodeCalls()).toHaveLength(0);
  });
});
