/* ============================================================================
   גל Whapi 3 — throttle נוכחות מתמיד במסד (config.presenceResetAt):
   - שני "מופעים" (מצב מודול טרי דרך resetModules) עם config משותף בתוך
     חלון 10 הדקות → בדיוק PUT אחד ל־Whapi. נבדק גם דרך צילום ה־config
     שהקורא מעביר וגם דרך הסמכות — ה־build של ה־CAS.
   - אחרי שהחלון עובר → PUT שני, והחותמת במסד מתקדמת.
   - כשל CAS / כשל קריאת מסד → fail-open: ה־PUT יוצא בכל זאת. ההצדקה:
     "להתנהג כמו היום" — בלי מסד, הסמנטיקה של היום היא ניסיון PUT בכפוף
     ל־throttle הזיכרון בלבד; חותמת שבורה לעולם לא תשתק איפוסים לגמרי.
   - שליחה שנכשלה לא גוררת איפוס נוכחות (רגרסיה — כמו היום).
   - sendToGroup עם presenceCtx: שתי שליחות משני מופעים → PUT אחד.
   ============================================================================ */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const THROTTLE_MS = 10 * 60 * 1000;
let nowMs;
let putCount;
let sendCount;

/* שורת קבוצה "משותפת" בין המופעים + לקוח supabase מזויף שמדבר את
   הפרוטוקול של updateGroupCas/casWriteGroup (select + rpc write_group_cas). */
function makeSharedRow() {
  return { id: 7, config: {}, version: 0 };
}

function makeFakeSupabase(shared, { failCas = false, failRead = false } = {}) {
  return {
    from: () => {
      if (failRead) throw new Error("db read boom");
      return {
        select: () => ({
          eq: () => ({
            single: async () => ({
              data: { id: shared.id, config: shared.config, updated_at: `v${shared.version}` },
              error: null,
            }),
          }),
        }),
      };
    },
    rpc: async (_fn, args) => {
      if (failCas) return { data: null, error: { message: "cas boom" } };
      if (args.p_expected_updated_at != null && args.p_expected_updated_at !== `v${shared.version}`) {
        return { data: null, error: null }; /* conflict */
      }
      if (args.p_patch?.config) shared.config = args.p_patch.config;
      shared.version += 1;
      return { data: `v${shared.version}`, error: null };
    },
  };
}

async function freshSendModule() {
  vi.resetModules();
  return import("../lib/wa/send.js");
}

beforeEach(() => {
  nowMs = 1_700_000_000_000;
  putCount = 0;
  sendCount = 0;
  vi.spyOn(Date, "now").mockImplementation(() => nowMs);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url) => {
      const u = String(url);
      if (u.includes("/presences/me")) putCount += 1;
      if (u.includes("/messages/text")) sendCount += 1;
      return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("throttle מתמיד — חוצה מופעים", () => {
  it("שני מופעים, config משותף, בתוך החלון → PUT אחד בדיוק; אחרי החלון → PUT שני", async () => {
    const shared = makeSharedRow();
    const sb = makeFakeSupabase(shared);

    /* מופע א: בלי צילום config — התביעה דרך ה־CAS */
    const A = await freshSendModule();
    const r1 = await A.setPresenceOffline("tok", { presenceCtx: { supabase: sb, groupId: 7 } });
    expect(r1.ok).toBe(true);
    expect(putCount).toBe(1);
    expect(shared.config.presenceResetAt).toBe(nowMs);

    /* מופע ב (מצב מודול טרי): צילום ה־config המעודכן חוסם — בלי PUT */
    const B = await freshSendModule();
    const r2 = await B.setPresenceOffline("tok", {
      presenceCtx: { supabase: sb, groupId: 7, config: shared.config },
    });
    expect(r2).toEqual({ skipped: "throttled-db" });
    expect(putCount).toBe(1);

    /* מופע ג (טרי): בלי צילום — ה־build של ה־CAS רואה את החותמת וחוסם */
    const C = await freshSendModule();
    const r3 = await C.setPresenceOffline("tok", { presenceCtx: { supabase: sb, groupId: 7 } });
    expect(r3).toEqual({ skipped: "throttled-db" });
    expect(putCount).toBe(1);

    /* החלון עבר → איפוס שני יוצא והחותמת מתקדמת */
    nowMs += THROTTLE_MS + 1000;
    const r4 = await C.setPresenceOffline("tok", { presenceCtx: { supabase: sb, groupId: 7 } });
    expect(r4.ok).toBe(true);
    expect(putCount).toBe(2);
    expect(shared.config.presenceResetAt).toBe(nowMs);
  });

  it("sendToGroup עם presenceCtx משני מופעים → שתי שליחות, PUT נוכחות אחד", async () => {
    const shared = makeSharedRow();
    const sb = makeFakeSupabase(shared);
    const ctx = { supabase: sb, groupId: 7 };

    const A = await freshSendModule();
    await A.sendToGroup("שלום", { token: "tok", groupId: "g@g.us", presenceCtx: ctx });
    const B = await freshSendModule();
    await B.sendToGroup("שלום 2", { token: "tok", groupId: "g@g.us", presenceCtx: ctx });

    expect(sendCount).toBe(2);
    expect(putCount).toBe(1);
  });
});

describe("throttle מתמיד — fail-open", () => {
  it("כשל CAS (rpc מחזיר שגיאה) → ה־PUT יוצא בכל זאת, כמו היום בלי מסד", async () => {
    const shared = makeSharedRow();
    const sb = makeFakeSupabase(shared, { failCas: true });
    const A = await freshSendModule();
    const r = await A.setPresenceOffline("tok", { presenceCtx: { supabase: sb, groupId: 7 } });
    expect(r.ok).toBe(true);
    expect(putCount).toBe(1);
  });

  it("כשל קריאת מסד (select זורק) → ה־PUT יוצא בכל זאת ולא נזרקת שגיאה", async () => {
    const shared = makeSharedRow();
    const sb = makeFakeSupabase(shared, { failRead: true });
    const A = await freshSendModule();
    const r = await A.setPresenceOffline("tok", { presenceCtx: { supabase: sb, groupId: 7 } });
    expect(r.ok).toBe(true);
    expect(putCount).toBe(1);
  });

  it("בלי presenceCtx — ההתנהגות של היום בדיוק: throttle זיכרון בלבד, בלי כתיבת מסד", async () => {
    const A = await freshSendModule();
    const a = await A.setPresenceOffline("tok");
    const b = await A.setPresenceOffline("tok");
    expect(a.ok).toBe(true);
    expect(b).toEqual({ skipped: "throttled" });
    expect(putCount).toBe(1);
  });
});

describe("רגרסיה — שליחה כושלת לא מאפסת נוכחות", () => {
  it("sendToGroup על כשל Whapi זורק, ואין שום קריאת נוכחות", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        const u = String(url);
        if (u.includes("/presences/me")) putCount += 1;
        if (u.includes("/messages/text")) {
          return { ok: false, status: 500, json: async () => ({}), text: async () => "boom" };
        }
        return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
      })
    );
    const shared = makeSharedRow();
    const sb = makeFakeSupabase(shared);
    const A = await freshSendModule();
    await expect(
      A.sendToGroup("שלום", { token: "tok", groupId: "g@g.us", presenceCtx: { supabase: sb, groupId: 7 } })
    ).rejects.toThrow(/500/);
    expect(putCount).toBe(0);
    expect(shared.config.presenceResetAt).toBeUndefined();
  });
});
