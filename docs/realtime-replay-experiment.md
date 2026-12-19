# פריט 4 — ניסוי Supabase Realtime Replay (ענף experiment/realtime-replay)

תאריך: 19.12.2026 · בסיס: main 26b7d3c · פרויקט Supabase: aejtvdwrwirlpgbeoteq (לא נגעו בו)

## 1. שימושי Realtime בקוד היום (קריאת עומק)

| מקום | מה יש היום |
|---|---|
| `lib/realtime.js` `createBroadcaster` | ערוץ **ציבורי** `group:<slug>`, Broadcast אירוע `update`, payload `{at}` בלבד — פינג חסר־נתונים. הבעלים גם מאזין על אותו ערוץ (פינג מהבוט → `checkLive`) |
| `lib/realtime.js` `subscribeToGroup` | צד הצופה: אותו ערוץ ציבורי, פינג → `refresh()` = קריאת snapshot מלאה דרך RPC `public_group_v2` |
| `lib/supabaseAdmin.ts` `pingViewers` | צד השרת (webhook וואטסאפ `app/api/whatsapp/route.js`, `rsvp-confirm`): POST ל־`/realtime/v1/api/broadcast` עם topic `group:<slug>` — בלי `private` ובלי `persist` |
| `lib/realtime.js` `joinPresence`/`watchPresence` | ערוצי Presence נפרדים `presence:<slug>` (ציבוריים) — מי צופה עכשיו |
| Postgres Changes | **לא בשימוש בשום מקום** (בכוונה — RLS על `groups`, ראו כותרת `lib/realtime.js`) |
| בוט הוואטסאפ | **אינו לקוח Realtime כלל** — webhook שרת שכותב למסד וקורא ל־`pingViewers`. Replay לא נוגע בו ישירות |

### הגנות קיימות מפני נתק (קריטי להערכת התועלת)

- צופה (`PublicApp.jsx`): סקר `refresh` כל **12 שניות** כשהדף גלוי + רענון מיידי ב־`visibilitychange` לחזרה לגלוי.
- בעלים (`OwnerApp.jsx`): סקר `checkLive` כל **12 שניות** כשהדף גלוי + ב־`visibilitychange` וב־`focus`.
- הפינג אידמפוטנטי: ה־handler מתעלם מה־payload וקורא את **המצב המלא העדכני** מהמסד. פינג שהוחמץ לא מאבד מידע — הוא רק מעכב עדכון עד הפינג הבא או הסקר הבא (≤12 שניות בדף גלוי, ומיידית בחזרה לרקע→גלוי).

## 2. היכולת הרשמית (Supabase, GA 11.12.2026)

מקורות: supabase.com/blog/realtime-replay-generally-available, supabase.com/changelog/realtime-replay-ga, מדריך Broadcast הרשמי.

- שליחה עם `persist: true` (או `persist: { ttl }`, 1–259,200 שניות) שומרת את ההודעה בטבלת `realtime.messages`; שמירה ברירת־מחדל 72 שעות.
- לקוח מצטרף עם `config: { private: true, broadcast: { replay: { since: <ms>, limit } } }` ומקבל את שהחמיץ באותו handler, עם `meta.replayed === true`. ‏limit: ברירת מחדל 25, מקסימום 100.
- **רק ערוצי Broadcast פרטיים.** Presence ו־Postgres Changes אינם מכוסים.
- חובה מדיניות RLS על `realtime.messages`: ‏insert עם `extension in ('broadcast','persistence')` לשליחה+שמירה, ו־select להצטרפות+שחזור, מסוננות לפי `realtime.topic()`.
- `persist` דורש supabase-js ≥ 2.119.0. בריפו: `^2.119.2` ב־package.json ו־**2.119.2 נעול** ב־package-lock (realtime-js 2.119.2; ה־typings שלו כוללים `broadcast.replay` ו־`meta.replayed` — אומת מקומית). **תאימות גרסה: מלאה, אין צורך בשדרוג.**
- בלי עלות נוספת; זמין בכל פרויקט.

## 3. מה נבנה בניסוי (מאחורי דגל כבוי)

- `lib/realtimeReplay.js` (חדש): דגל `NEXT_PUBLIC_REALTIME_REPLAY` (לקוח) / `REALTIME_REPLAY` (שרת), בוני config/persist/גוף־REST טהורים.
- `lib/realtime.js`: `createBroadcaster`/`subscribeToGroup` — כשהדגל כבוי נוצר ערוץ בדיוק כמו היום (בלי ארגומנט config) והפינג נשלח בדיוק כמו היום; כשהוא דלוק — ערוץ פרטי עם `replay: { since: now-1h, limit: 25 }` ופינג עם `persist: true`.
- `lib/supabaseAdmin.ts`: `pingViewers` — כבוי: גוף זהה; דלוק: `private: true, persist: true` לכל הודעה.
- ערוצי Presence לא שונו (Replay לא מכסה אותם ממילא).

