# גופנים מצורפים לרינדור כרטיס הסיכום בשרת

התיקייה הזו היא חלק מהתיקון לבאג "כרטיס הסיכום מגיע עם מלבני tofu במקום עברית":
ה־SVG של הכרטיס מבקש Arial, ובסביבת Vercel/Lambda אין גופני מערכת עם כיסוי עברי,
אז fontconfig החליף בשקט לגופן לטיני־בלבד. הפתרון: fontconfig מצורף (`fonts.conf`)
שמכיר רק את הגופנים שבתיקייה הזו, ונטען ב־`lib/cardFontConfig.js` לפני טעינת sharp.

## מה יש כאן

| קובץ | תוכן |
|---|---|
| `Rubik-Regular.ttf` / `Rubik-Bold.ttf` / `Rubik-ExtraBold.ttf` | Rubik (אותו גופן של האפליקציה) במשקלים 400/700/800, מוקטן (subset) ללטינית + עברית + סימני פיסוק/מטבע |
| `NotoEmoji.ttf` | Noto Emoji מוקטן ל־9 תווי הסמלים שהכרטיס משתמש בהם בלבד (🏆🥇🥈🥉🔥🌩️🎯♠ ו־U+FE0F) |
| `fonts.conf` | קונפיג fontconfig: התיקייה הזו בלבד + alias של Arial/Helvetica/sans-serif ל־Rubik |
| `LICENSE-Rubik.txt` / `LICENSE-NotoEmoji.txt` | רישיונות SIL OFL 1.1 של שני הגופנים |

מקור: מאגר google/fonts (Rubik — משתנה `Rubik[wght].ttf`; Noto Emoji — משתנה `NotoEmoji[wght].ttf`).

## שחזור/עדכון הגופנים

```bash
# מתוך עותק מקומי של google/fonts, עם fontTools מותקן:
python3 -m fontTools.varLib.instancer Rubik[wght].ttf wght=700 -o Rubik-Bold-full.ttf
python3 -m fontTools.subset Rubik-Bold-full.ttf \
  --unicodes="U+0020-007E,U+00A0-00FF,U+0590-05FF,U+FB1D-FB4F,U+2000-206F,U+20A0-20BF,U+2212" \
  --no-hinting --output-file=Rubik-Bold.ttf
# (אותו דבר ל־400/800; ל־Noto Emoji: wght=400 ורשימת תווי הסמלים)
```

## אזהרות למי שנוגע בזה בעתיד

- **לא להחליף ב־@font-face בתוך ה־SVG** — librsvg (המרסטר של sharp) מתעלם
  מ־@font-face לגמרי; זה ייכשל בשקט ויחזיר את ה־tofu.
- **לא להסיר את `outputFileTracingIncludes` ב־`next.config.mjs`** — בלעדיו
  קבצי הגופנים לא נכנסים לחבילת הפונקציות של `/api/cron-daily` ו־`/api/reports`.
- **לא לטעון את sharp ב־import סטטי** מ־`lib/summaryCardPng.js` — ה־env של
  fontconfig חייב להיקבע לפני אתחול libvips הראשון בתהליך.
- אם מוסיפים לכרטיס סמל/אימוג'י חדש — חייבים להוסיף את התו ל־subset של NotoEmoji,
  אחרת הוא יצא tofu בשרת (בדפדפן הוא ייראה תקין).
