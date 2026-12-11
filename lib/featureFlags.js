/* ============================================================================
   דגלי ConfigCat — צד שרת בלבד (גל A5).

   כרגע יש דגל אחד בלבד: מתג־הכיבוי של בוט הוואטסאפ,
   whatsapp-bot-kill-switch (מוצר kupa-poker, סביבת Production, Main Config).

   המתג הוא שכבה נוספת מעל config.botOn הקיים, לא תחליף לו:
     · דגל כבוי / לא קיים / מפתח חסר / SDK נכשל → ההתנהגות זהה בדיוק
       להיום: רק botOn קובע (fail-open למצב הקיים).
     · דגל דלוק → הבוט מושתק באותם שערים שבהם botOn משתיק, באותה
       סמנטיקת שקט מוחלט (בלי תשובה, בלי שליחה, בלי כתיבה).

   הלקוח נוצר פעם אחת (singleton) עם AutoPoll כל 60 שניות; ה־SDK שומר
   את הקונפיג האחרון במטמון מקומי בזיכרון (ברירת המחדל של ה־SDK), כך
   שקריאת דגל לא יוצאת לרשת בכל בקשה, וכשל רשת רגעי לא משנה התנהגות —
   getValueAsync מחזיר את ברירת המחדל (false) כשאין ערך זמין.
   ============================================================================ */

import { getClient, PollingMode } from "@configcat/sdk";
import { envValue } from "@/lib/env";

/** שם הדגל ב־ConfigCat: דלוק (true) = הבוט מושתק מיד, מעל botOn. */
export const WHATSAPP_BOT_KILL_SWITCH_FLAG = "whatsapp-bot-kill-switch";

let client = null;
let clientSdkKey = null;
/* תפר לבדיקות בלבד: מחליף את קריאת ה־SDK האמיתית. */
let injectedGetter = null;

function getOrCreateClient(sdkKey) {
  if (client && clientSdkKey === sdkKey) return client;
  if (client) {
    try {
      client.dispose();
    } catch {
      /* לקוח ישן שלא נסגר — לא חוסם יצירת חדש */
    }
    client = null;
    clientSdkKey = null;
  }
  client = getClient(sdkKey, PollingMode.AutoPoll, {
    pollIntervalSeconds: 60,
  });
  clientSdkKey = sdkKey;
  return client;
}

/**
 * האם מתג־הכיבוי של בוט הוואטסאפ דלוק ב־ConfigCat.
 * לא זורק לעולם: כל כשל (מפתח חסר, SDK, רשת, דגל לא קיים) מחזיר false —
 * כלומר "לא מושתק", וההתנהגות נשארת בדיוק כפי שהייתה לפני הגל.
 */
export async function isWhatsAppBotKilled() {
  try {
    if (injectedGetter) {
      return Boolean(await injectedGetter(WHATSAPP_BOT_KILL_SWITCH_FLAG));
    }
    const sdkKey = envValue("CONFIGCAT_SDK_KEY");
    if (!sdkKey) return false;
    const c = getOrCreateClient(sdkKey);
    if (!c) return false;
    const value = await c.getValueAsync(WHATSAPP_BOT_KILL_SWITCH_FLAG, false);
    return value === true;
  } catch {
    return false;
  }
}

/** botOn האפקטיבי: דלוק בהגדרות וגם מתג־הכיבוי כבוי. טהור וסינכרוני. */
export function effectiveBotOn(config, killSwitchOn) {
  return Boolean(config?.botOn) && !killSwitchOn;
}

/**
 * האם הבוט אפקטיבית דולק עבור השורה הזו: botOn דולק ומתג־הכיבוי כבוי.
 * כשה־botOn כבוי מלכתחילה אין קריאת ConfigCat בכלל (קצר־מעגל) — אפס
 * שינוי התנהגות ואפס עלות. השערים משתמשים בזה בדיוק במקום שבו בדקו
 * עד היום את config.botOn.
 */
export async function isBotEffectivelyOn(config) {
  if (!config?.botOn) return false;
  return !(await isWhatsAppBotKilled());
}

/* ---- תפרי בדיקות (לא לשימוש בקוד ייצור) ---- */

/** מחליף את קריאת הדגל בפונקציה מזויפת; null מחזיר ל־SDK האמיתי. */
export function __setFlagGetterForTests(getter) {
  injectedGetter = getter;
}

/** מאפס לקוח + הזרקה, כדי שבדיקה הבאה תתחיל נקי. */
export function __resetFeatureFlagsForTests() {
  injectedGetter = null;
  if (client) {
    try {
      client.dispose();
    } catch {
      /* ignore */
    }
  }
  client = null;
  clientSdkKey = null;
}