## 4. מדידה — סימולציית נתק/חיבור־מחדש (`test/realtimeReplay.test.js`)

שרת Realtime מזויף בזיכרון המממש את החוזה הרשמי; הלקוחות הם הקוד האמיתי של הריפו.

| תרחיש | תוצאה |
|---|---|
| דגל כבוי, 3 פינגים בזמן נתק, חיבור־מחדש | **0/3 הושלמו**, 0 נשמרו — זהה למצב היום |
| דגל דלוק, 3 פינגים בזמן נתק, חיבור־מחדש | **3/3 הושלמו**, 3 נשמרו |
| דגל דלוק, 30 פינגים בחלון + 1 מחוץ לחלון (שעתיים) | **25 הושלמו** (מגבלת limit), הישן לא הושלם — כמצופה |
| צורות כבוי מול היום | config/ping/REST — זהות מלאה בבדיקות יחידה |

**מה לא נמדד:** התנהגות הפרויקט החי. אימות חי דורש קודם את מדיניות ה־RLS בסעיף 5 — שינוי בפרויקט חי, שלא בוצע לפי הוראת המשימה. גם צורת ה־`persist` ב־batch REST (`pingViewers`) לא אומתה מול שרת אמיתי; היא מתועדת כהשערה לפי התיעוד הרשמי וטעונה אימות בניסוי ההמשך.

## 5. מה נדרש כדי להפעיל בייצור (לא בוצע — צעדים נדרשים)

1. **SQL בפרויקט Supabase (שינוי צד־שרת, דורש אישור נפרד):** מדיניות על `realtime.messages` ל־`authenticated` עם סינון topic מחמיר, למשל `realtime.topic() like 'group:%'` — insert עם `extension in ('broadcast','persistence')` ו־select. ⚠️ לא להשתמש ב־`using (true)` בלי סינון topic: כל משתמש מחובר יוכל להצטרף לכל ערוץ פרטי ולשחזר את היסטורייתו (דפוס פגיעות מתועד, patchlabs PL-045). כאן הנזק מוגבל כי הפינג חסר־נתונים והנתונים עצמם נגישים ממילא לפי slug ציבורי — אבל הסינון עדיין נדרש.
2. אימות חי מבוקר: שני לקוחות בדיקה על קבוצת טסט, נתק יזום, וידוא `meta.replayed`, וידוא שערוץ **ציבורי ישן וערוץ פרטי לא מתערבבים** (הודעה ציבורית לא מגיעה לערוץ פרטי ולהיפך — מעבר הדגל חייב להיות מתואם בין כל הלקוחות והשרת בו־זמנית, אחרת פינגים מפסיקים להגיע).
3. הדלקת דגלים מתואמת: `NEXT_PUBLIC_REALTIME_REPLAY=1` (בילד לקוח) + `REALTIME_REPLAY=1` (שרת) באותו חלון פריסה.
4. החלטה על Presence: נשאר ציבורי כמו היום (ערוץ נפרד) — אין צורך לגעת בו.

## 6. המלצה: לחכות / לא לאמץ כעת

- **התועלת שולית בארכיטקטורה הנוכחית:** הפינג חסר־נתונים וה־handler קורא מצב מלא מהמסד; סקר 12 שניות + רענון בחזרה לגלוי כבר סוגרים את חור הנתק. Replay יחסוך לכל היותר ~12 שניות של מיושנות בדף גלוי שה־WebSocket שלו מת בלי שהדף הוסתר — תרחיש צר, בלי תלונת משתמש מתועדת עליו.
- **העלות והסיכון ממשיים:** מעבר ערוץ ציבורי→פרטי + RLS על `realtime.messages` + הדלקה מתואמת לקוח/שרת; טעות תיאום אחת משתיקה את כל הפינגים החיים (הסקר יישאר גיבוי, אבל הלייב יתדרדר).
- **מתי כן לשקול מחדש:** אם הפינג יתחיל לשאת נתונים (לא רק "משהו השתנה"), אם יתווסף פיד אירועים שבו סדר/השלמה חשובים, או אם תימדד בפועל תלונת "המסך לא התעדכן" שלא מוסברת על־ידי הסקר. אז התשתית בענף הזה מוכנה: דגל + חיווט + בדיקות, ונשאר רק סעיף 5.
