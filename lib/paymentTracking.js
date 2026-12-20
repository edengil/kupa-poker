/* ============================================================================
   מעקב תשלומים וקופת החיסכון — ערוץ הכסף של החלוקה.

   מצב סופי אחרי פריט C2 (מנות 1–9): המודול הזה הוא barrel בלבד —
   re-exports ותיעוד מודול, בלי שום גוף פונקציה משלו. כל ההיגיון חי
   במודולים המפוצלים, וכל שם שיוצא מכאן מיוצא הלאה מהם, כך שאף יבואן
   (רכיבי components/poker/*, ‏lib/openDebts, ‏lib/paymentReminder ועוד)
   לא השתנה באף מנה:
   - lib/paymentValidation.js       — ולידציה חשבונאית (מנה 1)
   - lib/paymentTransferIdentity.js — זהות העברות ושחזור סימונים (מנה 2)
   - lib/paymentPotRows.js          — שורות קופה ומימון־חסר (מנה 3)
   - lib/paymentPlanCore.js         — paymentPlan + withFrozenPot (מנה 4)
   - lib/paymentMarks.js            — סימוני ביצוע ו־RPC (מנה 5)
   - lib/paymentManualSave.js       — שמירת חלוקה ידנית ונעילת מסומנים (מנה 6)
   - lib/paymentViewer.js           — הקרנת צופה ויעד סימון (מנה 7)
   - lib/paymentPotOverview.js      — דשבורד קופה וסטטיסטיקת עדן (מנה 8)
   ============================================================================ */

export { validateTransfers } from "./paymentValidation";
export { mergePotRows } from "./paymentPotRows";
export { paymentPlan, withFrozenPot } from "./paymentPlanCore";
export { markTransfer, markReceipt, markPotPaid, markPaymentViaRpc } from "./paymentMarks";
export { saveManualPayments, markedTransfersBlockingSave, markedSaveBlockMessage } from "./paymentManualSave";
export { projectPaymentsForViewer, rpcMarkTarget } from "./paymentViewer";
export { potOverview, edenMoneyOverview } from "./paymentPotOverview";
