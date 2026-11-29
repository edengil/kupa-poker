/* ============================================================================
   גל Whapi 2 — כלב־השמירה + תקרת אפיזודת ממתינים.

   - decideWatchdog: סימולציית מסע־בזמן טהורה (now מוזרק).
   - runWatchdog: מול groupCas ממוקק שמחיל את ה־build על שורה בזיכרון.
   - נתיב wa-reminders האמיתי: התראה נשלחת ומצב הכלב נשמר; השעיה
     מחזירה לפני התזכורות — לולאת התזכורות לעולם לא יורה על מושעה.
   - maybeRemindPending: תקרה של 4 ניסיונות לאפיזודה, איפוס על שינוי סט.
   ============================================================================ */
import { describe, it, expect, vi, beforeEach } from "vitest";

const H = 60 * 60 * 1000;
const M = 60 * 1000;
const T0 = 1_700_000_000_000;

import {
  decideWatchdog,
  liveActivityFingerprint,
  runWatchdog,
  WATCHDOG_GRACE_MS,
} from "../lib/wa/watchdog.js";
import {
  maybeRemindPending,
  PENDING_REMIND_MS,
  PENDING_EPISODE_CAP,
} from "../lib/wa/reminders.js";

const gameLive = (over = {}) => ({
  players: [{ name: "אבי", buyin: 100, cashout: "" }],
  startedAt: T0,
  pendingApprovals: [],
  ...over,
});

describe("liveActivityFingerprint", () => {
  it("חותמות תזכורת ומונה אפיזודה לא נחשבים פעילות; שינוי ביט כן", () => {
    const a = gameLive();
    const b = gameLive({ pendingRemindedAt: 123, pendingRemindCount: 3, pendingEpisodeKey: "x" });
    expect(liveActivityFingerprint(b)).toBe(liveActivityFingerprint(a));
    const c = gameLive({ players: [{ name: "אבי", buyin: 150, cashout: "" }] });
    expect(liveActivityFingerprint(c)).not.toBe(liveActivityFingerprint(a));
  });
});

describe("decideWatchdog — מסע בזמן", () => {
  it("משחק צעיר: רק בסיס טביעה, בלי התראה", () => {
    const d = decideWatchdog({ live: gameLive(), watchdog: null, now: T0 + H });
    expect(d.action).toBe("state");
    expect(d.state.alertAt).toBeNull();
    expect(d.state.fingerprint).toBe(liveActivityFingerprint(gameLive()));
    expect(d.state.lastActivityAt).toBe(T0);
  });

  it("בגיל 6 שעות — התראה; החסד רץ מניסיון ההתראה", () => {
    const base = decideWatchdog({ live: gameLive(), watchdog: null, now: T0 + H }).state;
    const d = decideWatchdog({ live: gameLive(), watchdog: base, now: T0 + 6 * H });
    expect(d.action).toBe("alert");
    expect(d.state.alertAt).toBe(T0 + 6 * H);
    expect(d.state.alertCount).toBe(1);
  });

  it("בתוך החסד בלי פעילות — כלום; בתום 30 דקות — השעיה", () => {
    const alertAt = T0 + 6 * H;
    const wd = {
      fingerprint: liveActivityFingerprint(gameLive()),
      lastActivityAt: T0,
      alertAt,
      alertCount: 1,
    };
    expect(decideWatchdog({ live: gameLive(), watchdog: wd, now: alertAt + 29 * M }).action).toBe("none");
    expect(
      decideWatchdog({ live: gameLive(), watchdog: wd, now: alertAt + WATCHDOG_GRACE_MS }).action
    ).toBe("suspend");
  });

  it("פעילות בתוך החסד מבטלת השעיה; התראה חוזרת רק אחרי 30 דקות שקט", () => {
    const alertAt = T0 + 6 * H;
    const wd = {
      fingerprint: liveActivityFingerprint(gameLive()),
      lastActivityAt: T0,
      alertAt,
      alertCount: 1,
    };
    const activeLive = gameLive({ players: [{ name: "אבי", buyin: 200, cashout: "" }] });
    const actAt = alertAt + 10 * M;
    const d = decideWatchdog({ live: activeLive, watchdog: wd, now: actAt });
    expect(d.action).toBe("state");
    expect(d.state.alertAt).toBeNull();
    expect(d.state.lastActivityAt).toBe(actAt);
    /* 29 דקות שקט אחרי הפעילות — עדיין לא מתריעים שוב */
    expect(decideWatchdog({ live: activeLive, watchdog: d.state, now: actAt + 29 * M }).action).toBe("none");
    /* 30 דקות שקט — התראה שנייה, ואחריה חסד והשעיה */
    const d2 = decideWatchdog({ live: activeLive, watchdog: d.state, now: actAt + 30 * M });
    expect(d2.action).toBe("alert");
    expect(d2.state.alertCount).toBe(2);
  });

  it("אין משחק חי — מנקה מצב שרידי; בלי מצב — כלום", () => {
    const wd = { fingerprint: "x", lastActivityAt: 1, alertAt: null, alertCount: 0 };
    expect(decideWatchdog({ live: null, watchdog: wd, now: T0 }).action).toBe("clear");
    expect(decideWatchdog({ live: null, watchdog: null, now: T0 }).action).toBe("none");
    expect(decideWatchdog({ live: { players: [] }, watchdog: wd, now: T0 }).action).toBe("clear");
  });
});

