"use client";

/* ============================================================================
   סנכרון בזמן אמת.

   הבחירה כאן היא Broadcast ולא Postgres Changes, ובכוונה: Postgres Changes
   מכבד RLS, ולצופה אנונימי אין ולא תהיה גישה לטבלת groups. כדי שזה יעבוד היה
   צריך לפתוח את הטבלה לקריאה ציבורית — בדיוק מה שהסכימה נועדה למנוע.

   לכן מה שעובר בערוץ הוא ping בלבד, בלי נתונים. הצופה שמקבל אותו קורא מחדש
   דרך public_group(slug), אותה פונקציה מוגבלת שהוא כבר משתמש בה. גם אם מישהו
   ישדר ping מזויף, כל מה שיקרה זה קריאה מיותרת אחת.
   ============================================================================ */

import {
  isRealtimeReplayEnabled,
  groupChannelOptions,
  pingSendArgs,
  createReplayGate,
} from "./realtimeReplay";

const channelName = (slug) => `group:${slug}`;

/* אימוץ Realtime Replay (lib/realtimeReplay.js): כשהדגל כבוי — ברירת
   המחדל — הערוצים נוצרים בדיוק כמו היום (בלי ארגומנט config), הפינג נשלח
   בדיוק כמו היום (בלי persist) ואין שער ואין callback נוסף. כשהדגל דלוק
   הערוץ פרטי עם replay, הפינג נשמר לשחזור, וכל הודעה עוברת דרך שער
   השחזור: כפילויות נזרקות, מבול שחזור מתמזג לרענון אחד, וכל הצטרפות־מחדש
   יורה רענון־גיבוי מלא אחד (כיסוי לחלון שפג / מעבר למגבלת השחזור).
   ההפעלה בייצור חסומה במדיניות RLS שטרם הוחלה — ראו
   docs/realtime-replay-adoption.md. */
function channelFor(supabase, slug, enabled) {
  const opts = groupChannelOptions({ enabled });
  return opts ? supabase.channel(channelName(slug), opts) : supabase.channel(channelName(slug));
}

/** צד הבעלים: ערוץ ששולח ping אחרי כל כתיבה שנחתה במסד.
    onPing מאזין לפינגים שמגיעים מבחוץ (הבוט בוואטסאפ כותב דרך השרת ומשדר) —
    ההודעות של הערוץ עצמו לא חוזרות אליו, כך שאין הד לכתיבות מקומיות.
    חשוב שההאזנה תשב על אותו ערוץ: פתיחת ערוץ שני לאותו topic מפילה את
    ספריית ה-realtime. */
export function createBroadcaster(supabase, slug, onPing) {
  const enabled = isRealtimeReplayEnabled();
  const channel = channelFor(supabase, slug, enabled);
  const gate = enabled && typeof onPing === "function" ? createReplayGate() : null;
  /* בדלוק, מבול שחזור יכול עדיין למסור הודעה ל־handler אחרי dispose —
     הדגל מונע ממנה להפעיל רענון על קומפוננטה שכבר ירדה. */
  let disposed = false;
  if (typeof onPing === "function") {
    if (gate) {
      channel.on("broadcast", { event: "update" }, (msg) => {
        if (!disposed && gate.accept(msg)) onPing();
      });
    } else {
      channel.on("broadcast", { event: "update" }, () => onPing());
    }
  }
  let ready = false;

  channel.subscribe((status) => {
    ready = status === "SUBSCRIBED";
    if (gate && !disposed && status === "SUBSCRIBED" && gate.noteSubscribed()) onPing();
  });

  return {
    ping() {
      if (!ready) return;
      channel.send(pingSendArgs({ enabled }));
    },
    dispose() {
      disposed = true;
      supabase.removeChannel(channel);
    },
  };
}

/** צד הצופה: מאזין ל-ping ומחזיר פונקציית ניתוק. */
export function subscribeToGroup(supabase, slug, onPing) {
  const enabled = isRealtimeReplayEnabled();
  if (!enabled) {
    const channel = supabase
      .channel(channelName(slug))
      .on("broadcast", { event: "update" }, () => onPing())
      .subscribe();

    return () => supabase.removeChannel(channel);
  }

  const gate = createReplayGate();
  let disposed = false;
  const channel = channelFor(supabase, slug, true).on(
    "broadcast",
    { event: "update" },
    (msg) => {
      if (!disposed && gate.accept(msg)) onPing();
    }
  );
  channel.subscribe((status) => {
    if (!disposed && status === "SUBSCRIBED" && gate.noteSubscribed()) onPing();
  });

  return () => {
    disposed = true;
    supabase.removeChannel(channel);
  };
}

