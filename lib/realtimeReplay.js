/* ============================================================================
   ניסוי מבוקר (ענף experiment/realtime-replay בלבד): Supabase Realtime Replay.

   רקע: Replay (GA, 11.12.2026) שומר הודעות Broadcast שנשלחו עם persist
   בטבלת realtime.messages ומשדר אותן שוב ללקוח שמצטרף/מתחבר־מחדש לערוץ
   פרטי עם config.broadcast.replay. מגבלות רשמיות:
     · ערוצים פרטיים בלבד (private: true) + מדיניות RLS על realtime.messages
     · עד 100 הודעות לכל הצטרפות (ברירת מחדל 25)
     · שמירה עד 72 שעות (persist: { ttl } בשניות, 1..259200)
     · persist דורש supabase-js >= 2.119.0 (בריפו מותקן 2.119.2 — תקין)
     · Presence ו־Postgres Changes אינם מכוסים — Broadcast בלבד
     · הודעה משוחזרת מגיעה לאותו handler עם meta.replayed === true

   הדגל כבוי כברירת מחדל: NEXT_PUBLIC_REALTIME_REPLAY=1 בצד הלקוח (וערוץ
   השרת REALTIME_REPLAY=1 ב־pingViewers) מדליק. כשהדגל כבוי כל פונקציה כאן
   מחזירה בדיוק את ההתנהגות של היום — ערוץ ציבורי בלי config, שליחה בלי
   persist, גוף REST בלי private/persist — ואסור שיהיה שום הבדל אחר.
   ============================================================================ */

/** חלון השחזור: שעה אחורה. הפינג חסר־נתונים ומפעיל קריאה מלאה מהמסד,
    כך שחלון ארוך יותר רק מייצר פינגים כפולים בלי מידע נוסף. */
export const REPLAY_WINDOW_MS = 60 * 60 * 1000;

/** מספר הודעות מרבי לשחזור בהצטרפות אחת (ברירת המחדל הרשמית). */
export const REPLAY_LIMIT = 25;

/** האם הניסוי דלוק. נקרא מהסביבה אבל ניתן להזרקה בבדיקות. */
export function isRealtimeReplayEnabled(envValue) {
  const raw =
    envValue !== undefined
      ? envValue
      : typeof process !== "undefined"
        ? process.env.NEXT_PUBLIC_REALTIME_REPLAY
        : undefined;
  return raw === "1" || raw === "true";
}

/**
 * config ל־supabase.channel() עבור ערוץ ה־ping.
 * כבוי → undefined (הקריאה זהה לזו של היום, בלי ארגומנט שני בכלל).
 * דלוק → ערוץ פרטי עם replay מאז `since`.
 */
export function groupChannelOptions({ enabled, now = Date.now() } = {}) {
  if (!enabled) return undefined;
  return {
    config: {
      private: true,
      broadcast: {
        replay: { since: now - REPLAY_WINDOW_MS, limit: REPLAY_LIMIT },
      },
    },
  };
}

/**
 * ארגומנטי channel.send() של פינג.
 * כבוי → בדיוק האובייקט של היום. דלוק → אותו אובייקט + persist: true.
 */
export function pingSendArgs({ enabled, at = Date.now() } = {}) {
  const args = { type: "broadcast", event: "update", payload: { at } };
  if (enabled) args.persist = true;
  return args;
}

/** האם הודעה שהגיעה ל־handler היא שחזור (ולא שידור חי). */
export function isReplayedMessage(msg) {
  return Boolean(msg?.meta?.replayed);
}

/**
 * @param {{ slug: string, at?: number, enabled?: boolean }} opts
 * גוף הבקשה של pingViewers (REST broadcast) בצד השרת.
 * כבוי → בדיוק הגוף של היום. דלוק → כל הודעה עם private: true + persist: true.
 * שים לב: הצורה המדויקת של persist ב־batch REST לא אומתה מול הפרויקט החי
 * (אסור לשנות/לבדוק על החי במסגרת הניסוי) — ראו docs/realtime-replay-experiment.md.
 */
export function pingViewersBody({ slug, at = Date.now(), enabled = false } = {}) {
  const message = { topic: `group:${slug}`, event: "update", payload: { at } };
  if (enabled) {
    message.private = true;
    message.persist = true;
  }
  return { messages: [message] };
}

/** האם הדגל דלוק בצד השרת (משתנה נפרד, בלי NEXT_PUBLIC_). */
export function isRealtimeReplayEnabledServer(envValue) {
  const raw =
    envValue !== undefined
      ? envValue
      : typeof process !== "undefined"
        ? process.env.REALTIME_REPLAY
        : undefined;
  return raw === "1" || raw === "true";
}
