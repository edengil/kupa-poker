# פריט 6 — סגירת כפילות הניטור: Sentry מול Honeybadger

ניתוח מעומק־הקוד (main ‏26b7d3c), ההמלצה, ומה בוצע על ענף
`chore/monitoring-dedup`. ההסרה עצמה **לא** בוצעה — היא ממתינה
להחלטת עדן (ראו «מה נשאר להכרעה»).

## טבלת כיסוי השוואתית (לפי הקוד, לא לפי שיווק)

| יכולת | Sentry | Honeybadger | הערות מהקוד |
|---|---|---|---|
| `reportError` שרת (כל אתרי ה־catch) | ✅ `lib/sentryReport.js` (פריט #40) | ✅ `lib/honeybadger.js` | `lib/monitor.js` יורה לשניהם fire-and-forget + מייל + webhook |
| שגיאות בקשה של Next (`onRequestError`) | ✅ `instrumentation.js` | ❌ | כיסוי ייחודי ל־Sentry |
| שגיאת שורש בלקוח (`global-error.jsx`) | ✅ `captureException` | ❌ | כיסוי ייחודי ל־Sentry |
| לכידת דפדפן אוטומטית (window.onerror / unhandledrejection) | ✅ init ב־`instrumentation-client.js` | ✅ `lib/honeybadgerClient.js` + `HoneybadgerInit` | כפילות מלאה |
| אתחול edge | ✅ `sentry.edge.config.js` | ❌ | |
| Source maps בבנייה | ✅ `withSentryConfig` (רק עם `SENTRY_AUTH_TOKEN`) | ❌ | |
| Check-ins / dead man's switch | ❌ (קיים מוצר Crons, לא מחווט) | ✅ `cron-daily` + `wa-reminders` | **כיסוי ייחודי וקריטי ל־Honeybadger** — `lib/honeybadgerCheckin.js`, פינג HTTP פשוט בסיום מוצלח |
| Supabase Log Drain | ✅ מוגדר כיעד (צעד דשבורד פתוח) | ❌ | הסרה של Sentry מבטלת את הצעד הפתוח |
| מנקה פרטיות | היה נפרד (635 שורות) | היה נפרד (681 שורות) | **אוחד בפריט זה** ל־`lib/privacyScrub.js` |
| משתני סביבה | `NEXT_PUBLIC_SENTRY_DSN` (+ ‏`SENTRY_AUTH_TOKEN/ORG/PROJECT` לבנייה) | `HONEYBADGER_API_KEY`, `NEXT_PUBLIC_HONEYBADGER_API_KEY`, 2 מזהי check-in | |
| תלות | `@sentry/nextjs` | `@honeybadger-io/js` | |

עובדות כפילות שנמדדו בקוד:

- שני המנקים חלקו 17 פונקציות פנימיות; 9 זהות בייטית ו־8 שהתפצלו
  בעריכות־תגובה (הערות/שברי התנהגות). כל תיקון הפרטיות בהיסטוריה
  (Issues #42/#44, ‏PR #43) נכתב פעמיים — «in both scrubbers».
- ההתפצלויות ההתנהגותיות האמיתיות שהיו בין המנקים: תבניות טלפון
  (Sentry: בינלאומי כללי; ‏Honeybadger: ישראלי מדויק + NANP), בדיקת
  פרמטר־fragment (query-param מול key), ומגן מקטע־נתיב אחרי `/g/`.
  באיחוד נבחר תמיד הצד המחמיר (איחוד התבניות).
- עותק שלישי של לוגיקת ניקוי־Error חי ב־`lib/sentryReport.js`
  (זהה ל־`sanitizeHbError`) — אוחד גם הוא ל־`scrubErrorCopy` בליבה.
- `lib/diagSanitize.js` (50 שורות) הוא מנקה שלישי קטן לערוץ ה־diag
  הפנימי (`/api/diag` → `diag_events`), לא שירות ניטור חיצוני — מחוץ
  להיקף הפריט, מסומן כמועמד לאיחוד עתידי.

## ההמלצה

**שלב 1 (בוצע בענף זה): שני השירותים נשארים, מנקה פרטיות אחד.**
זהו החלק החד־משמעי והבטוח: אפס אובדן כיסוי, והסיכון שהוכח בפועל
(דליפה מצד אחד של הכפילות) נסגר מהשורש.

**שלב 2 (להחלטת עדן): שירות ראשי אחד — Sentry; הסרת Honeybadger
מותנית בהגירת ה־check-ins ל־Sentry Crons קודם.** נימוקים:

- **כיסוי:** ל־Sentry כיסוי רחב יותר בפועל (בקשות Next, ‏global-error,
  ‏edge, ‏source maps, ‏Log Drain). ל־Honeybadger יתרון יחיד — אבל
  קריטי: ה־check-ins.
- **Check-ins פעילים:** `cron-daily` ו־`wa-reminders` הם שעון־המת
  של הבוט (הלקח המקורי: הבוט מת שבועיים בלי שאיש ידע). הפינג הוא
  HTTP פשוט ל־`api.honeybadger.io/v1/check_in/<id>` — **הסרת ה־SDK
  של Honeybadger לא הורגת את ה־check-ins**, אבל סגירת החשבון כן.
  לכן סדר הפעולות היחיד הבטוח: (1) חיווט `Sentry.captureCheckIn`
  בשני הנתיבים + הגדרת שני מוניטורים בדשבורד Sentry; (2) אימות חי
  של מחזור פינגים מלא; (3) רק אז הסרת Honeybadger.
- **עלות/מכסות:** שני שירותים = שתי מכסות אירועים על אותם אירועים
  בדיוק (כל `reportError` נספר כפול). מספרים מדויקים תלויים בדרגות
  החשבון — לא ניתנים לאימות מהקוד; לאמת בדשבורדים לפני ההכרעה.
- **סיכון דליפה:** אחרי שלב 1 הסיכון מהכפילות סגור; שירות שני הוא
  עדיין משטח יציאת־נתונים שני (אותו payload מנוקה, שני יעדים).
- **מה יאבד בהסרת כל אחד:** הסרת Honeybadger בלי הגירה = עיוורון
  מוחלט לקרונים (אין התראה כשהבוט לא רץ). הסרת Sentry = אובדן
  `onRequestError`, ‏global-error, ‏source maps, וה־Log Drain הפתוח.

## מה בוצע בענף

- `lib/privacyScrub.js` חדש (656 שורות): הליבה המשותפת — צינור
  הטקסט המלא (כולל ניקוי URL מובנה ומעבר `SENSITIVE_QUERY_RE` של
  Sentry, כעת גם במסלול Honeybadger), איחוד תבניות הטלפון,
  `scrubValueWithOptions` (ההבדלים היחידים בין המסלולים הם פרמטרים:
  עומק 8/6, ‏Error־כערך, מעקב מעגלים), ו־`scrubErrorCopy`.
- `lib/sentryScrub.js`: 635 → 56 שורות (מתאם; אותו API בייטית +
  ההשמטות המבניות של אירוע Sentry).
- `lib/honeybadgerSanitize.js`: 681 → 146 שורות (מתאם; אותו API +
  טיפול במבנה ה־notice השטוח ושרשרת ה־cause).
- `lib/sentryReport.js`: ה־`scrubError` הפרטי הוחלף ב־`scrubErrorCopy`.
- `test/privacyScrub-shared.test.js`: 5 טסטים שמוכיחים שאותם שדות
  רגישים מסוננים זהה בשני המסלולים (16 מחרוזות תקיפה + payload מקונן
  + רשימת מפתחות), כולל אי־דליפה של 15 סודות מדומים בכל מסלול.
- `docs/log-diagnosis.md`: תוקנה שורת ה־Sentry המיושנת (טענה ש־
  `reportError` לא מגיע ל־Sentry — שגוי מאז פריט #40) ונוספה שורת
  המנקה המשותף.

שום שינוי ב: `lib/monitor.js` (ה־fan-out נשאר), חיווטי האתחול,
`lib/honeybadgerCheckin.js` וה־check-ins, משתני סביבה, תלויות.

## מה נשאר להכרעת עדן

1. **הסרת Honeybadger** — רק אחרי הגירת check-ins ל־Sentry Crons
   ואימות חי. הדיף המתוכנן (לא בוצע): מחיקת `lib/honeybadger.js`,
   `lib/honeybadgerClient.js`, `components/HoneybadgerInit.jsx` +
   הרכבתו מ־`app/layout.jsx`, הסרת שורת ה־fan-out מ־`lib/monitor.js`,
   הסרת `@honeybadger-io/js` מ־`package.json`, הסרת 4 משתני
   `HONEYBADGER_*` מ־`lib/env.js` ומ־`.env.local.example`, הסרת
   `api.honeybadger.io` מה־CSP ב־`next.config.mjs`, ומחיקת/התאמת
   טסטי `honeybadger*.test.js`. ‏`lib/honeybadgerCheckin.js` נשאר עד
   שהמוניטורים ב־Sentry מאומתים חיים.
2. חלופה: **הסרת Sentry** במקום — לא מומלצת (אובדן כיסוי רחב יותר +
   ביטול צעד ה־Log Drain הפתוח).
3. חלופה: **להשאיר את שניהם** אחרי שלב 1 — לגיטימי: הכפילות היקרה
   (המנקים) נסגרה; נשארת רק כפילות היעדים והמכסות.
