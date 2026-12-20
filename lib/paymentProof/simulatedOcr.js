/* C5 PoC — סימולציית רעש OCR מבוקרת (זרע קבוע, דטרמיניסטי).
   ⚠️ זה לא מודל ראייה: המדידה בודקת את עמידות צינור הפירוק+הנרמול
   מול שגיאות תמלול טיפוסיות (בלבולי אותיות עבריות דומות, אובדן ₪,
   החלפת מפריד תאריך, שיבוש ספרה). דיוק הראייה עצמו יימדד רק בהרצה
   חיה של ה־Gateway על צילומים — ובצילומים אמיתיים רק באישור עדן. */

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* בלבולים שכיחים ב־OCR עברי/מספרים. */
const CONFUSIONS = {
  "ד": "ר", "ר": "ד", "ם": "ס", "ו": "י", "ה": "ח",
  "0": "8", "1": "7", "5": "6", "/": ".", "₪": "",
};

const RATES = { clean: 0, light: 0.04, heavy: 0.12 };

export function simulateOcrText(text, level = "clean", seed = 42) {
  const rate = RATES[level] ?? 0;
  if (!rate) return text;
  const rnd = mulberry32(seed);
  let out = "";
  for (const ch of String(text)) {
    if (CONFUSIONS[ch] !== undefined && rnd() < rate) out += CONFUSIONS[ch];
    else out += ch;
  }
  return out;
}
