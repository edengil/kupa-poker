/* ולידציה חשבונאית על תוכנית העברות — חולץ מ־lib/paymentTracking.js
   (פריט C2, מנה 1 — מיצוי־בלבד, אפס שינוי התנהגות). מיוצא הלאה
   מ־paymentTracking.js, כך שאף יבואן לא השתנה. */

/**
 * ולידציה חשבונאית על רשימת ההעברות הסופית מול היתרות הצפויות.
 * תופס באגים מסוג "איציק משלם פחות / קובי מקבל פחות" (ערב 10.10.2026):
 * כל זוכה חייב לקבל מלא, כל חייב חייב לשלם מלא, סכומים שלמים, סה"כ מאוזן.
 * @param {{name: string, net: number}[]} expected - יתרות צפויות בשקלים
 * @param {object[]} transfers
 * @returns {string[]} רשימת בעיות (מערך ריק = תקין)
 */
export function validateTransfers(expected, transfers) {
  const problems = [];
  const paid = Object.create(null);
  const received = Object.create(null);
  let totalOut = 0;
  let totalIn = 0;
  for (const t of transfers || []) {
    const amt = Number(t.amount);
    if (!Number.isInteger(amt) || amt <= 0) {
      problems.push(`סכום לא תקין בהעברה: ${t.from || "?"} → ${t.to || "?"} (${t.amount})`);
      continue;
    }
    if (t.fromSplit && typeof t.fromSplit === "object") {
      /* אינוריאנט העברה זוגית (גל 4, שער 0.1): סכום ההעברה חייב להיות
         בדיוק סכום הפיצול — ניתוב־הקופה הקטין פעם את הסכום בלי לגעת
         בפיצול, והפער התגלה רק בעקיפין דרך סך התוכנית מול ההתחייבויות. */
      const splitSum = Object.values(t.fromSplit).reduce((s, a) => s + (Number(a) || 0), 0);
      if (Math.round(splitSum) !== amt) {
        problems.push(
          `פיצול לא מאוזן בהעברה: ${t.from || "?"} → ${t.to || "?"} (סכום ${amt}₪ מול פיצול ${Math.round(splitSum)}₪)`
        );
      }
      for (const [name, a] of Object.entries(t.fromSplit)) {
        paid[name] = (paid[name] || 0) + a;
        totalOut += a;
      }
    } else if (t.from) {
      paid[t.from] = (paid[t.from] || 0) + amt;
      totalOut += amt;
    }
    if (t.to) {
      received[t.to] = (received[t.to] || 0) + amt;
      totalIn += amt;
    }
  }
  if (totalOut !== totalIn) {
    problems.push(`סך ההעברות לא מאוזן: משולם ${totalOut}₪ מול מתקבל ${totalIn}₪`);
  }
  const TOL = 1; // טולרנטיות לעיגולים בלבד — לא להסתרת פערים אמיתיים
  for (const { name, net } of expected || []) {
    const n = Math.round(Number(net) || 0);
    const got = Math.round(received[name] || 0);
    const gave = Math.round(paid[name] || 0);
    /* בדיקת מעמד־נטו (הכרעת 19.11): מאז שהעודף מזוכה לעדן על שמו, אותו
       שחקן יכול גם לשלם וגם לקבל באותה תוכנית (עדן החייב מקבל שורות
       עודף מחייבים אחרים), ובדיקה חד־צדדית צועקת על תוכנית תקינה. מה
       שחייב להתאזן הוא המעמד נטו: קיבל − שילם = הצפוי. הבדיקה גם חזקה
       מהישנה — היא תופסת גם קבלת־יתר של חייב ותשלום־יתר של זוכה. */
    const netFlow = got - gave;
    if (Math.abs(netFlow - n) > TOL) {
      if (n > 0) {
        problems.push(`${name} אמור לקבל ${n}₪ אבל מקבל ${netFlow}₪ נטו (קיבל ${got}₪, שילם ${gave}₪)`);
      } else if (n < 0) {
        problems.push(`${name} אמור לשלם ${-n}₪ אבל משלם ${-netFlow}₪ נטו (שילם ${gave}₪, קיבל ${got}₪)`);
      } else {
        problems.push(`${name} אמור להיות מאוזן אבל הוא ${netFlow}₪ נטו (קיבל ${got}₪, שילם ${gave}₪)`);
      }
    }
  }
  return problems;
}
