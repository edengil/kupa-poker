# B9 — סוויטת BrowserStack: אייפונים אמיתיים (Safari אמיתי)

**סטטוס:** הסוויטה בנויה על הענף `feat/browserstack-suite`. הרצה אמיתית ראשונה — **דורש מפתחות/דפדפן** (ראו למטה); בלי מפתחות הסוויטה מדלגת על עצמה ואינה נכשלת.

## מה יש

| קובץ | תפקיד |
|---|---|
| `playwright.browserstack.config.mjs` | קונפיג Playwright נפרד לגמרי מהמקומי; פרויקט לכל מכשיר, מקבילית אחת |
| `e2e-browserstack/caps.mjs` | בניית caps + נקודת חיבור CDP; מפתחות רק ממשתני סביבה |
| `e2e-browserstack/core.spec.js` | סוויטת הליבה: פתיחת האפליקציה · צפייה (viewer) · מסך ערב חי — מול `/preview` |
| `test/browserstackCaps.test.js` | ולידציית מבנה בסוללת ה־unit הרגילה (בלי מפתחות) |

מכשירים: **iPhone 15 / iOS 17** ו־**iPhone 14 / iOS 16**, מנוע `playwright-webkit` (Safari אמיתי על מכשיר אמיתי) — תופס באגי התקנה, PWA standalone, פוש ו־safe-area שסימולטור ה־Chromium המקומי מפספס.

## מתי מריצים (הכרעת תוכנית העבודה)

- **לילית** (אחרי יום עבודה / לפני ערב משחק) או **טרום־שחרור** — **לא** שער לכל PR: מקבילית אחת ומכשירים אמיתיים איטיים ויקרים מדי לשער.
- הסוויטה המקומית (`playwright.config.mjs`, Chromium) נשארת שער ה־PR היחיד ואינה מושפעת.

## איך מריצים

```bash
# 1. מפתחות חשבון BrowserStack (מהדשבורד של החשבון, לא נשמרים במאגר)
export BROWSERSTACK_USERNAME=...
export BROWSERSTACK_ACCESS_KEY=...

# 2. יעד נגיש מהמכשירים: פריסת preview של Vercel, או BrowserStack Local
export BROWSERSTACK_TARGET_URL=https://<preview-deployment-url>
#    בלי BROWSERSTACK_TARGET_URL הקונפיג משגר next dev מקומי — נגיש רק עם Local פעיל.

# 3. הרצה / רשימת בדיקות
npm run test:browserstack          # הרצה מלאה
npm run test:browserstack:list     # --list בלבד (עובד גם בלי מפתחות)
```

## ההרצה הראשונה — מה נשאר (דורש מפתחות/דפדפן)

1. להיכנס לחשבון BrowserStack של חבילת הסטודנט (פעיל עד 6.12.2027) ולהעתיק את ה־Username + Access Key ממסך ה־Automate.
2. להגדיר את שני המשתנים בסביבת ההרצה (מקומית או ב־CI כ־secrets — לא במאגר).
3. לקבוע `BROWSERSTACK_TARGET_URL` לפריסת preview חיה, או להפעיל BrowserStack Local מול השרת המקומי.
4. להריץ `npm run test:browserstack` ולאמת בדשבורד BrowserStack שהריצה נרשמה על שני המכשירים (build בשם `kupa-core-nightly`).
5. רק אחרי הרצה ירוקה אחת: לחבר קרון לילי (מחוץ למאגר הזה) — לא לפני כן.

## קריטריון פסק לפיילוט

- ממשיכים אם הסוויטה תופסת בתוך החודש הראשון לפחות ממצא אחד אמיתי שסימולטור פספס, או עוברת יציב ≥90% מהלילות.
- סוגרים/מצמצמים אם שיעור ה־flaky על מכשירים אמיתיים עובר 20% בלי ממצאים אמיתיים — העלות (הנכס היקר בחבילה, ~$175/חודש במחירון אחרי 6.12.2027) לא מצדיקה רעש.
