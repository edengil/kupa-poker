/* C5 PoC — מקרי דמה סינתטיים בלבד. כל השמות והסכומים בדויים, הומצאו
   לצורך המדידה; אין כאן שום צילום אמיתי ושום נתון של שחקן אמיתי.
   amountText/dateText = כפי שיירשם על הצילום המיוצר;
   expectedDate = ה־ISO שהצינור אמור להחזיר. */

export const SYNTHETIC_CASES = [
  { id: "c01", app: "paybox", payerName: "דנה לוי", amount: 250, amountText: "₪250", dateText: "12/12/2026 21:43", expectedDate: "2026-12-12", noise: "clean" },
  { id: "c02", app: "bit", payerName: "יוסי כהן", amount: 100, amountText: "₪100", dateText: "05.12.2026", expectedDate: "2026-12-05", noise: "clean" },
  { id: "c03", app: "bank", payerName: "מיכל ברק", amount: 1250.5, amountText: "₪1,250.50", dateText: "03/12/2026", expectedDate: "2026-12-03", noise: "clean" },
  { id: "c04", app: "paybox", payerName: "עומר שדה", amount: 50, amountText: "₪50", dateText: "28/11/2026", expectedDate: "2026-11-28", noise: "clean" },
  { id: "c05", app: "bit", payerName: "נועה פרץ", amount: 300, amountText: "₪300", dateText: "12 בדצמבר 2026", expectedDate: "2026-12-12", noise: "clean" },
  { id: "c06", app: "paybox", payerName: "אבי רוזן", amount: 75, amountText: "₪75", dateText: "01/12/26", expectedDate: "2026-12-01", noise: "clean" },
  { id: "c07", app: "bank", payerName: "טל גרין", amount: 2000, amountText: "₪2,000", dateText: "30/11/2026", expectedDate: "2026-11-30", noise: "clean" },
  { id: "c08", app: "bit", payerName: "רוני מזרחי", amount: 180, amountText: "180 ש\"ח", dateText: "07/12/2026", expectedDate: "2026-12-07", noise: "clean" },
  { id: "c09", app: "paybox", payerName: "הילה שדה", amount: 450, amountText: "₪450", dateText: "09/12/2026", expectedDate: "2026-12-09", noise: "light" },
  { id: "c10", app: "bit", payerName: "גיא אלון", amount: 120, amountText: "₪120", dateText: "11/12/2026", expectedDate: "2026-12-11", noise: "light" },
  { id: "c11", app: "bank", payerName: "שירה בן דוד", amount: 600, amountText: "₪600", dateText: "02/12/2026", expectedDate: "2026-12-02", noise: "light" },
  { id: "c12", app: "paybox", payerName: "עידן קרן", amount: 90, amountText: "₪90", dateText: "06/12/2026", expectedDate: "2026-12-06", noise: "light" },
  { id: "c13", app: "bit", payerName: "ליאור פז", amount: 500, amountText: "₪500", dateText: null, expectedDate: null, noise: "clean" },
  { id: "c14", app: "bank", payerName: "מאיה רון", amount: 1500, amountText: "₪1,500", dateText: "04/12/2026", expectedDate: "2026-12-04", noise: "heavy" },
];

/** שורות הטקסט שמופיעות על הצילום המיוצר, לפי תבנית האפליקציה. */
export function caseLines(c) {
  const titles = {
    paybox: ["PayBox", "ההעברה בוצעה בהצלחה"],
    bit: ["bit", "העברת הכסף הושלמה"],
    bank: ["אישור העברה בנקאית", "ההעברה בוצעה"],
  };
  const lines = [...(titles[c.app] || titles.paybox)];
  lines.push(`שם השולח: ${c.payerName}`);
  lines.push("אל: קופת הפוקר");
  lines.push(`סכום: ${c.amountText}`);
  if (c.dateText) lines.push(`תאריך: ${c.dateText}`);
  lines.push(`מספר אסמכתא: 8841${c.id.slice(1)}37`);
  return lines;
}
