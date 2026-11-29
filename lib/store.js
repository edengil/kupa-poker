/* ============================================================================
   שכבת האחסון.

   האפליקציה המקורית קראה וכתבה דרך אובייקט `store` עם שתי מתודות בלבד:
       await store.get(key)          -> string | null
       await store.set(key, value)   -> boolean

   הצורה הזאת נשמרת כאן במדויק, כך שקוד האפליקציה לא משתנה. מה שמתחלף זו רק
   המימוש שמאחוריה: במקום localStorage — שורה אחת ב-Supabase.
   ============================================================================ */

import { adoptRemoteLiveOnFlush, seedLiveDecision } from "./liveMerge.js";
import { mergeGroupDataOnFlush } from "./dataMerge.js";
import { casWriteGroup } from "./groupCas.js";
import { reportBeacon } from "./diagReport.js";

export const DB_KEY = "poker:db";
export const CONFIG_KEY = "poker:config";
export const LIVE_KEY = "poker:live";

// מיפוי בין מפתחות האפליקציה לעמודות בטבלה
const COLUMN = {
  [DB_KEY]: "data",
  [CONFIG_KEY]: "config",
  [LIVE_KEY]: "live",
};

/* --------------------------------------------------------------------------
   מימוש ריק כברירת מחדל, עד שדף מגדיר מימוש אמיתי.
   -------------------------------------------------------------------------- */
let impl = {
  get: async () => null,
  set: async () => false,
};

export const store = {
  get: (key) => impl.get(key),
  set: (key, value) => impl.set(key, value),
};

export function configureStore(next) {
  impl = next;
}

/* --------------------------------------------------------------------------
   אימוץ מרוחק שקט: כשרענון רקע מנחית נתוני שרת במטמון החנות (מיזוג ב־flush,
   זריעת לייב אחרי checkLive, אימות רקע ב־get) — המפרסם מודיע לפי מפתח,
   ורכיב שמחזיק את הערך במצב מקומי מאמץ את הערך החדש במקום, בלי הרכבה
   מחדש של העץ (בלי הבהוב, בלי איבוד גלילה/טיוטות/גיליונות פתוחים).
   כתיבות מקומיות לא מפרסמות: הן כבר זורמות למצב דרך הקומיט של המשתמש.
   הרישום חי ברמת המודול, בלי תלות במימוש החנות הנוכחי (בעלים/צופה/תצוגה).
   -------------------------------------------------------------------------- */
const keyListeners = new Map(); // key -> Set<fn>

export function subscribeStoreKey(key, fn) {
  let set = keyListeners.get(key);
  if (!set) {
    set = new Set();
    keyListeners.set(key, set);
  }
  set.add(fn);
  return () => {
    set.delete(fn);
    if (!set.size) keyListeners.delete(key);
  };
}

export function publishStoreKey(key) {
  const set = keyListeners.get(key);
  if (!set) return;
  for (const fn of [...set]) {
    try {
      fn(key);
    } catch {}
  }
}

/* --------------------------------------------------------------------------
   מצב קריאה בלבד: הנתונים נטענים מראש לזיכרון, כתיבה פשוט לא קורה.
   -------------------------------------------------------------------------- */
export function makeReadOnlyStore(snapshot) {
  const cache = {
    [DB_KEY]: snapshot?.data ? JSON.stringify(snapshot.data) : null,
    [CONFIG_KEY]: snapshot?.config ? JSON.stringify(snapshot.config) : null,
    [LIVE_KEY]: null,
  };
  return {
    get: async (key) => cache[key] ?? null,
    set: async () => false,
  };
}

/* -------------------------- מטמון מקומי לדפדפן --------------------------
   העתק אחרון של הנתונים נשמר ב-localStorage כדי שהאפליקציה תעלה מיידית,
   בלי לחכות לרשת. הרשת עדיין נבדקת ברקע — ואם משהו השתנה, onStale מודיע
   לדף לרענן. גישה של stale-while-revalidate בקטן. */