/* --- runWatchdog מול CAS ממוקק --- */
const cas = vi.hoisted(() => ({ row: null, patches: [] }));
vi.mock("@/lib/groupCas", () => ({
  updateGroupCas: async (_sb, _id, build) => {
    const patch = await build(structuredClone(cas.row));
    if (!patch) return { ok: true, skipped: true };
    cas.patches.push(patch);
    cas.row = { ...cas.row, ...patch };
    return { ok: true, updatedAt: "t" };
  },
}));

describe("runWatchdog", () => {
  beforeEach(() => {
    cas.patches = [];
    cas.row = null;
  });
  const fakeSb = (rpcImpl) => ({ rpc: rpcImpl || (async () => ({ data: "snap-1", error: null })) });

  it("התראה שנכשלת (מכסה) עדיין שומרת alertAt — החסד נמדד מהניסיון", async () => {
    const row = { id: 7, live: gameLive(), config: { botOn: true }, data: {} };
    cas.row = row;
    const out = await runWatchdog({
      supabase: fakeSb(),
      row,
      now: T0 + 6 * H,
      sendAlert: async () => {
        throw new Error("Whapi send failed (402): quota");
      },
    });
    expect(out).toMatchObject({ action: "alert", sent: false });
    const cfgPatch = cas.patches.find((p) => p.config?.watchdog);
    expect(cfgPatch.config.watchdog.alertAt).toBe(T0 + 6 * H);
  });

  it("השעיה: צילום + כל הלייב עובר ל־suspendedLive, לייב null, בוט כבוי, מצב כלב נקי", async () => {
    const live = gameLive({
      pendingApprovals: [{ name: "דן", amount: 100, at: T0 + H }],
    });
    const row = {
      id: 7,
      live,
      data: { sessions: [] },
      config: {
        botOn: true,
        watchdog: {
          fingerprint: liveActivityFingerprint(live),
          lastActivityAt: T0,
          alertAt: T0 + 6 * H,
          alertCount: 1,
        },
      },
    };
    cas.row = row;
    const rpcCalls = [];
    const out = await runWatchdog({
      supabase: fakeSb(async (fn, args) => {
        rpcCalls.push({ fn, args });
        return { data: "snap-1", error: null };
      }),
      row,
      now: T0 + 6 * H + WATCHDOG_GRACE_MS,
      sendAlert: async () => {},
    });
    expect(out).toMatchObject({ action: "suspended", snapshotted: true });
    expect(rpcCalls).toEqual([
      { fn: "snapshot_group", args: { p_group_id: 7, p_reason: "watchdog-suspend" } },
    ]);
    const patch = cas.patches.find((p) => p.live === null);
    expect(patch).toBeTruthy();
    expect(patch.data.suspendedLive.players).toEqual(live.players);
    expect(patch.data.suspendedLive.pendingApprovals).toEqual(live.pendingApprovals);
    expect(patch.data.suspendedLive.suspendedAt).toBe(T0 + 6 * H + WATCHDOG_GRACE_MS);
    expect(patch.config.botOn).toBe(false);
    expect(patch.config.watchdog).toBeNull();
  });

  it("מרוץ: הלייב הטרי הוא משחק אחר — ההשעיה מתבטלת, שום כתיבה", async () => {
    const live = gameLive();
    const row = {
      id: 7,
      live,
      data: {},
      config: {
        botOn: true,
        watchdog: {
          fingerprint: liveActivityFingerprint(live),
          lastActivityAt: T0,
          alertAt: T0 + 6 * H,
          alertCount: 1,
        },
      },
    };
    /* ה־CAS קורא שורה שכבר התחלפה למשחק חדש */
    cas.row = { ...row, live: gameLive({ startedAt: T0 + 9 * H }) };
    const out = await runWatchdog({
      supabase: fakeSb(),
      row,
      now: T0 + 6 * H + WATCHDOG_GRACE_MS,
      sendAlert: async () => {},
    });
    expect(out.action).toBe("suspend-aborted");
    expect(cas.patches).toHaveLength(0);
  });
});

