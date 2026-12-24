/* לוח הצבעים המשותף של "קופה — פוקר".
   חולץ מ-PokerApp.jsx כחלק מריענון הדרגתי, כדי שרכיבים שמפרקים החוצה
   יוכלו להשתמש באותם צבעים בדיוק מבלי לשכפל אותם.
   בהירות טקסטי ה־C כוונה ב־25.12.2026: כל טקסט עובר WCAG AA ‏(≥4.5:1)
   גם על cardHi הבהיר ביותר, וגבולות (brassSoft) עוברים ≥3:1. */
export const C = {
  felt: "#0E3B2E",
  feltDeep: "#0A2B21",
  card: "#15493A",
  cardHi: "#1B5644",
  line: "#2C6B54",
  brass: "#E9BE62",
  brassSoft: "#D2A24A",
  cream: "#EFE7D2",
  dim: "#B7DCC6",
  win: "#76D6A1",
  loss: "#F5B09C",
};

/* רדיוסים משותפים לכרטיסים, כפתורים ומושבי השולחן. */
export const RADIUS = {
  sm: 8,
  md: 12,
  lg: 16,
  pill: 999,
};

/* גודל מושב קבוע בשולחן הוויזואלי. */
export const SEAT = {
  width: 78,
  radius: RADIUS.md,
};

/* צבעי סדרות לגרפי השוואה — עד 4 שחקנים בקוים נפרדים על אותו ציר. */
export const SERIES_COLORS = ["#D9A441", "#5BC38C", "#6FA8DC", "#E27A63"];
