import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  sendAlertEmail: vi.fn(async () => {}),
}));

vi.mock("@/lib/alertMail", () => ({ sendAlertEmail: h.sendAlertEmail }));

import {
  isQuotaBreakerOpen,
  breakerPatchForEvent,
  EPISODE_EMAIL_COOLDOWN_MS,
} from "../lib/wa/breaker.js";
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

  it("כשל מכסה כשהמפסק סגור — פותח, תובע מייל וחותם alertAt; כשהוא פתוח — בלי פרק חדש", () => {
    const opened = breakerPatchForEvent({}, { ok: false, code: "whapi_quota" }, NOV);
    expect(opened).toEqual({
      patch: { waQuotaDeadAt: NOV, waQuotaAlertAt: NOV, waQuotaAlerted: true },
      episodeOpened: true,
      episodeEmailClaimed: true,
      recovered: false,
      recoveredWasAlerted: false,
    });
    const again = breakerPatchForEvent(
      { waQuotaDeadAt: NOV, waQuotaAlertAt: NOV, waQuotaAlerted: true },
      { ok: false, code: "whapi_quota" },
      NOV + 1000
    );
    expect(again).toEqual({
      patch: {},
      episodeOpened: false,
      episodeEmailClaimed: false,
      recovered: false,
      recoveredWasAlerted: false,
    });
  });

  it("כשל מכסה עם דגל שריד מחודש קודם — פרק חדש נפתח ונתבע", () => {
    const opened = breakerPatchForEvent(
      { waQuotaDeadAt: OCT },
      { ok: false, code: "whapi_quota" },
      NOV
    );
    expect(opened.episodeOpened).toBe(true);
    expect(opened.episodeEmailClaimed).toBe(true);
    expect(opened.patch).toEqual({
      waQuotaDeadAt: NOV,
      waQuotaAlertAt: NOV,
      waQuotaAlerted: true,
    });
  });

  it("הצלחה עם דגל פעיל שהתריע — מנקה ומסמנת התאוששות שהתריעה; alertAt לא ננגע", () => {
    const rec = breakerPatchForEvent(
      { waQuotaDeadAt: NOV, waQuotaAlertAt: NOV, waQuotaAlerted: true },
      { ok: true, code: null },
      NOV + 1000
    );
    expect(rec).toEqual({
      patch: { waQuotaDeadAt: null, waQuotaAlerted: null },
      episodeOpened: false,
      episodeEmailClaimed: false,
      recovered: true,
      recoveredWasAlerted: true,
    });
    expect(rec.patch).not.toHaveProperty("waQuotaAlertAt");
  });

  it("הצלחה עם דגל שריד — מנקה בלי התאוששות; הצלחה בלי דגל — כלום", () => {
    const stale = breakerPatchForEvent(
      { waQuotaDeadAt: OCT, waQuotaAlertAt: OCT, waQuotaAlerted: true },
      { ok: true, code: null },
      NOV
    );
    expect(stale).toEqual({
      patch: { waQuotaDeadAt: null, waQuotaAlerted: null },
      episodeOpened: false,
      episodeEmailClaimed: false,
      recovered: false,
      recoveredWasAlerted: false,
    });
    expect(stale.patch).not.toHaveProperty("waQuotaAlertAt");
    expect(breakerPatchForEvent({}, { ok: true, code: null }, NOV)).toEqual({
      patch: {},
      episodeOpened: false,
      episodeEmailClaimed: false,
      recovered: false,
      recoveredWasAlerted: false,
    });
  });

  it("כשל שאינו מכסה לא נוגע בדגל — לא פותח ולא מנקה", () => {
    expect(
      breakerPatchForEvent({}, { ok: false, code: "whapi_not_found" }, NOV).patch
    ).toEqual({});
    expect(
      breakerPatchForEvent({ waQuotaDeadAt: NOV }, { ok: false, code: "whapi_send" }, NOV)
    ).toEqual({
      patch: {},
      episodeOpened: false,
      episodeEmailClaimed: false,
      recovered: false,
      recoveredWasAlerted: false,
    });
  });

  it("שומר רפרוף: פתיחה חוזרת בתוך 6 שעות מהמייל — דגל בלי מייל; אחרי 6 שעות — מייל שוב", () => {
    const H = 60 * 60 * 1000;
    expect(EPISODE_EMAIL_COOLDOWN_MS).toBe(6 * H);
    const apply = (cfg, r) => ({ ...cfg, ...r.patch });
    const fail = { ok: false, code: "whapi_quota" };
    const okEvt = { ok: true, code: null };

    /* פרק ראשון: נפתח ונתבע */
    let cfg = {};
    let r = breakerPatchForEvent(cfg, fail, NOV);
    expect(r.episodeOpened).toBe(true);
    expect(r.episodeEmailClaimed).toBe(true);
    cfg = apply(cfg, r);
    expect(cfg).toMatchObject({ waQuotaDeadAt: NOV, waQuotaAlertAt: NOV, waQuotaAlerted: true });

    /* התאוששות: הפרק התריע — מייל התאוששות מגיע; alertAt נשמר */
    r = breakerPatchForEvent(cfg, okEvt, NOV + 1 * H);
    expect(r.recovered).toBe(true);
    expect(r.recoveredWasAlerted).toBe(true);
    cfg = apply(cfg, r);
    expect(cfg.waQuotaDeadAt).toBeNull();
    expect(cfg.waQuotaAlertAt).toBe(NOV);

    /* פתיחה חוזרת שעתיים אחרי המייל: הדגל עולה (הנתיבים שותקים)
       אבל אין תביעת מייל, והפרק מסומן כלא־התריע */
    r = breakerPatchForEvent(cfg, fail, NOV + 2 * H);
    expect(r.episodeOpened).toBe(true);
    expect(r.episodeEmailClaimed).toBe(false);
    expect(r.patch).toEqual({ waQuotaDeadAt: NOV + 2 * H, waQuotaAlerted: false });
    cfg = apply(cfg, r);
    expect(cfg.waQuotaAlertAt).toBe(NOV);

    /* סגירת הפרק השקט: התאוששות בלי מייל — הפרק לא התריע */
    r = breakerPatchForEvent(cfg, okEvt, NOV + 3 * H);
    expect(r.recovered).toBe(true);
    expect(r.recoveredWasAlerted).toBe(false);
    cfg = apply(cfg, r);

    /* שבע שעות אחרי מייל הפרק המקורי: פרק חדש תובע מייל שוב */
    r = breakerPatchForEvent(cfg, fail, NOV + 7 * H);
    expect(r.episodeOpened).toBe(true);
    expect(r.episodeEmailClaimed).toBe(true);
    expect(r.patch.waQuotaAlertAt).toBe(NOV + 7 * H);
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
    expect(getConfig().waQuotaAlerted).toBe(true);
    expect(getConfig().waQuotaAlertAt).toEqual(expect.any(Number));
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
    /* הפרק שנסגר הוא פרק שהתריע (waQuotaAlerted) — רק לו מגיע מייל התאוששות */
    const { sb, getConfig } = fakeSupabase({
      botHealth: down,
      waQuotaDeadAt: Date.now() - 60000,
      waQuotaAlertAt: Date.now() - 60000,
      waQuotaAlerted: true,
    });
    await recordWaSend({ supabase: sb, groupId: 7, ok: true, where: "whatsapp/reply" });
    expect(getConfig().waQuotaDeadAt).toBeNull();
    expect(getConfig().waQuotaAlerted).toBeNull();
    /* שעון ה־cooldown לא מתאפס בהתאוששות — alertAt נשמר */
    expect(getConfig().waQuotaAlertAt).toEqual(expect.any(Number));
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

  it("שומר רפרוף ב־recordWaSend: מייל פרק נשלח ממש עכשיו — פתיחה חדשה מעלה דגל בלי מייל", async () => {
    /* waQuotaAlertAt טרי = מייל הפרק הקודם בתוך חלון 6 השעות */
    const { sb, getConfig } = fakeSupabase({ botOn: true, waQuotaAlertAt: Date.now() });
    await recordWaSend({ supabase: sb, groupId: 7, ok: false, error: QUOTA_ERR, where: "wa-reminders/pending" });
    expect(getConfig().waQuotaDeadAt).toEqual(expect.any(Number));
    expect(getConfig().waQuotaAlerted).toBe(false);
    expect(episodeCalls()).toHaveLength(0);

    /* וההתאוששות מהפרק השקט הזה — גם היא בלי מייל */
    await recordWaSend({ supabase: sb, groupId: 7, ok: true, where: "whatsapp/reply" });
    expect(getConfig().waQuotaDeadAt).toBeNull();
    expect(recoveredCalls()).toHaveLength(0);
  });
});