const lsKey = (groupId, column) => `poker:cache:${groupId}:${column}`;
const pendingKey = (groupId) => `poker:pending:${groupId}`;

function lsGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function lsSet(key, value) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {}
}

function readPersistedPending(groupId) {
  try {
    const raw = lsGet(pendingKey(groupId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writePersistedPending(groupId, pending) {
  const keys = Object.keys(pending);
  if (!keys.length) lsSet(pendingKey(groupId), null);
  else lsSet(pendingKey(groupId), JSON.stringify(pending));
}

export function clearLocalCache() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && (k.startsWith("poker:cache:") || k.startsWith("poker:pending:"))) {
        localStorage.removeItem(k);
      }
    }
  } catch {}
}

/* ניסוי H: שטיפת pending ששוחזרה ב־boot נדחית — חלון הפתיחה צריך להיות שקט. */
const BOOT_PENDING_FLUSH_MS = 30000;

/* --------------------------------------------------------------------------
   מצב בעלים: קורא מהשורה, וכותב אליה בחזרה.

   הכתיבה עוברת debounce כי האפליקציה שומרת את כל ה-DB כבלוב אחד בכל פעולה,
   ובמשחק חי זה יכול לקרות כמה פעמים ברצף. אין טעם לשלוח כל אחת מהן לשרת.
   flushStore() מרוקן את התור מיידית — שימושי לפני יציאה מהדף.
   onFlush נקרא אחרי שהכתיבה נחתה עם ה-patch שנכתב, ומשמש לשליחת ping לצופים.
   onStale(key) נקרא כשקריאת רקע גילתה שהמטמון המקומי לא עדכני — חוץ מאימות
   ה־boot של מפתח ה־DB, שמאמץ את נתוני השרת בשקט (ניסוי H, ראו ב־get).
   -------------------------------------------------------------------------- */
