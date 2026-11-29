import { store, flushStore } from "../store";
import { reportBeacon } from "../diagReport.js";
import { CPS, DEFAULT_BUYIN } from "../report.js";

export const CONFIG_KEY = "poker:config";
export const LIVE_KEY = "poker:live"; // משחק פעיל — נשמר אוטומטית כדי שלא ילך לאיבוד
export const DB_KEY = "poker:db";

/* קונפיגורציה: cache במשתנה מודול, נטען פעם אחת, listeners.
   ברירות־המחדל של השער והכניסה הן הקבועים האחדים מ־report.js
   (גל 4, ממצאים 13–14): ההגדרה כאן היא שכבת ה"הגדרות" של שרשרת
   הלייב ← הגדרות ← ברירת־מחדל, לא ערך קשיח נוסף. */
const DEFAULT_CONFIG = {
  chipsPerShekel: CPS,
  defaultBuyin: DEFAULT_BUYIN,
  botOn: false, // הבוט בוואטסאפ מגיב רק כשהדגל דלוק; נדלק אוטומטית עם פתיחת משחק
  botHealth: null, // סטטוס ערוץ Whapi מהשרת (lib/wa/healthServer) — הלקוח רק מציג, לא כותב
  /* צופים ב-/g/slug רואים גם היסטוריה; false = רק משחק חי + הזמנה */
  shareHistory: true,
};

let _configCache = { ...DEFAULT_CONFIG };
const _configListeners = new Set();

export const getConfig = () => _configCache; // קריאה סינכרונית

export const onConfig = (fn) => {
  _configListeners.add(fn);
  return () => _configListeners.delete(fn);
};

export async function loadConfig() {
  const raw = await store.get(CONFIG_KEY);
  if (raw) {
    try {
      _configCache = {
        ...DEFAULT_CONFIG,
        ...JSON.parse(raw),
      };
    } catch {}
  }
  _configListeners.forEach((f) => f(_configCache));
}

export async function setConfig(patch) {
  _configCache = {
    ..._configCache,
    ...patch,
  };
  _configListeners.forEach((f) => f(_configCache));
  await store.set(CONFIG_KEY, JSON.stringify(_configCache));
  // מתג הבוט קריטי — דוחפים מיד לשרת במקום לחכות ל-debounce
  // (כתיבה דחויה עלולה להתפספס אם הדף נסגר/הושהה, ואז האפליקציה מראה
  // "פעיל" אבל הבוט בשרת כבוי ולא מגיב).
  // דוחפים בכל כתיבה מפורשת של botOn — לא סומכים על המטמון המקומי.
  if ("botOn" in patch) {
    /* גל Whapi 2 (חיזוק שרשרת ההדלקה): שטיפה שנכשלה או החזירה false
       השאירה פעם ערב שלם בלי בוט ובשקט — האפליקציה הציגה "פעיל" אבל
       בשרת הבוט נשאר כבוי. מעכשיו כשל כזה נרשם כמשואת diag ייעודית
       (config-boton-flush-fail), ונתיב ה־diag שולח עליה מייל התראה
       דרך alertMail. הכתיבה עצמה נשארת ב-pending ותנסה שוב בטעינה
       הבאה, כמו עד היום. */
    try {
      const flushed = await flushStore();
      if (flushed === false) {
        reportBeacon("config-boton-flush-fail", `botOn=${patch.botOn} flush returned false`);
      }
    } catch (e) {
      reportBeacon("config-boton-flush-fail", `botOn=${patch.botOn} flush threw: ${e?.message || e}`);
    }
  }
}
