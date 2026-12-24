/* ============================================================================
   אימוץ Supabase Realtime Replay (ענף feat/realtime-replay-adoption).
   מבוסס על הניסוי בענף experiment/realtime-replay (docs/realtime-replay-experiment.md)
   ומרחיב אותו בשער שחזור (createReplayGate) שמממש את חוזה האימוץ:
   מיזוג בלי כפילויות, בלי שבירת סדר, ונפילה חיננית לרענון מלא.

   רקע: Replay (GA, 11.12.2026) שומר הודעות Broadcast שנשלחו עם persist
   בטבלת realtime.messages ומשדר אותן שוב ללקוח שמצטרף/מתחבר־מחדש לערוץ
   פרטי עם config.broadcast.replay. מגבלות רשמיות:
     · ערוצים פרטיים בלבד (private: true) + מדיניות RLS על realtime.messages
       — המדיניות היא שינוי צד־שרת שטרם בוצע; ראו את הממצא הנפרד ב־
       docs/realtime-replay-adoption.md. בלעדיה ההפעלה בייצור חסומה.
     · עד 100 הודעות לכל הצטרפות (ברירת מחדל 25)
     · שמירה עד 72 שעות (persist: { ttl } בשניות, 1..259200)
     · persist דורש supabase-js >= 2.119.0 (בריפו מותקן 2.119.2 — תקין)
     · Presence ו־Postgres Changes אינם מכוסים — Broadcast בלבד
     · הודעה משוחזרת מגיעה לאותו handler עם meta.replayed === true

   הדגל כבוי כברירת מחדל: NEXT_PUBLIC_REALTIME_REPLAY=1 בצד הלקוח (ומשתנה
   השרת REALTIME_REPLAY=1 ב־pingViewers) מדליק. כשהדגל כבוי כל פונקציה כאן
   מחזירה בדיוק את ההתנהגות של היום — ערוץ ציבורי בלי config, שליחה בלי
   persist, גוף REST בלי private/persist — ואסור שיהיה שום הבדל אחר.
   ההדלקה חייבת להיות מתואמת (לקוח+שרת באותו חלון פריסה) ורק אחרי שמדיניות
   ה־RLS הוחלה — אחרת הצטרפות לערוץ הפרטי נכשלת וכל הפינגים החיים משתתקים
   (הסקר של 12 השניות נשאר גיבוי, אבל הלייב מת).
   ============================================================================ */

/** חלון השחזור: שעה אחורה מהצטרפות הערוץ. הפינג חסר־נתונים ומפעיל קריאה
    מלאה מהמסד, כך שחלון ארוך יותר רק מייצר שחזורים כפולים בלי מידע נוסף —
    והשער מסנן אותם ממילא. נתק ארוך מהחלון מכוסה ברענון־הגיבוי של השער. */
export const REPLAY_WINDOW_MS = 60 * 60 * 1000;

/** מספר הודעות מרבי לשחזור בהצטרפות אחת — המקסימום הרשמי. בניסוי עמד על
    25 (ברירת המחדל) מחשש למבול רענונים; באימוץ השער ממזג כל מבול שחזור
    לרענון אחד, כך שהעלות נעלמה והכיסוי המרבי עדיף. מה שמעבר למגבלה —
    מכוסה ברענון־הגיבוי המלא בהצטרפות־מחדש. */
export const REPLAY_LIMIT = 100;

/** האם האימוץ דלוק. נקרא מהסביבה אבל ניתן להזרקה בבדיקות. */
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
 * (ההפעלה חסומה במדיניות RLS שטרם הוחלה) — ראו docs/realtime-replay-adoption.md.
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

/* ============================================================================
   שער השחזור — מיזוג הודעות משוחזרות למצב, בלי כפילויות ובלי שבירת סדר.

   למה בכלל צריך שער: ה־replay בהצטרפות־מחדש משדר את כל ההודעות שבחלון,
   כולל כאלה שכבר התקבלו חי לפני הנתק (ה־since נקבע ביצירת הערוץ, לא בנתק).
   בלי סינון, כל חיבור־מחדש היה מפעיל מבול רענונים כפולים.

   החוזה:
     · כפילות מדויקת (אותו payload.at שכבר עובד) — נזרקת. ה־at הוא חותמת
       השליחה של השולח; שני פינגים שונים עם אותו at הם התנגשות שעון של
       מילישנייה בין שולחים — נדירה, וגם אז הפינג הראשון כבר מפעיל קריאת
       מצב מלא שמכסה את השינוי של השני (והסקר מכסה את השארית).
     · מבול שחזור (replayed) — רק הראשון מפעיל רענון; כל השאר נבלעים. זה
       תקין כי הרענון קורא את המצב המלא העדכני מהמסד, לא את תוכן הפינג —
       כלומר ה"מיזוג" הוא תמיד למצב האחרון, וסדר ההודעות לא יכול להישבר.
     · הודעה חיה מאפסת את תפס־המבול, כך שמבול שחזור מאוחר יותר יוכל שוב
       להפעיל רענון אחד.
     · noteSubscribed: ההצטרפות הראשונה לא מפעילה כלום (ה־boot כבר קורא
       מצב); כל הצטרפות־מחדש מפעילה רענון־גיבוי מלא אחד — זה הכיסוי
       לחלון שפג, ליותר מ־REPLAY_LIMIT הודעות חסרות, ולכל מקרה שבו השחזור
       לא מסר כלום. הרענון אידמפוטנטי, כך שהכפילות מול מבול השחזור עולה
       לכל היותר שתי קריאות נוספות לחיבור־מחדש (השנייה רק אם מסירת
       השחזור מתפצלת סביב סטטוס ה־SUBSCRIBED והתפס מתאפס ביניהן).
     · הזיכרון חסום (capacity): ה־at הוותיק ביותר נפלט כשהקבוצה מתמלאת,
       ופינג ישן שיגיע שוב אחרי הפליטה יתקבל מחדש — חסם מיושנות מוגבל
       ומכוסה בסקר, תמורת זיכרון קבוע זעיר.
   ============================================================================ */
export function createReplayGate({ capacity = 256 } = {}) {
  const seen = new Set();
  let replayFired = false;
  let subscribedOnce = false;
  return {
    /** true = ההודעה צריכה להפעיל את handler הרענון; false = לבלוע. */
    accept(msg) {
      const at = msg?.payload?.at;
      if (typeof at === "number" && Number.isFinite(at)) {
        if (seen.has(at)) return false;
        seen.add(at);
        if (seen.size > capacity) seen.delete(seen.values().next().value);
      }
      if (isReplayedMessage(msg)) {
        if (replayFired) return false;
        replayFired = true;
        return true;
      }
      replayFired = false;
      return true;
    },
    /** להזין בכל סטטוס SUBSCRIBED של הערוץ. true = לירות רענון־גיבוי מלא. */
    noteSubscribed() {
      replayFired = false;
      if (!subscribedOnce) {
        subscribedOnce = true;
        return false;
      }
      return true;
    },
  };
}
