# אבחון תקלות בלוגים — קופת פוקר (פריט B5, 15.12.2026)

מסמך עבודה אחד לשלושה דברים: (א) נוהל אבחון קצר לתקלת בוט, שמחבר את
הכלים שכבר חיים בייצור; (ב) הגדרות מדויקות של מבטים שמורים ב־Supabase
Logs; (ג) צעדי הדשבורד המדויקים שנשארים לביצוע ידני. ההפעלה עצמה היא
צעד דשבורד — כל מה שכאן מוכן כך שהביצוע בדשבורד ייקח דקות.

## מפת הכלים הקיימים (מה כבר חי בייצור, ואיפה מחפשים בו)

| כלי | מה נכנס אליו | איפה בריפו |
|---|---|---|
| Honeybadger — שגיאות | כל `reportError(err, where)` בצד שרת: הודעה + `where` כ־tag | `lib/monitor.js` → `lib/honeybadger.js` (מושער ב־`HONEYBADGER_API_KEY`) |
| Honeybadger — check-ins | פינג סיום־הצלחה בלבד. `cron-daily`: רק כשהריצה המלאה הצליחה (אף רץ לא נכשל). `wa-reminders`: בכל יציאה עם `ok:true`, כולל «אין קבוצה»/«הבוט כבוי» | `lib/honeybadgerCheckin.js`; מזהים: `HONEYBADGER_CHECKIN_CRON_DAILY`, `HONEYBADGER_CHECKIN_WA_REMINDERS` |
| Sentry | שגיאות בקשה של Next ‏(`onRequestError`) + שגיאות שורש בלקוח (`global-error`) + כל `reportError` בצד שרת (פריט #40 — אותו fan-out כמו Honeybadger, דרך `lib/sentryReport.js`) + לכידת דפדפן של ה־SDK. מקבל גם את ה־Log Drain של Supabase (צעד דשבורד פתוח) | `instrumentation.js`, `lib/sentryOptions.js` (מושער ב־`NEXT_PUBLIC_SENTRY_DSN`) |
| מנקה פרטיות | **מנקה אחד משותף לשני השירותים** (פריט 6): כל דיווח יוצא עובר את אותה מדיניות ניקוי לפני שהוא עוזב את המערכת | `lib/privacyScrub.js`; מתאמים: `lib/sentryScrub.js`, `lib/honeybadgerSanitize.js` |
| מייל התראה | כל `reportError` שולח גם מייל (עם cooldown) ל־edengil94@gmail.com | `lib/monitor.js` → `lib/alertMail.js` |
| לוגי Vercel | כל `console.error`: שורת `🚨 kupa-poker · <where>: …` של `reportError`, ושורות `DIAG::…` של נתיב האבחון | Vercel Dashboard → הפרויקט → Logs |
| `GET /api/health?secret=<ADMIN_SECRET>` | תמונת מצב אחת: משתני סביבה קיימים/חסרים, Whapi חי (`ok`, סטטוס, מספר מחובר), webhook רשום ב־Whapi, `botOn`, `botHealth` (כשל שליחה אחרון), מכסות Whapi. חלקי Whapi ממטמון 5 דקות — `&live=1` מכריח טרי | `app/api/health/route.js` |
| `public.diag_events` (מסד) | דיווחי לקוח מ־`/api/diag` + אירועי שרת: `wa-send-fail` (כשל שליחת Whapi, עם `where` וקוד סיווג), `wa-channel-recovered`, `wa-late-gate`. גיזום אוטומטי מעל 90 יום בריצת `cron-daily` | `app/api/diag/route.js`, `lib/wa/healthServer.js`, מיגרציה `202610300006_wave4_diag_events.sql` |
| Supabase Unified Logs | **רק שכבת המסד**: בקשות API Gateway/PostgREST למסד, שגיאות והצהרות Postgres, ופעילות pg_cron/pg_net. ראו אזהרה למטה | Supabase Dashboard → Logs |
| טבלאות `cron` / `net` (מסד) | הראיה החותכת לריצות pg_cron: `cron.job_run_details` ו־`net._http_response` | SQL Editor (מקור Database) |

> **אזהרת ארכיטקטורה — הדבר הכי חשוב במסמך:** האפליקציה רצה על
> **Vercel**, לא על Supabase Edge Functions. לכן לוגי האפליקציה
> (`console.error`, ‏`reportError`, ‏`DIAG::`) **אינם** מופיעים ב־Supabase
> Logs — הם בלוגי Vercel. ‏Supabase Logs רואים רק את מה שהמסד ראה:
> בקשות PostgREST שהאפליקציה ביצעה (ב־service_role), שגיאות Postgres,
> וריצות pg_cron. אבחון מלא = שני החלונות, לא אחד.

## א. נוהל אבחון קצר — תקלת בוט (wa-reminders / webhook)

סימפטום טיפוסי: «הבוט לא שלח תזכורת» / «הבוט לא ענה בקבוצה». עובדים
בסדר הזה בדיוק — כל שלב או פותר או מצמצם לשכבה אחת. שימו לב לדירוג:
הראיות הראשיות חיות **במסד עצמו** (`diag_events` + טבלאות הקרון,
שלבים 3–4); ה־Unified Logs (שלב 5) הוא שכבה משלימה לשכבת המסד בלבד —
האפליקציה רצה ב־Vercel, ולוגיה אינם ב־Supabase כלל.

**שלב 0 — חלון זמן ותמונת מצב (דקה אחת).**
רושמים את השעה המשוערת של התקלה (שעון ישראל). פותחים
`GET /api/health?secret=<ADMIN_SECRET>` (עם `&live=1` אם צריך טרי):
`whapi.ok` חייב להיות `true`; ‏`group.botOn` חייב להיות `true`;
בודקים `group.botHealth` — כשל שליחה אחרון ושעתו; ו־`webhooks` —
שה־webhook של האתר רשום ב־Whapi. אם `botOn=false` או שהערוץ למטה —
זו התשובה, לא ממשיכים לחפור בלוגים.

**שלב 1 — האם המשימה המתוזמנת בכלל רצה? (Honeybadger check-ins).**
ב־Honeybadger → Check-ins: בודקים את שני השעונים —
‏`wa-reminders` (צריך פינג כל ~2 דקות) ו־`cron-daily` (פינג אחד בבוקר,
רק על ריצה מלאה מוצלחת). פינג חסר = המשימה לא רצה / לא סיימה בהצלחה,
ועוברים ישר לשלב 4 (ריצות קרונים במסד). פינג קיים = המשימה רצה;
התקלה בתוך הריצה או בשליחה — ממשיכים לשלב 2.

**שלב 2 — שגיאות מדווחות (Honeybadger → Sentry).**
ב־Honeybadger מחפשים שגיאות בחלון הזמן, מסוננות לפי ה־tag שהוא ה־`where`
של `reportError` (למשל `wa-reminders`, ‏`cron-daily/<runner>`,
‏`whatsapp/reply`). אחר כך בודקים ב־Sentry את אותו חלון — בעיקר שגיאות
בקשה שלא עברו דרך `reportError`. היעדר בשניהם אומר שהקוד לא זרק —
הכשל שקט (שליחה שנכשלה בלי חריגה, שער שבלע, מכסה) — ממשיכים לשלב 3.

**שלב 3 — אירועי הבוט במסד (`diag_events`).**
ב־SQL Editor של Supabase (מקור **Database**, לא Logs):

```sql
select created_at, kind, message, payload
from public.diag_events
where kind in ('wa-send-fail', 'wa-channel-recovered', 'wa-late-gate')
order by created_at desc
limit 100;
```

‏`wa-send-fail` בחלון = השליחה ל־Whapi נכשלה בפועל; ה־`payload` נושא את
ה־`where` (איזה נתיב שלח) ואת קוד הסיווג של הכשל. אין שורות בכלל =
הבוט לא ניסה לשלוח (שער `botOn`/מפסק מכסה/כלב־שמירה/אין מה להזכיר) —
חוזרים לממצאי שלב 0 ולתשובת הנתיב עצמו.

**שלב 4 — ראיות המסד לריצות הקרון (SQL Editor, מקור Database).**

```sql
-- האם pg_cron ירה, ומה חזר
select jobid, runid, status, return_message, start_time, end_time
from cron.job_run_details
order by start_time desc
limit 50;

-- מה ה־HTTP באמת החזיר לקריאת pg_net של wa-reminders
select id, status_code, error_msg, created
from net._http_response
order by created desc
limit 50;
```

‏`job_run_details.status = succeeded` עם `return_message` שהוא מזהה
הבקשה ב־`net` → מחפשים את אותו `id` ב־`net._http_response`:
‏`status_code` שאינו 200 או `error_msg` לא־ריק = הנתיב החזיר כשל
(403 = טוקן `WA_REMINDERS_TOKEN` לא תואם; 500 = כשל בתוך הנתיב —
חוזרים לשלב 2 עם חלון הזמן הזה). אין שורות חדשות ב־`job_run_details`
= pg_cron עצמו לא ירה (בודקים: `select * from cron.job;` — שהמשימה
`wa-reminders-every-2-min` קיימת ופעילה).

**שלב 5 — שכבת המסד ב־Unified Logs, עם מזהה הבקשה (שכבה משלימה).**
רק אחרי ראיות הטבלאות: פותחים Supabase Dashboard → Logs (הזרם המאוחד).
לוקחים מזהה בקשה (`requestId` / `sb-request-id`) מכותרות התשובה של
בקשת PostgREST חשודה או משורת לוג אחת, ומסננים לפיו — שורת הלוג נפתחת
עם לשוניות **Timeline** (כל האירועים של אותה בקשה, חוצי־שירותים)
ו־**User** (כשיש משתמש מאומת). בלי מזהה: מסננים מקור `postgres_logs`
+ רמת `ERROR` בחלון הזמן (השאילתה המוכנה במבט «תקלות בוט» בחלק ב).
מה מחפשים: שגיאת Postgres באותה שנייה של ניסיון השליחה, או בקשת
PostgREST שנכשלה (סטטוס 4xx/5xx) על טבלאות `groups`/`diag_events`.

**שלב 6 — לוגי Vercel (החצי השני של התמונה).**
ב־Vercel → Logs, חיפוש בחלון הזמן: `🚨 kupa-poker` (כל `reportError`)
ו־`DIAG::` (כל דיווח אבחון). כאן רואים את מה שהשרת אמר בזמן אמת,
כולל כשלים שהמסד לא ראה כלל.

**טבלת החלטה מהירה:**

| ממצא | שכבה אשמה | צעד הבא |
|---|---|---|
| check-in של wa-reminders חסר + אין שורות ב־`job_run_details` | pg_cron לא יורה | `cron.job` + הרחבות pg_cron/pg_net פעילות |
| check-in חסר + ‏`_http_response` עם 403 | טוקן לא תואם | השוואת `WA_REMINDERS_TOKEN` בין Vercel לקובץ ה־pg_cron |
| check-in קיים + ‏`wa-send-fail` ב־`diag_events` | Whapi/ערוץ | שלב 0: ‏`whapi.ok`, מכסה (`waQuota`), מפסק |
| שגיאה ב־Honeybadger עם tag של הנתיב | קוד הנתיב | ה־stack ב־Honeybadger; לוג Vercel באותה שנייה |
| ‏`botOn=false` ב־`/api/health` | הגדרה, לא תקלה | מדליקים מהאפליקציה; אין מה לאבחן |
| הכול ירוק ואין תזכורת | לוגיקת התזכורת (חלונות זמן/חותמות) | תשובת `GET /api/wa-reminders` ידנית עם הטוקן ובדיקת `skipped` |

## ב. מבטים שמורים (Saved Views) — הגדרות מדויקות

שני מנגנונים שונים בדשבורד, ושניהם מוגדרים כאן לכל מבט:

1. **Saved View בממשק Unified Logs** — שומר **שילוב פילטרים** (לא SQL):
   סרגל הסינון הצדדי → **Saved views** → פאנל Views → כפתור **+**
   (או **+ New view** בסרגל). קיימים גם שלושה presets מובנים שלא ניתנים
   לעריכה: Errors, ‏Failed requests, ‏Database health — אפשר לשכפל
   ‏(duplicate) preset למבט משלך.
2. **שאילתת SQL ב־Logs Explorer** — תחביר **ClickHouse** הנוכחי של
   Supabase Logs: טבלה אחת `logs`, סינון שירות בעמודת `source`, שדות
   מובנים ב־`log_attributes['…']` (כל הערכים מחרוזות — להשוואה מספרית
   עוטפים ב־`toInt32OrZero(…)`), בלי `select *` ובלי `count(*)` (המשטח
   דוחה אותם; משתמשים ב־`count()`). מריצים דרך Logs → Explorer, או דרך
   SQL Editor כשהמקור (query source) מוגדר **Logs**. חלון הזמן נבחר
   בממשק ומוחל על השאילתה.

> **תחביר ישן:** אם הדשבורד של הפרויקט עדיין מציג את ה־Explorer הישן
> (טבלאות נפרדות `postgres_logs`/`edge_logs` עם `metadata` ו־`unnest`),
> זה תחביר Logflare/BigQuery שכבר הוחלף — בנספח בסוף החלק יש גרסה
> מקבילה לכל שאילתה. סימן הזיהוי: אם שאילתת `from logs` נדחית ויש
> טבלה בשם `postgres_logs` — אתם בממשק הישן.

### מבט 1 — «תקלות בוט»

- **מטרה:** כל כשל שיכול להסביר בוט שלא שלח/לא ענה, במקום אחד.
- **הגדרת Saved View (פילטרים):** מקורות: Postgres + ‏API Gateway +
  PostgREST; רמה (level/severity): ‏Error; סטטוס: ‏4xx ו־5xx (חל על
  שורות ה־gateway). נקודת התחלה טובה: שכפול ה־preset ‏**Errors**.
- **שאילתת SQL ראשית — שגיאות Postgres (Logs Explorer, מקור Logs):**

```sql
select
  timestamp,
  event_message,
  log_attributes['parsed.error_severity'] as error_severity,
  log_attributes['parsed.sql_state_code'] as sql_state_code,
  log_attributes['parsed.user_name'] as user_name,
  log_attributes['parsed.detail'] as detail,
  log_attributes['parsed.hint'] as hint
from logs
where source = 'postgres_logs'
  and log_attributes['parsed.error_severity'] in ('ERROR', 'FATAL', 'PANIC')
order by timestamp desc
limit 100
```

- **שאילתת SQL משלימה — בקשות מסד נכשלות (API Gateway):**

```sql
select
  timestamp,
  event_message,
  log_attributes['request.method'] as method,
  log_attributes['request.path'] as path,
  log_attributes['response.status_code'] as status_code,
  log_attributes['request_id'] as request_id
from logs
where source = 'edge_logs'
  and toInt32OrZero(log_attributes['response.status_code']) >= 400
order by timestamp desc
limit 100
```

ה־`request_id` מהשאילתה המשלימה הוא המפתח לשלב 5 בנוהל: מדביקים אותו
בשאילתת המתאם (מבט 3) או בסינון ה־`requestId` בזרם המאוחד.

### מבט 2 — «ריצות קרונים»

- **מטרה:** לראות ש־pg_cron יורה ושקריאות ה־pg_net ל־`/api/wa-reminders`
  לא מתרסקות בשכבת המסד. (ריצת `cron-daily` היא Vercel Cron — **אינה**
  מופיעה ב־Supabase Logs; הראיה שלה היא check-in ב־Honeybadger + לוג
  Vercel + טבלאות המסד. רק ‏`wa-reminders` הוא pg_cron.)
- **הגדרת Saved View (פילטרים):** מקור: Postgres בלבד; חיפוש חופשי
  ‏(search) על טקסט האירוע: `cron`.
- **שאילתת SQL (Logs Explorer, מקור Logs):**

```sql
select
  timestamp,
  event_message,
  severity_text,
  log_attributes['parsed.error_severity'] as error_severity,
  log_attributes['parsed.user_name'] as user_name
from logs
where source = 'postgres_logs'
  and (
    event_message ilike '%cron%'
    or event_message ilike '%wa-reminders%'
    or event_message ilike '%http_get%'
  )
order by timestamp desc
limit 100
```

- **הראיה החותכת אינה בלוג אלא בטבלאות** — מריצים ב־SQL Editor עם
  מקור **Database** (השאילתות משלב 4 בנוהל): `cron.job_run_details`
  ו־`net._http_response`. את שתי השאילתות האלה שומרים כ־saved query
  ב־SQL Editor בשם «ריצות קרונים — טבלאות», לצד מבט הלוג.

### מבט 3 (בונוס, מומלץ) — «מתאם בקשה»

- **מטרה:** כל האירועים של בקשה אחת, חוצי־שירותים — לב ליבם של
  Correlated Logs. בממשק המאוחד זה נעשה בלחיצה (שורת לוג → לשונית
  Timeline); השאילתה היא המקבילה הידנית.
- **שאילתת SQL (מחליפים את המזהה; בלי סינון `source` בכוונה — חיפוש
  מזהה בודד הוא המקרה היחיד שבו מדלגים עליו):**

```sql
select
  timestamp,
  source,
  severity_text,
  event_message,
  log_attributes['request_id'] as request_id,
  log_attributes['trace_id'] as trace_id
from logs
where log_attributes['request_id'] = '<הדביקו-כאן-את-מזהה-הבקשה>'
order by timestamp asc
limit 100
```

### נספח — אותן שאילתות בתחביר הישן (Logflare/BigQuery)

להשתמש **רק** אם סימן הזיהוי למעלה הראה שהפרויקט עוד בממשק הישן:

```sql
-- תקלות בוט (ישן)
select
  cast(postgres_logs.timestamp as datetime) as timestamp,
  parsed.error_severity,
  parsed.user_name,
  event_message
from postgres_logs
  cross join unnest(postgres_logs.metadata) as metadata
  cross join unnest(metadata.parsed) as parsed
where regexp_contains(parsed.error_severity, 'ERROR|FATAL|PANIC')
order by timestamp desc
limit 100
```

```sql
-- ריצות קרונים (ישן)
select
  cast(postgres_logs.timestamp as datetime) as timestamp,
  event_message
from postgres_logs
where regexp_contains(event_message, 'cron|wa-reminders|http_get')
order by timestamp desc
limit 100
```

בממשק הישן אין מקבילה למתאם ה־`request_id` חוצה־המקורות — זו בדיוק
הסיבה לעבור לממשק המאוחד.

## ג. צעדי הדשבורד שנשארים לביצוע (להורה — מילה במילה)

### חלק 1 — הפעלת Unified Logs + אימות Correlated Logs

1. להיכנס ל־Supabase Dashboard ולבחור את פרויקט **kupa-poker**.
2. בתפריט השמאלי ללחוץ **Logs**.
3. אם נפתח הממשק הישן (רשימת מקורות נפרדת: Postgres / API / Auth…):
   להפעיל את הממשק המאוחד דרך מתג ההצטרפות (opt-in toggle) שמופיע
   בעמוד ה־Logs עצמו. אם נפתח ישר הזרם המאוחד (שורות מעורבות מכל
   השירותים, עם סרגל סינון צדדי) — לדלג הלאה.
4. ‏Correlated Logs: אין מתג הפעלה נפרד ידוע — היכולת מובנית בזרם
   המאוחד (Beta). מאמתים כך: לוחצים על שורת לוג של בקשת REST אחת →
   בפאנל הפרטים צריכות להופיע לשוניות **Timeline** ו/או **User**
   בנוסף ל־Overview ו־Raw JSON. אם הלשוניות לא מופיעות על אף שורה —
   הפיצ'ר עוד לא הגיע לפרויקט: רושמים זאת וחוזרים בעוד שבוע, לא
   נתקעים על זה.
5. אימות סינון מתאם: בשורת הסינון של הזרם, לסנן לפי `requestId` עם
   מזהה שלקוחים מתשובת PostgREST אחת (כותרת `sb-request-id`) ולוודא
   שמתקבלות שורות ממקור נוסף מלבד ה־gateway. אם רק שורות gateway
   חוזרות — סימן שהבקשות נעשו ב־service_role בלי JWT (צפוי בנתיבי
   השרת שלנו) ולשונית User לא תופיע עליהן; זה תקין, המתאם לפי
   `requestId` עדיין עובד.

### חלק 2 — יצירת מבט «תקלות בוט» (Saved View בממשק המאוחד)

1. בעמוד **Logs** (זרם מאוחד), בסרגל הסינון הצדדי ללחוץ
   **Saved views** — נפתח פאנל Views (למעלה ה־presets המובנים, מתחתם
   המבטים שלך).
2. ללחוץ על ה־preset ‏**Errors** כדי להחיל אותו, ואז בפאנל ה־Views
   ללחוץ על תפריט ה־⋮ של ה־preset ולבחור **Duplicate** (אם אין
   Duplicate על preset — להגדיר את הפילטרים ידנית לפי השלב הבא
   וללחוץ **+** / ‏**+ New view** בסרגל).
3. להגדיר/לוודא את הפילטרים: מקורות (log type) = ‏Postgres +
   ‏API Gateway + ‏PostgREST; רמה = ‏Error; סטטוס = ‏4xx + ‏5xx.
4. לשמור בשם: **תקלות בוט**.
5. אימות: המבט מופיע בפאנל Views, ולחיצה עליו מחילה את הפילטרים
   ומציגה רק שגיאות.

### חלק 3 — יצירת מבט «ריצות קרונים» (Saved View בממשק המאוחד)

1. בעמוד **Logs**, לנקות פילטרים קודמים.
2. להגדיר: מקור (log type) = ‏Postgres בלבד; בשורת החיפוש החופשי
   להקליד: `cron`.
3. בסרגל הסינון הצדדי ללחוץ **+ New view** (או **Saved views** →
   כפתור **+** בפאנל Views).
4. לשמור בשם: **ריצות קרונים**.
5. אימות: המבט מופיע בפאנל, ולחיצה עליו מציגה רק אירועי Postgres עם
   `cron` בטקסט.

### חלק 4 — שמירת שאילתות ה־SQL (Logs Explorer)

1. בעמוד **Logs** לפתוח את ה־**Explorer** (בגרסאות ממשק אחרות:
   ‏SQL Editor → לבחור במקור השאילתה **Logs** — לא Database).
2. לבחור חלון זמן (ברירת מחדל צרה, למשל 24 שעות).
3. להדביק את **השאילתה הראשית של מבט 1** (שגיאות Postgres) מהמסמך
   וללחוץ **Run**. אם חזרו שורות או «אין תוצאות» בלי שגיאת תחביר —
   התחביר תקין; לשמור את השאילתה בשם **תקלות בוט — Postgres**.
4. לחזור על כך עם **השאילתה המשלימה של מבט 1** (שם: **תקלות בוט —
   בקשות נכשלות**), עם **שאילתת מבט 2** (שם: **ריצות קרונים — לוג**),
   ועם **שאילתת מבט 3** כשהמזהה מוחלף במזהה אמיתי אחד (שם:
   **מתאם בקשה**).
5. ב־SQL Editor עם מקור **Database**: להדביק את שתי שאילתות הטבלאות
   משלב 4 בנוהל (`cron.job_run_details`, ‏`net._http_response`),
   להריץ, ולשמור בשם **ריצות קרונים — טבלאות**.
6. אם שאילתת `from logs` נדחית בתחביר — לעבור לנספח התחביר הישן
   במסמך, להריץ את הגרסאות הישנות, ולרשום שהפרויקט עוד בממשק הישן.

## ד. מה לאמת בלחיצה הראשונה (אי־ודאויות שסומנו)

1. **איזה ממשק יש לפרויקט** — ClickHouse חדש (`logs` + ‏`source` +
   ‏`log_attributes['…']`) מול Logflare ישן (טבלאות `postgres_logs` +
   ‏`metadata`/`unnest`). כל השאילתות הראשיות במסמך כתובות לחדש; הנספח
   מכסה את הישן. סימן הזיהוי והטיפול — בחלק ב ובחלק ג, שלב 6.
2. **שם מפתח ה־request_id ב־`log_attributes`** — התיעוד הרשמי הנוכחי
   אומר `log_attributes['request_id']`, אבל בפרסומי ההשקה הופיעה גם
   צורה מקוננת (`request.sb.*`). אם שאילתת מבט 3 מחזירה ריק על מזהה
   ידוע־קיים, מריצים שאילתת גילוי מפתחות ומתקנים לפי התוצאה:

   ```sql
   select arrayJoin(mapKeys(log_attributes)) as key, count() as events
   from logs
   where source = 'edge_logs'
   group by key
   order by events desc
   limit 100
   ```

3. **שמות שדות ה־gateway** — ‏`request.path` ו־`response.status_code`
   לפי רפרנס השדות הנוכחי; מגירת **Field Reference** ב־Explorer
   מציגה את השדות שהפרויקט באמת ממלא — אם שם שונה, מתקנים בשאילתה
   המשלימה של מבט 1.
4. **`parsed.query` / `parsed.detail` ב־postgres_logs** — לפי התיעוד
   הנוכחי הם לרוב ריקים וטקסט ההצהרה חי ב־`event_message`; השאילתות
   במסמך כבר נשענות על `event_message` + ‏`error_severity` +
   ‏`sql_state_code`, ואת `detail`/`hint` שלפנו רק כתוספת — אם הם
   חוזרים ריקים תמיד, מוחקים אותם מה־select.
5. **איות פילטרי החיפוש של pg_cron** — לא ידוע מראש אילו מילים מופיעות
   ב־`event_message` של ריצות pg_cron בפרויקט הזה (`cron` היא הניחוש
   המתועד). אם מבט 2 מחזיר ריק למרות ש־`cron.job_run_details` מראה
   ריצות — מריצים חיפוש רחב על `postgres_logs` בחלון של ריצה ידועה
   ומעדכנים את מילות החיפוש במבט ובשאילתה.
6. **שמירת שאילתה ב־Explorer** — שם כפתור השמירה ומיקומו עשויים
   להשתנות בין גרסאות Studio; אם אין שמירה ב־Explorer עצמו, שומרים
   את השאילתות כ־saved queries ב־SQL Editor עם מקור Logs, באותם שמות.
7. **חלון שמירת הלוגים** תלוי בדרגת הפרויקט וקצר מהנוח — נוהל האבחון
   מניח שמחפשים סמוך לאירוע; תקלה מלפני ימים עלולה כבר לא להיות
   בלוגים (ב־`diag_events` וב־`cron.job_run_details` ההיסטוריה ארוכה
   יותר — מתחילים שם כשהאירוע ישן). **ודאות מול השערה:** זמינות
   ה־beta של Unified Logs והיעדר שער־תוכנית ל־Saved Views הם לפי
   פרסומי Supabase הרשמיים; חלון השמירה בפועל של הפרויקט הזה ודרגת
   הארגון שלו **לא אומתו** — בודקים אותם בצעד הדשבורד הראשון של חלק ג.
8. **`traceId`** — מתאם לפי trace דורש שהלקוח ישלח כותרת `traceparent`
   (opt-in בצד האפליקציה); האפליקציה שלנו לא מחווטת לזה היום, לכן
   המתאם המעשי הוא `requestId` (+ ‏User כשיש JWT). חיווט trace הוא
   פריט קוד נפרד, לא חלק מ־B5.