/** קריאה מחדש של התמונה הציבורית. אותה פונקציה שהשרת משתמש בה. */
export async function fetchSnapshot(supabase, slug) {
  const { data, error } = await supabase.rpc("public_group_v2", { p_slug: slug });
  if (error) {
    console.error("Refresh failed:", error.message);
    return null;
  }
  const row = Array.isArray(data) ? data[0] : data;
  return row ? { id: row.id, name: row.name, data: row.data, live: row.live, config: row.config, updatedAt: row.updated_at } : null;
}

/* ============================================================================
   נוכחות — מי צופה ממש עכשיו.

   Supabase Realtime מחזיק מצב נוכחות פר ערוץ: כל מי שמחובר "מסמן" את עצמו,
   וכשהוא סוגר את הדף או מאבד רשת הוא נעלם משם לבד. זה עדיף על טבלה עם
   heartbeat, כי אין מה לנקות ואין שורות שנשארות תקועות.
   ============================================================================ */

const presenceTopic = (slug) => `presence:${slug}`;

/** מצטרף לערוץ הנוכחות ומסמן את עצמו. מחזיר פונקציית עזיבה. */
export function joinPresence(supabase, slug, me, onChange) {
  const channel = supabase.channel(presenceTopic(slug), {
    config: { presence: { key: me.id } },
  });

  const emit = () => {
    const state = channel.presenceState();
    const list = Object.values(state)
      .map((entries) => entries[0])
      .filter(Boolean)
      .sort((a, b) => (a.since || 0) - (b.since || 0));
    onChange(list);
  };

  channel
    .on("presence", { event: "sync" }, emit)
    .on("presence", { event: "join" }, emit)
    .on("presence", { event: "leave" }, emit)
    .subscribe(async (status) => {
      if (status === "SUBSCRIBED") {
        await channel.track({ ...me, since: Date.now() });
      }
    });

  return () => supabase.removeChannel(channel);
}

/** צד הבעלים: מסתכל בלי לסמן את עצמו כצופה. */
export function watchPresence(supabase, slug, onChange) {
  const channel = supabase.channel(presenceTopic(slug));
  const emit = () => {
    const state = channel.presenceState();
    onChange(
      Object.values(state)
        .map((entries) => entries[0])
        .filter(Boolean)
        .sort((a, b) => (a.since || 0) - (b.since || 0))
    );
  };
  channel
    .on("presence", { event: "sync" }, emit)
    .on("presence", { event: "join" }, emit)
    .on("presence", { event: "leave" }, emit)
    .subscribe();
  return () => supabase.removeChannel(channel);
}

/* מזהה מכשיר קריא — נשמר בתוך רשומת הטאב הראשונה (שדה d) ולא בעמודה
   נפרדת, כדי לא לדרוש שינוי סכימה. מספיק בשביל "מהטלפון או מהמחשב". */
function deviceLabel() {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent || "";
  const os = /iPhone|iPad|iPod/.test(ua) ? "iPhone"
    : /Android/.test(ua) ? "Android"
    : /Windows/.test(ua) ? "מחשב"
    : /Macintosh/.test(ua) ? "Mac"
    : "מכשיר אחר";
  const browser = /Edg/i.test(ua) ? "Edge"
    : /OPR|Opera/i.test(ua) ? "Opera"
    : /CriOS|Chrome/i.test(ua) ? "Chrome"
    : /FxiOS|Firefox/i.test(ua) ? "Firefox"
    : /Safari/i.test(ua) ? "Safari"
    : "";
  const standalone =
    window.matchMedia?.("(display-mode: standalone)")?.matches || window.navigator.standalone;
  return `${os}${browser ? ` · ${browser}` : ""}${standalone ? " · מהאפליקציה" : ""}`;
}

