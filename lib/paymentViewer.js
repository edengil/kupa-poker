/* הקרנת תשלומים לצופה ויעד סימון ל־RPC — חולץ מ־lib/paymentTracking.js
   (פריט C2, מנה 7 — מיצוי־בלבד, אפס שינוי התנהגות). מיוצא הלאה
   מ־paymentTracking.js, כך שאף יבואן לא השתנה. */
import { paymentPlan } from "./paymentPlanCore";
import { transferMarkKey, storedPlanTransfers, matchTransferIndexes } from "./paymentTransferIdentity";

/**
 * הקרנת payments לתצוגת צופה (R4): העברת הקופה וסכומיה הם נתוני מנהל —
 * הם לא יוצאים לצופים, גם לא בתוך מחרוזת התוכנית השמורה. מחזיר payments
 * עם plan מוקרן להעברות־שחקנים בלבד, סימונים ממופים מחדש לפי זהות העברה,
 * וללא potPaid ואירועי הקופה. payments בלי תוכנית שמורה / בלי קופה בתוכה
 * חוזר כמו שהוא (אותה הפניה).
 * גם שורת potAllocation (רגל הפרשת הורדת־הקופה, הכרעת עדן 1.1.2027)
 * היא נתון מנהל פנימי ומסוננת מהתוכנית השמורה באותו כלל — סגירה
 * הגנתית: כיום אין נתיב כתיבה שמכניס אותה לתוכנית השמורה, אבל אם
 * תגיע לשם היא לא תצא לצופה. התאום ב־SQL: project_payments_for_viewer
 * (מיגרציה 202701010001).
 */
export function projectPaymentsForViewer(payments) {
  if (!payments || typeof payments !== "object") return payments;
  const stored = storedPlanTransfers(payments.plan);
  /* גל 7 (7.3) — כלל potPaid האחיד והמוצהר (lib/viewerProjection.js):
     potPaid נשמר באחסון תמיד, ומוסר מכל הקרנת צופה. עד הגל, payments
     בלי העברת pot/residual ב־plan חזר כאן כמו שהוא — ו־potPaid דלף
     דרכו לצופה (בצד ה־SQL ההסרה תמיד חלה). מעכשיו: גם בנתיב החזרה־
     כמו־שהוא, אם קיים potPaid הוא יוצא — בדיוק כמו ב־SQL. ההקרנה
     המלאה למטה (plan + סימונים) לא משתנה. */
  if (!stored || !stored.some((t) => t.pot || t.residual || t.potAllocation)) {
    /* אותו כלל גם לאירועי האישור: אירוע הקופה (pot / אינדקס ‎-1) הוא
       נתון קופה — ה־SQL מסנן אותו תמיד (project_payments_for_viewer),
       וגם כאן הוא לא יוצא לצופה. בלעדיו הדליפה הייתה: עצם הסימון,
       מי סימן ומתי. */
    const hasPotEvents = (payments.confirmations || []).some(
      (event) => event && (event.pot || Number(event.index) === -1)
    );
    /* potUnderfunded (הכרעות 6.12.2026): אינדיקציית מימון־החסר של הקופה
       היא נתון מנהל כמו potPaid — אם היא שמורה ב־payments היא יוצאת
       מההקרנה באותו כלל בדיוק, גם בנתיב החזרה־כמו־שהוא. בהקרנה המלאה
       למטה היא לא נכללת מלכתחילה (האובייקט נבנה משדות מפורשים). */
    if (!("potPaid" in payments) && !("potUnderfunded" in payments) && !hasPotEvents) return payments;
    const { potPaid, potUnderfunded, ...withoutPotPaid } = payments;
    if (hasPotEvents) {
      withoutPotPaid.confirmations = (payments.confirmations || []).filter(
        (event) => event && !event.pot && Number(event.index) !== -1
      );
    }
    return withoutPotPaid;
  }
  const projected = stored.filter((t) => !t.pot && !t.residual && !t.potAllocation);
  const indexMap = matchTransferIndexes(stored, projected);
  const remap = (map) => {
    const out = {};
    for (const [oldIndex, newIndex] of indexMap) {
      if (map?.[oldIndex]) out[newIndex] = true;
    }
    return out;
  };
  return {
    plan: JSON.stringify(projected),
    paid: remap(payments.paid),
    received: remap(payments.received),
    confirmations: (payments.confirmations || [])
      .filter((event) => event && !event.pot && Number(event.index) !== -1)
      .map((event) => ({ ...event, index: indexMap.get(Number(event.index)) }))
      .filter((event) => event.index !== undefined),
  };
}

/**
 * יעד הסימון ל־RPC של הלינק הציבורי. אם התוכנית השמורה שונה מהמחושבת,
 * מתרגמים את ההעברה שנלחצה לאינדקס שלה בתוכנית השמורה (לפי זהות
 * from/to/amount) ושולחים לשרת את מחרוזת התוכנית שהלקוח מחזיק; התצוגה
 * ממפה את הסימון חזרה לתוכנית הנוכחית דרך carryStoredPayments.
 * אצל צופה, המחרוזת שבידו היא ההקרנה של התוכנית השמורה (בלי שורת
 * הקופה — פרטיות מנהל): פונקציית השרת מזהה את ההקרנה מול התוכנית
 * הגולמית שבמסד, מתרגמת את האינדקס לקואורדינטות הגולמיות ושומרת את
 * המחרוזת הגולמית (ראה mark_group_payment ב־schema.sql) — כך סימון
 * ציבורי עובד גם בלי אימוץ מנהל קודם, והתוכנית הגולמית (עם סכום
 * הקופה) לעולם לא יוצאת לצופים.
 * מחזיר null כשההעברה לא קיימת בתוכנית השמורה — אין דרך לסמן אותה מהלינק
 * עד שהתוכנית החדשה תאומץ בשמירה של המנהל.
 */
export function rpcMarkTarget(session, index) {
  const { transfers, fingerprint } = paymentPlan(session);
  if (!transfers[index]) return null;
  const storedPlan = session.payments?.plan;
  if (!storedPlan || storedPlan === fingerprint) return { fingerprint, index };
  const storedTransfers = storedPlanTransfers(storedPlan);
  if (!storedTransfers) return null;
  /* מיפוי מיקומי עם תור־צריכה (ממצא ביקורת 20): שתי העברות זהות
     (from/to/amount — למשל שני תשלומי ביט של אותו סכום) הן שתי העברות
     נפרדות. ההופעה ה־n של הזהות בתוכנית הנוכחית ממופה להופעה ה־n
     שלה בתוכנית השמורה, בדיוק כמו matchTransferIndexes המקומי;
     findIndex לפי זהות שלח כל סימון על ההופעה השנייה לראשונה, והשנייה
     לא סומנה דרך הצופה לעולם. (בשרת עצמו התרגום כבר מיקומי —
     mark_group_payment סופר עמדות בהקרנה, לא מחפש לפי זהות.) */
  const key = transferMarkKey(transfers[index]);
  let rank = 0;
  for (let i = 0; i <= index; i++) {
    if (transferMarkKey(transfers[i]) === key) rank++;
  }
  let seen = 0;
  let storedIndex = -1;
  for (let i = 0; i < storedTransfers.length; i++) {
    if (transferMarkKey(storedTransfers[i]) === key) {
      seen++;
      if (seen === rank) {
        storedIndex = i;
        break;
      }
    }
  }
  return storedIndex === -1 ? null : { fingerprint: storedPlan, index: storedIndex };
}