/* לקוח מזויף עם write_group_cas שמכבד גרסאות — כמו ב־wave5HealthCas:
   כתיבה עם expected ישן מחזירה conflict (data: null), ו־updateGroupCas
   מנסה שוב מול השורה הטרייה. ה־tick ב־rpc מאלץ את שתי הקריאות
   המקביליות לקרוא את אותה גרסה לפני שהראשונה נוחתת. */
function casFakeSupabase(initialConfig = {}) {
  const state = { config: initialConfig, updatedAt: 1000, inserts: [], conflicts: 0 };
  const tick = () => new Promise((r) => setTimeout(r, 1));
  const sb = {
    rpc: async (fn, args) => {
      if (fn !== "write_group_cas") throw new Error(`unexpected rpc ${fn}`);
      await tick();
      if (args.p_expected_updated_at != null && args.p_expected_updated_at !== state.updatedAt) {
        state.conflicts += 1;
        return { data: null, error: null };
      }
      const patch = args.p_patch || {};
      if (patch.config) state.config = patch.config;
      state.updatedAt += 1;
      return { data: state.updatedAt, error: null };
    },
    from(table) {
      if (table === "diag_events") {
        return {
          insert: async (row) => {
            state.inserts.push(row);
            return { error: null };
          },
        };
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

describe("recordWaSend — קונפליקט CAS בין שני כשלי מכסה מקבילים (תנאי המאבחן)", () => {
  it("הכתיבה הראשונה מתנגשת, ה־build רץ שוב על config עם הדגל — מייל פרק אחד בדיוק", async () => {
    const { sb, state } = casFakeSupabase({ botOn: true });
    await Promise.all([
      recordWaSend({ supabase: sb, groupId: 7, ok: false, error: QUOTA_ERR, where: "wa-reminders/pending" }),
      recordWaSend({ supabase: sb, groupId: 7, ok: false, error: QUOTA_ERR, where: "whatsapp/reply" }),
    ]);
    /* הקונפליקט באמת קרה — אחת הכתיבות נדחתה וה־build שלה רץ מחדש */
    expect(state.conflicts).toBeGreaterThanOrEqual(1);
    /* ובכל זאת: מייל פרק אחד בלבד, כי בניסיון החוזר ה־config הטרי
       כבר נשא את waQuotaDeadAt והפתיחה לא נתבעה שוב */
    expect(episodeCalls()).toHaveLength(1);
    expect(recoveredCalls()).toHaveLength(0);
    expect(state.config.waQuotaDeadAt).toEqual(expect.any(Number));
    expect(state.config.waQuotaAlerted).toBe(true);
    expect(state.config.botOn).toBe(true);
    /* שני הכשלים תועדו ב־diag ובמונה הבריאות */
    expect(state.inserts.filter((r) => r.kind === "wa-send-fail")).toHaveLength(2);
    expect(state.config.botHealth.fails).toBe(2);
  });
});