describe("maybeRemindPending — תקרת אפיזודה", () => {
  const T = T0;
  function applyCandidate(live, cand, now) {
    return {
      ...live,
      pendingEpisodeKey: cand.episode.key,
      pendingRemindCount: cand.episode.count,
      pendingRemindedAt: now,
      pendingDmRemindedAt: now,
    };
  }

  it("עד 4 ניסיונות לאפיזודה — ואז שקט; סט חדש או פעולת אישור מאפסים", () => {
    let live = {
      players: [{ name: "אבי", buyin: 100, cashout: "" }],
      pendingApprovals: [{ name: "דן", amount: 100, at: T }],
    };
    let now = T + PENDING_REMIND_MS;
    for (let i = 1; i <= PENDING_EPISODE_CAP; i++) {
      const cand = maybeRemindPending(live, now, { groupNudge: true });
      expect(cand, `ניסיון ${i}`).toBeTruthy();
      expect(cand.episode.count).toBe(i);
      live = applyCandidate(live, cand, now);
      now += PENDING_REMIND_MS;
    }
    /* הניסיון החמישי — שקט */
    expect(maybeRemindPending(live, now, { groupNudge: true })).toBeNull();

    /* סט חדש (ממתין נוסף) — אפיזודה חדשה, המונה מתאפס */
    const live2 = {
      ...live,
      pendingApprovals: [...live.pendingApprovals, { name: "אבי", amount: 50, at: now }],
    };
    const cand2 = maybeRemindPending(live2, now, { groupNudge: true });
    expect(cand2).toBeTruthy();
    expect(cand2.episode.count).toBe(1);

    /* פעולת אישור (ממתין ירד מהסט) — גם היא אפיזודה חדשה */
    const live3 = { ...live, pendingApprovals: [] };
    expect(maybeRemindPending(live3, now, { groupNudge: true })).toBeNull(); // אין ממתינים בכלל
    const live4 = {
      ...live,
      pendingApprovals: [{ name: "דן", amount: 100, at: T }, { name: "אבי", amount: 50, at: now }],
    };
    const afterApproval = { ...live4, pendingApprovals: [live4.pendingApprovals[1]] };
    const cand4 = maybeRemindPending(afterApproval, now + PENDING_REMIND_MS, { groupNudge: true });
    expect(cand4).toBeTruthy();
    expect(cand4.episode.count).toBe(1);
  });
});
