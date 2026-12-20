/* זהות העברות ושחזור סימונים מתוכנית שמורה — חולץ מ־lib/paymentTracking.js
   (פריט C2, מנה 2 — מיצוי־בלבד, אפס שינוי התנהגות). הפונקציות מיוצאות
   כאן לשימוש מודולי התשלום האחרים; paymentTracking.js מייצא הלאה את
   משטח הייצוא הציבורי בלבד, כך שאף יבואן חיצוני לא השתנה. */

/** זהות של העברה לצורך סימונים: מי, למי, כמה — בלי דגלים.
    manual/pair אינם חלק מהזהות: אותה העברה מופיעה בתוכנית השמורה של
    24.10 כ־manual ובתוכנית המחושבת כ־pair, והסימון שייך להעברה עצמה.
    כשהדגל היה חלק מהמפתח, הסימונים על נתנאל→אופיר 150 אבדו בתצוגה
    ו־rpcMarkTarget החזיר null (פסילת בודק B, סבב 2). */
export const transferMarkKey = (t) =>
  JSON.stringify([t?.from, t?.to, Math.round(Number(t?.amount) || 0)]);

/**
 * ההעברות של התוכנית השמורה ב־payments.plan — ה־fingerprint הוא ה־JSON
 * של רשימת ההעברות עצמה, אז אפשר לשחזר ממנו את התוכנית הישנה.
 * מחזיר null כשהמחרוזת השמורה אינה רשימת העברות (פורמט לא מוכר).
 */
export function storedPlanTransfers(plan) {
  if (typeof plan !== "string" || !plan) return null;
  try {
    const parsed = JSON.parse(plan);
    if (!Array.isArray(parsed)) return null;
    const ok = parsed.every(
      (t) => t && typeof t === "object" && typeof t.from === "string" && typeof t.to === "string"
    );
    return ok ? parsed : null;
  } catch {
    return null;
  }
}

/** מיפוי אינדקס־בתוכנית־ישנה → אינדקס־בתוכנית־חדשה לפי זהות העברה; כל העברה נצרכת פעם אחת. */
export function matchTransferIndexes(oldTransfers, newTransfers) {
  const queues = new Map();
  newTransfers.forEach((t, i) => {
    const k = transferMarkKey(t);
    if (!queues.has(k)) queues.set(k, []);
    queues.get(k).push(i);
  });
  const map = new Map();
  oldTransfers.forEach((t, i) => {
    const queue = queues.get(transferMarkKey(t));
    if (queue && queue.length) map.set(i, queue.shift());
  });
  return map;
}

/**
 * סימונים שמורים מתוכנית קודמת, מועברים לתוכנית הנוכחית לפי זהות העברה.
 * העברה זהה (from/to/amount) שומרת את ה־✓ שלה גם כשהתוכנית סביבה השתנתה
 * (תיקון קופה, מפת חוסר, שינוי בקוד החלוקה); העברה שונה לא מקבלת וי של אחרת.
 * תוכניות ישנות כוללות גם את העברת הקופה ברשימה — סימון עליה משוחזר
 * כ־potPaid (היא כבר לא חלק מרשימת ההעברות הקנונית). אירועי אישור של
 * הקופה (pot) עוברים כמו שהם.
 */
export function carryStoredPayments(storedPayments, newTransfers) {
  const paid = {};
  const received = {};
  const confirmations = [];
  let potPaid = false;
  const oldTransfers = storedPlanTransfers(storedPayments?.plan);
  if (!oldTransfers) return { paid, received, confirmations, potPaid };
  const indexMap = matchTransferIndexes(oldTransfers, newTransfers);
  oldTransfers.forEach((t, oldIndex) => {
    if (t?.pot && (storedPayments.paid?.[oldIndex] || storedPayments.received?.[oldIndex])) {
      potPaid = true;
    }
  });
  for (const [oldIndex, newIndex] of indexMap) {
    if (storedPayments.paid?.[oldIndex]) paid[newIndex] = true;
    if (storedPayments.received?.[oldIndex]) received[newIndex] = true;
  }
  for (const event of storedPayments.confirmations || []) {
    if (!event) continue;
    if (event.pot || Number(event.index) === -1) {
      confirmations.push({ ...event });
      continue;
    }
    /* אישור שנרשם על שורת הקופה בתוכנית ישנה כאינדקס רגיל (בלי דגל pot —
       כך שמרו ה־RPC והלקוחות שלפני המודל הנוכחי; בייצור 24.10: אירוע
       index 5) מומר לצורת הקופה הקנונית. הדגל potPaid שרד גם קודם דרך
       מפות ה־paid/received, אבל שורת המי/מתי נפלה כי לשורת הקופה אין
       אינדקס בתוכנית החדשה (ממצא בודק A). */
    if (oldTransfers[Number(event.index)]?.pot) {
      confirmations.push({ ...event, index: -1, pot: true });
      continue;
    }
    const newIndex = indexMap.get(Number(event.index));
    if (newIndex !== undefined) confirmations.push({ ...event, index: newIndex });
  }
  return { paid, received, confirmations, potPaid };
}