export function makeSupabaseStore(supabase, groupId, { debounceMs = 700, onFlush, onStale, onStatus } = {}) {
  const cache = {};
  const pending = { ...readPersistedPending(groupId) };
  let timer = null;
  let inFlight = Promise.resolve();
  let writing = {};
  /* ניסוי H: מפתחות שכבר נטענו פעם אחת בחיי החנות הזו. ה־get הראשון של מפתח
     הוא טעינת ה־boot שלו; אימות־רקע מאוחר יותר אפשרי רק אחרי forget() מפורש
     (עדכון חיצוני שכבר זוהה), ושם התנהגות ה־onStale הישנה נשארת במלואה. */
  const bootedKeys = new Set();

  const KEY_BY_COLUMN = Object.fromEntries(
    Object.entries(COLUMN).map(([key, column]) => [column, key])
  );

  /* משחזרים לתצוגה כתיבות שלא הספיקו לעלות לשרת לפני רענון/ניתוק. */
  for (const [column, value] of Object.entries(pending)) {
    const key = KEY_BY_COLUMN[column];
    if (!key) continue;
    cache[key] = value == null ? "" : JSON.stringify(value);
    lsSet(lsKey(groupId, column), value == null ? null : cache[key]);
  }
  if (Object.keys(pending).length) {
    onStatus?.("pending");
    /* משואת אבחון (fix/diag-capture): כתיבות ממתינות ששוחזרו מהדיסק */
    reportBeacon("store-pending-flush", `restored: ${Object.keys(pending).join(",")}`);
    /* ניסוי H: פעם זה רץ 400ms אחרי ה־boot — SELECT מיזוג + UPDATE + onFlush
       בתוך חלון הפתיחה, חלק מפרץ הפעילות שחשוד בהריגת תהליך ה־WebContent
       באייפון. נדחה ל־30 שניות; עריכת משתמש מקדימה אותו כרגיל דרך set(),
       ויציאה מהדף מרוקנת מיד דרך flushStore(). */
    timer = setTimeout(flush, BOOT_PENDING_FLUSH_MS);
  }

  // Keep requests on disk until the server acknowledges them, including during pagehide.
  const persistPending = () => writePersistedPending(groupId, { ...writing, ...pending });

  async function writePending() {
    let patch = { ...pending };
    writing = patch;
    for (const k of Object.keys(pending)) delete pending[k];
    persistPending();
    if (Object.keys(patch).length === 0) return true;
    onStatus?.("saving");
    try {
      /* כתיבה עם הגנת גרסה (ממצא ביקורת 9): קוראים את השורה עם updated_at,
         ממזגים מול הטרי, וכותבים דרך write_group_cas — הכתיבה נוחתת רק אם
         השורה לא זזה מאז הקריאה. בהתנגשות קוראים וממזגים מחדש מול הטרי
         ומנסים שוב (עד 3 ניסיונות); התנגשות מתמשכת = כשל כתיבה רגיל
         (ה־pending חוזר לתור כמו בכל כשל). */
      const MAX_ATTEMPTS = 3;
      let adoptedRemoteLive = false;
      let adoptedRemoteData = false;
      let writtenPatch = null;
      for (let attempt = 1; attempt <= MAX_ATTEMPTS && !writtenPatch; attempt++) {
        const { data: row, error: readError } = await supabase
          .from("groups")
          .select("data, config, live, updated_at")
          .eq("id", groupId)
          .single();
        if (readError) throw new Error(readError.message);

        const mergedPatch = { ...patch };
        adoptedRemoteLive = false;
        adoptedRemoteData = false;

        /* שומר תחייה (גל Whapi 2, סבב תיקוני שער): הלייב המקומי הוא
           בדיוק המשחק שהשרת השעה (startedAt זהה ל־data.suspendedLive,
           והלייב המרוחק כבר null) — כתיבתו חזרה הייתה מחיה משחק
           שהושעה שרתית. לא כותבים את הלייב; מנקים אותו גם מהמטמון
           המקומי ומפרסמים את המפתח, כדי שהמסך יאמץ את המצב המושעה
           (אימוץ של לייב ריק = resetLiveState) במקום להילחם בשרת.
           חריג (סבב תיקוני שער 2): אם ה־flush עצמו צורך את ההשעיה —
           ה־data של ה־patch נושא suspendedLive: null מפורש (מפתח קיים,
           ערך null) בעוד בשורה המרוחקת החריץ עדיין תפוס — זהו נתיב
           ההמשך/סגירה של resumeSuspended: הלייב המשוחזר (עם ה־startedAt
           המקורי, בנתיב הסגירה) וה־data שמנקה את החריץ נוחתים באותו
           flush. חסימת הלייב שם הייתה מוחקת את המשחק פעמיים (הלייב לא
           נכתב + החריץ כן נמחק בכתיבת ה־data). הכותב היחיד של
           suspendedLive: null בקוד הוא resumeSuspended, לכן החריג בטוח;
           לייב ישן לבדו, או עם data שלא נוגע ב־suspendedLive — עדיין נחסם. */
        const flushConsumesSuspension =
          mergedPatch.data != null &&
          typeof mergedPatch.data === "object" &&
          Object.prototype.hasOwnProperty.call(mergedPatch.data, "suspendedLive") &&
          mergedPatch.data.suspendedLive === null &&
          Boolean(row?.data?.suspendedLive);
        if (
          !flushConsumesSuspension &&
          "live" in mergedPatch &&
          mergedPatch.live != null &&
          typeof mergedPatch.live === "object" &&
          row?.live == null &&
          row?.data?.suspendedLive &&
          Number(row.data.suspendedLive.startedAt) === Number(mergedPatch.live.startedAt)
        ) {
          delete mergedPatch.live;
          cache[LIVE_KEY] = "";
          lsSet(lsKey(groupId, "live"), null);
          publishStoreKey(LIVE_KEY);
          if (Object.keys(mergedPatch).length === 0) {
            writtenPatch = mergedPatch;
            break;
          }
        }

        /* לפני כתיבת לייב — ממזגים עם השרת. אם הבוט כבר רשם יציאות/applied,
           ממזגים במקום לדרוס (debounce מקומי / מעבר לרקע היו מוחקים ג'יטונים).
           adoptedRemoteLive = צריך remount: המטמון עודכן אבל React עדיין ריק ביצא. */
        if ("live" in mergedPatch && mergedPatch.live != null && typeof mergedPatch.live === "object" && row?.live) {
          const { live, adopted } = adoptRemoteLiveOnFlush(mergedPatch.live, row.live);
          if (adopted) {
            mergedPatch.live = live;
            cache[LIVE_KEY] = JSON.stringify(mergedPatch.live);
            lsSet(lsKey(groupId, "live"), cache[LIVE_KEY]);
            adoptedRemoteLive = true;
          }
        }

        /* data = בלוב מלא. מטמון ישן + סימון שולם היה דורס ערבים חדשים בשרת.
           לפני כתיבה — מאחדים sessions עם השרת (לא מוחקים id שקיים רק שם),
           וסימוני התשלום מתמזגים ברמת מפה בתוך mergeGroupDataOnFlush. */
        if ("data" in mergedPatch && mergedPatch.data != null && typeof mergedPatch.data === "object" && row?.data && typeof row.data === "object") {
          const merged = mergeGroupDataOnFlush(mergedPatch.data, row.data);
          mergedPatch.data = merged.data;
          if (merged.adopted) {
            adoptedRemoteData = true;
            console.warn(
              "[store] rescued sessions from server on flush:",
              merged.rescuedIds.join(", ")
            );
          }
          cache[DB_KEY] = JSON.stringify(mergedPatch.data);
          lsSet(lsKey(groupId, "data"), cache[DB_KEY]);
        }

        /* config: מפתחות שרת שנוספו מאז הטעינה (חותמות ריצות, botHealth)
           לא נמחקים בגלל צילום מקומי ישן — מיזוג רדוד, המקומי גובר. */
        if ("config" in mergedPatch && mergedPatch.config != null && typeof mergedPatch.config === "object" && row?.config && typeof row.config === "object") {
          mergedPatch.config = { ...row.config, ...mergedPatch.config };
        }

        const res = await casWriteGroup(supabase, groupId, row?.updated_at ?? null, mergedPatch);
        if (res.ok) writtenPatch = mergedPatch;
        /* conflict — הלולאה קוראת וממזגת מחדש מול השורה שזזה */
      }
      if (!writtenPatch) throw new Error("write conflict: group row kept changing");
      patch = writtenPatch;
      writing = {};
      persistPending();
      onStatus?.(Object.keys(pending).length ? "pending" : "saved");
      /* משואת אבחון: נשארו כתיבות ממתינות גם אחרי flush */
      if (Object.keys(pending).length) {
        reportBeacon("store-pending-flush", `remaining: ${Object.keys(pending).join(",")}`);
      }
      if (typeof onFlush === "function") {
        onFlush(patch, { adoptedRemoteLive, adoptedRemoteData });
      }
      return true;
    } catch (error) {
      /* שומרים לניסיון חוזר — בלי לדרוס עריכות שנכנסו בזמן ההמתנה לשרת. */
      for (const [column, value] of Object.entries(patch)) {
        if (!(column in pending)) pending[column] = value;
      }
      writing = {};
      persistPending();
      /* משואת אבחון: כתיבה לשרת נכשלה והוחזרה לתור הממתין */
      reportBeacon("store-pending-flush", `write-failed: ${Object.keys(patch).join(",")}`);
      console.error("Supabase write failed:", error.message);
      onStatus?.("error");
      return false;
    }
  }

  function flush() {
    // Include the read/merge in the queue: a slow older request must never overwrite a newer one.
    inFlight = inFlight.then(writePending, writePending);
    return inFlight;
  }

  async function fetchColumn(key, column) {
    const { data, error } = await supabase
      .from("groups")
      .select(column)
      .eq("id", groupId)
      .single();
    if (error) {
      console.error("Supabase read failed:", error.message);
      return undefined;
    }
    const value = data?.[column];
    return value == null ? null : JSON.stringify(value);
  }

  return {
    async get(key) {
      const column = COLUMN[key];
      if (!column) return null;

      const isBootLoad = !bootedKeys.has(key);
      bootedKeys.add(key);

      // יש כתיבה ממתינה / ערך בזיכרון — מקור האמת הוא מה שעל המסך.
      // בלי זה, remount באמצע סגירה היה טוען מהשרת גרסה ישנה ודורס את העריכה.
      if (key in cache) return cache[key];

      // מטמון מקומי (כולל לייב): מציגים מיד, ומאמתים ברקע כשיש רשת.
      const local = lsGet(lsKey(groupId, column));
      if (local != null) {
        /* משואת אבחון: נטען מהמטמון המקומי, אימות מול השרת ברקע */
        reportBeacon("store-cache-hit", key);
        cache[key] = local;
        fetchColumn(key, column).then((fresh) => {
          if (fresh === undefined || fresh === local) return;
          if (cache[key] !== local || column in pending) return;
          cache[key] = fresh;
          lsSet(lsKey(groupId, column), fresh);
          /* משואת אבחון: הערך המקומי היה מיושן והוחלף מהשרת */
          reportBeacon("store-stale", key);
          /* ניסוי H: באימות ה־boot של ה־DB מאמצים את נתוני השרת בשקט — בלי
             onStale, כלומר בלי forget ובלי remount כפוי בפתיחה. אם נתוני
             השרת זזו מאז הביקור האחרון (כתיבות רקע/לילה), ההתנהגות הישנה
             פתחה בשרשרת forget+remount בתוך חלון הפתיחה — חשוד ראשי
             לקריסת האייפון. אבל כן מפרסמים את המפתח: רכיב שכבר מורכב עם
             העותק המקומי הישן מאמץ את הטרי במקום, בלי הרכבה מחדש — בלי
             הפרסום הנתון הטרי נשאר רק במטמון והמסך מציג ישן (האימוץ
             במקום החליף את ה־remount שהיה נושא אותו פעם). אימותים
             מאוחרים (אחרי forget) — onStale כרגיל. */
          if (key === DB_KEY && isBootLoad) {
            publishStoreKey(key);
            return;
          }
          if (typeof onStale === "function") onStale(key);
        });
        return local;
      }

      /* משואת אבחון: אין מטמון מקומי — טעינה מלאה מהשרת */
      reportBeacon("store-cache-miss", key);
      const fresh = await fetchColumn(key, column);
      if (fresh === undefined && key === DB_KEY) throw new Error("לא ניתן לטעון את ההיסטוריה. בדוק את החיבור ונסה שוב.");
      if (fresh === undefined) return null;
      cache[key] = fresh;
      lsSet(lsKey(groupId, column), fresh);
      return fresh;
    },

    async set(key, value) {
      const column = COLUMN[key];
      if (!column) return false;

      // ערך ריק פירושו ניקוי. האפליקציה שולחת "" כשמשחק חי מסתיים, וקודם
      // JSON.parse היה זורק כאן והכתיבה פשוט לא קרתה — כך שמשחק שנגמר נשאר
      // תקוע במסד והצופים המשיכו לראות אותו.
      if (value === "" || value == null) {
        pending[column] = null;
      } else {
        try {
          pending[column] = JSON.parse(value);
        } catch {
          return false;
        }
      }

      cache[key] = value;
      lsSet(lsKey(groupId, column), value === "" ? null : value);
      persistPending();
      onStatus?.("pending");

      clearTimeout(timer);
      // לייב נשמר מהר יותר — מצמצם את החלון שבו רענון חיצוני יכול לדרוס עריכה
      const delay = key === LIVE_KEY ? 250 : debounceMs;
      timer = setTimeout(flush, delay);
      return true;
    },

    /** מוחק ערך מהמטמון בזיכרון — כדי שהקריאה הבאה תבוא מהרשת (אחרי עדכון מהבוט).
        כתיבה ממתינה לאותה עמודה לעולם לא נמחקת כאן (רגרסיית B2/C8): פינג חיצוני
        שחישב "השרת זז" היה זורק סימון תשלום שעוד לא נכתב, בשקט ובלי ניסיון חוזר.
        ה־pending נשמר — הוא עולה ב־flush הבא (או מיד, אם הקורא שטף קודם),
        וכל עוד 'pending' קיים, אימות־הרקע של get() לא דורס את המטמון בערך שרת.
        רק המטמון בזיכרון נמחק; ניקוי מפורש של ממתין הוא באחריות הקורא
        (למשל seedLive לנתיב הלייב, שמנהל את pending.live בעצמו). */
    forget(key) {
      delete cache[key];
    },

    /** תמונת לייב נוכחית מהתור/מטמון — למיזוג לפני remount אחרי עדכון מהבוט. */
    snapshotLive() {
      if (Object.prototype.hasOwnProperty.call(pending, "live")) {
        return pending.live;
      }
      if (LIVE_KEY in cache) {
        const raw = cache[LIVE_KEY];
        if (raw == null || raw === "") return null;
        try {
          return JSON.parse(raw);
        } catch {
          return null;
        }
      }
      return undefined;
    },

    /** מזין את מטמון הלייב בלי לסמן כתיבה — אחרי מיזוג עם השרת.
        פריט 1.2 (מרוץ seedLive): הזריעה נושאת מיזוג שחושב ממה שהשרת החזיר
        קודם; עריכה מקומית שנכנסה ל־pending בזמן שהמיזוג/CAS עוד היה בדרך
        אסור שתידרס — זריעה עיוורת הייתה מחליפה את המטמון במרוחק הישן
        ומוחקת את הממתין, והעריכה הייתה נעלמת בשקט. ההכרעה ב־seedLiveDecision:
        ממתין חדש מהנזרע (או ממתין־מחיקה) מנצח — לא נוגעים במטמון/בממתין
        ומפעילים flush כדי שהמנצח באמת ייכתב; אחרת הזריעה כרגיל, כולל
        ניקוי הממתין הישן/שווה־החותמת שהמרוחק מחליף. */
    seedLive(value) {
      let remote = value ?? null;
      if (typeof remote === "string") {
        try {
          remote = JSON.parse(remote);
        } catch {
          remote = null;
        }
      }
      if (Object.prototype.hasOwnProperty.call(pending, "live")) {
        if (seedLiveDecision(pending.live, remote) === "keep-pending") {
          void flush();
          return;
        }
      }
      if (value == null) {
        cache[LIVE_KEY] = null;
        lsSet(lsKey(groupId, "live"), null);
        delete pending.live;
        persistPending();
        return;
      }
      cache[LIVE_KEY] = typeof value === "string" ? value : JSON.stringify(value);
      lsSet(lsKey(groupId, "live"), cache[LIVE_KEY]);
      delete pending.live;
      persistPending();
    },

    hasPending() {
      return Object.keys(pending).length > 0;
    },

    async flush() {
      clearTimeout(timer);
      return flush();
    },
  };
}

export async function flushStore() {
  if (typeof impl.flush === "function") return impl.flush();
  return true;
}

/** מנקה מפתח מהמטמון בזיכרון (למשל לפני remount אחרי עדכון מהבוט). */
export function forgetStoreKey(key) {
  if (typeof impl.forget === "function") impl.forget(key);
}

/** תמונת לייב מהתור/מטמון, או undefined אם אין. */
export function snapshotStoreLive() {
  if (typeof impl.snapshotLive === "function") return impl.snapshotLive();
  return undefined;
}

/** מזין מטמון לייב אחרי מיזוג עם השרת — ומפרסם: לייב חדש מהשרת נחת במטמון,
    וטאב הלייב מאמץ אותו למצב במקום (בלי הרכבה מחדש של העץ). */
export function seedStoreLive(value) {
  if (typeof impl.seedLive === "function") impl.seedLive(value);
  publishStoreKey(LIVE_KEY);
}
