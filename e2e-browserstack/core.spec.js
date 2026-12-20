import { test, expect } from "@playwright/test";
import { resetPreview, openLive, addPlayer } from "../e2e/helpers.js";

/* בדיקת המפתחות אינליין ולא מ־caps.mjs: טוען ה־Playwright של קבצי spec
   אינו טוען מודולי .mjs חיצוניים; caps.mjs נשאר מקור־האמת של הקונפיג. */
const hasBrowserStackKeys = Boolean(
  process.env.BROWSERSTACK_USERNAME && process.env.BROWSERSTACK_ACCESS_KEY
);

/**
 * B9 — סוויטת ליבה מצומצמת ל־BrowserStack (iPhone/Safari אמיתיים).
 * שלושת מסלולי הליבה בלבד, מול /preview (בלי Supabase / וואטסאפ):
 *   1. פתיחת האפליקציה        2. צפייה (צופה ציבורי)        3. מסך ערב חי
 * ריצה לילית / טרום־שחרור — לא שער PR. בלי מפתחות BrowserStack בסביבה
 * הסוויטה מדלגת על עצמה בשלמותה.
 */
test.beforeAll(() => {
  test.skip(
    !hasBrowserStackKeys,
    "BROWSERSTACK_USERNAME / BROWSERSTACK_ACCESS_KEY חסרים — הרצה דורשת מפתחות חשבון"
  );
});

test.describe("B9 ליבה — iPhone/Safari", () => {
  test("פתיחת האפליקציה: באנר התצוגה וטאבי הליבה נטענים", async ({ page }) => {
    await resetPreview(page);
    await expect(page.getByTestId("preview-banner")).toContainText("סביבת בדיקה");
    await expect(page.getByTestId("tab-table")).toBeVisible();
    await expect(page.getByTestId("tab-live")).toBeVisible();
    await expect(page.getByTestId("tab-players")).toBeVisible();
  });

  test("צפייה: צופה ציבורי רואה טבלת ערבים בלי טאב לייב כשאין שיתוף", async ({ page }) => {
    await page.goto("/preview/viewer?history=0");
    await expect(page.getByTestId("preview-viewer-banner")).toContainText("היסטוריה מוסתרת");
    await expect(page.getByTestId("tab-live")).toHaveCount(0);
    await expect(page.getByTestId("tab-table")).toBeVisible();
  });

  test("מסך ערב: פתיחת לייב והושבת שחקן", async ({ page }) => {
    await resetPreview(page);
    await openLive(page);
    await addPlayer(page, "אלפא");
    await expect(page.getByTestId("live-cashout-אלפא")).toBeVisible();
  });
});