/** רושם כניסה ביומן ומחזיר את מזהה השורה, כדי שאפשר יהיה לעדכן אותה בהמשך
    (יציאה, טאבים). נכשל בשקט — צפייה חשובה יותר מרישום. */
export async function logView(supabase, groupId, user) {
  try {
    const { data, error } = await supabase
      .from("group_views")
      .insert({
        group_id: groupId,
        user_id: user.id,
        email: user.email ?? null,
        name: user.user_metadata?.full_name ?? user.user_metadata?.name ?? null,
        tabs: [{ tab: "table", at: new Date().toISOString(), d: deviceLabel() }],
      })
      .select("id")
      .single();
    if (error) throw error;
    return data?.id ?? null;
  } catch (e) {
    console.warn("view log failed:", e.message);
    return null;
  }
}

/** תוצאת ה־RPC של הקבוצה האחרונה שנצפתה, עם הבחנה בין "אין צפיות" לכשל
    (פריט 1.4): { ok: true, group } כשיש תשובה חיובית מהשרת (group הוא
    { slug, name } או null כשאין צפיות), ו־{ ok: false, error } כשהקריאה
    נכשלה. ההבחנה קריטית לנחיתת השורש: על כשל אסור להסיק "אין קבוצה"
    וליצור קבוצת־זבל — רק תשובה חיובית של "אין צפיות" מתירה יצירה. */
export async function fetchLastViewedGroupResult(supabase) {
  try {
    const { data, error } = await supabase.rpc("my_last_viewed_group");
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    return { ok: true, group: row?.slug ? { slug: row.slug, name: row.name ?? null } : null };
  } catch (e) {
    console.warn("last viewed group failed:", e.message);
    return { ok: false, error: e };
  }
}

/** הקבוצה האחרונה שהמשתמש המחובר צפה בה (לפי יומן הצפיות, בצד השרת).
    משמש את נחיתת השורש: מי שצופה בקבוצה אבל לא בעלים של אף אחת מנותב
    למשטח הצפייה שלה במקום לקבל קבוצה חדשה וריקה. נכשל בשקט ומחזיר
    null — קוראים שצריכים להבחין בין כשל ל"אין צפיות" משתמשים
    ב־fetchLastViewedGroupResult. */
export async function fetchLastViewedGroup(supabase) {
  const res = await fetchLastViewedGroupResult(supabase);
  return res.ok ? res.group : null;
}

/* ============================================================================
   מעקב ביקור חי.

   השורה שנפתחה ב-logView ממשיכה להתעדכן כל עוד הדף פתוח:
     - כל מעבר טאב מצטרף לרשימת tabs עם חותמת זמן
     - left_at מתעדכן בכל פעולה, בדופק קבוע, וכשהדף נסגר או עובר לרקע
   כך "מתי יצא" הוא בפועל "מתי נראה לאחרונה" — אמין גם כשהדפדפן נסגר בלי
   להיפרד יפה, בדיוק המקרה הנפוץ בטלפון.
   ============================================================================ */
const HEARTBEAT_MS = 60000;

export function trackVisit(supabase, viewId) {
  if (!viewId) return { onTab: () => {}, stop: () => {} };

  // הרשומה הראשונה משכפלת את מה שנכתב ב-logView (כולל המכשיר), כי כל
  // עדכון tabs מחליף את המערך כולו — בלעדיה המכשיר היה נמחק בעדכון הראשון
  const tabs = [{ tab: "table", at: new Date().toISOString(), d: deviceLabel() }];
  let dirty = false;

  const push = async () => {
    const patch = { left_at: new Date().toISOString() };
    if (dirty) {
      patch.tabs = tabs;
      dirty = false;
    }
    try {
      await supabase.from("group_views").update(patch).eq("id", viewId);
    } catch (e) {
      console.warn("visit update failed:", e.message);
    }
  };

  const timer = setInterval(() => {
    if (document.visibilityState === "visible") push();
  }, HEARTBEAT_MS);

  const onHide = () => {
    if (document.visibilityState === "hidden") push();
  };
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("pagehide", push);

  return {
    onTab(tab) {
      tabs.push({ tab, at: new Date().toISOString() });
      dirty = true;
      push();
    },
    stop() {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", push);
      push();
    },
  };
}
