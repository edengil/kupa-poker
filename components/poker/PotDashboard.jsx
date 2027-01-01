"use client";

import React, { useMemo, useState } from "react";
import { C } from "@/lib/poker/colors";
import { r2 } from "@/lib/poker/helpers";
import { fmtGap, fmtMoney } from "@/lib/poker/format";
import { potOverview, edenMoneyOverview } from "@/lib/paymentTracking";
import { withActual, withRecordedPot, potEditBlockReason, potActualEditWarning } from "@/lib/poker/potEdits";
import { flushStore } from "@/lib/store";

/**
 * דשבורד קופת חיסכון — אדמין בלבד (מודל 25.10).
 * לכל ערב שני מספרים נפרדים: "רשום" — ה־5% הרשמי (session.savingsPot),
 * שנשמר תמיד במלואו וניתן לעריכה; ו"בפועל" — כמה מזומן באמת נשמר
 * (session.savingsPotActual; בערבים חדשים נכתב בשמירה כברירת מחדל
 * floor5 של הרשום — הכרעת עדן 6.12.2026 — וניתן לעריכה).
 * היתרה הראשית היא ה"בפועל". פער הערב (חוסר/עודף במאזן) מוצג כשורה
 * נפרדת ולעולם לא מתקזז מול הקופה.
 * בראש הדשבורד סטטיסטיקת הכסף של עדן (edenMoneyOverview): הרווח שלו
 * בפועל (נטו + שאריות) מופרד לחלוטין מכספי הקופה שהוא מחזיק.
 */
export function PotDashboard({ db, commit, isAdmin, readOnly = false, onPotEdit = null }) {
  const [editingId, setEditingId] = useState(null);
  const [potValue, setPotValue] = useState("");
  const [editingActualId, setEditingActualId] = useState(null);
  const [actualValue, setActualValue] = useState("");

  const overview = useMemo(() => potOverview(db), [db]);
  const money = useMemo(() => edenMoneyOverview(db), [db]);
  if (!isAdmin) return null;

  const savePot = async (sessionId) => {
    /* B4: במצב צפייה־בלבד העריכה נחסמת בקול — לא נעלמת בשקט (23.11). */
    const blocked = potEditBlockReason({ readOnly });
    if (blocked) {
      alert(blocked);
      return;
    }
    const v = Number(potValue);
    if (!Number.isFinite(v) || v < 0) {
      alert("סכום לא תקין");
      return;
    }
    if (!commit) return;
    /* Pot Boost (25.11): עריכת "רשום" עוברת רק דרך withRecordedPot —
       לפני הקפאה זה מעצב את החלוקה מחדש, אחרי הקפאה נוגע רק בפנקס.
       סבב תיקון (B6): כשה־onPotEdit מחווט (PokerApp) העריכה רצה דרך
       applyPotEditCas על המצב הטרי; בלי חיווט — commit מקומי + שטיפה. */
    if (typeof onPotEdit === "function") {
      if (!(await onPotEdit(sessionId, (s) => withRecordedPot(s, v)))) {
        alert("הערך לא נשמר (בעיית רשת או התנגשות). העורך נשאר פתוח — נסה שוב בעוד רגע.");
        return;
      }
    } else {
      commit({
        ...db,
        sessions: db.sessions.map((s) =>
          s.id === sessionId ? withRecordedPot(s, v) : s
        ),
      });
      /* בודקים את תוצאת השטיפה (גל 4, 4.6 — בדפוס signOut של OwnerApp):
         שמירה שלא הגיעה לענן לא סוגרת את העורך כאילו הכול תקין. הערך
         נשמר מקומית ויישטף בכתיבה הבאה, אבל המנהל חייב לדעת. */
      if ((await flushStore().catch(() => false)) === false) {
        alert("הערך נשמר במכשיר אבל לא הגיע לענן (בעיית רשת או התנגשות). העורך נשאר פתוח — נסה שוב בעוד רגע.");
        return;
      }
    }
    setEditingId(null);
    setPotValue("");
  };

  /* עריכת "בפועל" — נוגעת רק בשדה של הערב, לא ביתרה הרשומה המצטברת.
     היא משנה את סכום ההעברה לקופה בתוכנית (R3) — ורק אותו: סכומי השחקנים
     נשארים כפי שהיו תחת הרשום (כמו ב־24.10, שם המפה נכתבה מול 93 והבפועל
     70 שינה רק את שורת הקופה; ההפרש הוא עודף פנימי). צופה מחשב עם הרשום
     בלבד (הבפועל פרטי למנהל), ולכן "מקפיאים" את חלוקת החוסר של הרשום
     כמפה ידנית (frozenActual) — לערב בלי חלוקה שמורה כחלוקה חדשה
     אוטומטית (frozenAuto), ולערב עם חלוקה ידנית כמפה מחליפה בתוך אותה
     חלוקה (frozenReal, ממצא ביקורת 8) — כך מנהל וצופה מקבלים אותם
     סכומי שחקנים בדיוק. מחיקת/ניקוי ה"בפועל" לעולם לא משחררת הקפאה
     (C6): היא מעדכנת רק את ערך השדה בפנקס, וההקפאה (frozenActual/
     frozenPot והמפה הקפואה) נשארת במלואה עד פעולת "פתח חלוקה לעריכה
     מחדש" המפורשת בעורך. */
  const savePotActual = async (sessionId) => {
    const blocked = potEditBlockReason({ readOnly });
    if (blocked) {
      alert(blocked);
      return;
    }
    const v = Number(actualValue);
    if (!Number.isFinite(v) || v < 0) {
      alert("סכום לא תקין");
      return;
    }
    /* הודעה אינפורמטיבית על תשלום ידני לקופה (הכרעת עדן 1.1.2027):
       «בפועל» מתחת לתשלום השמור כבר לא שובר כלום — ההפרש יירשם
       כהפרשה שלו; אומרים לו את זה לפני השמירה. */
    const editedSession = db.sessions.find((s) => s.id === sessionId);
    const warning = editedSession ? potActualEditWarning(editedSession, v) : null;
    if (warning && !window.confirm(warning)) return;
    if (!commit) return;
    /* B6 (סבב תיקון): גם עריכת "בפועל" רצה דרך CAS כשהוא מחווט. */
    if (typeof onPotEdit === "function") {
      if (!(await onPotEdit(sessionId, (s) => withActual(s, v)))) {
        alert("הערך לא נשמר (בעיית רשת או התנגשות). העורך נשאר פתוח — נסה שוב בעוד רגע.");
        return;
      }
    } else {
      commit({
        ...db,
        sessions: db.sessions.map((s) => (s.id === sessionId ? withActual(s, v) : s)),
      });
      // כמו savePot (4.6): כשל שטיפה = העורך נשאר פתוח עם הודעה
      if ((await flushStore().catch(() => false)) === false) {
        alert("הערך נשמר במכשיר אבל לא הגיע לענן (בעיית רשת או התנגשות). העורך נשאר פתוח — נסה שוב בעוד רגע.");
        return;
      }
    }
    setEditingActualId(null);
    setActualValue("");
  };

  const stat = (label, value, sub, accent = false) => (
    <div
      style={{
        background: C.feltDeep,
        border: `1px solid ${accent ? `${C.brass}66` : C.line}`,
        borderRadius: 10,
        padding: "10px 12px",
        flex: "1 1 0",
        minWidth: 100,
      }}
    >
      <div style={{ fontSize: 13, color: C.dim, marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 800, color: accent ? C.brass : C.cream, fontVariantNumeric: "tabular-nums" }}>
        {fmtMoney(value)}
      </div>
      {sub && <div style={{ fontSize: 13, color: C.dim, marginTop: 2 }}>{sub}</div>}
    </div>
  );

  const editBtnStyle = {
    background: "transparent",
    color: C.brass,
    border: `1px solid ${C.line}`,
    borderRadius: 8,
    padding: "2px 8px",
    fontSize: 13,
    cursor: "pointer",
    fontFamily: "inherit",
    marginInlineStart: 4,
  };
  const inputStyle = {
    width: 80,
    background: C.feltDeep,
    color: C.cream,
    border: `1px solid ${C.brass}`,
    borderRadius: 8,
    padding: "2px 8px",
    fontFamily: "inherit",
    fontSize: 16,
  };
  const saveBtnStyle = {
    background: C.brass,
    color: C.feltDeep,
    border: "none",
    borderRadius: 8,
    padding: "6px 12px",
    minHeight: 28,
    fontSize: 13,
    fontWeight: 700,
    cursor: "pointer",
    fontFamily: "inherit",
  };
  const cancelBtnStyle = {
    background: "transparent",
    color: C.dim,
    border: `1px solid ${C.line}`,
    borderRadius: 8,
    padding: "6px 12px",
    minHeight: 28,
    fontSize: 13,
    cursor: "pointer",
    fontFamily: "inherit",
  };

  const amountEditor = ({ value, onChange, onSave, onCancel }) => (
    <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
      <input
        type="number"
        value={value}
        onChange={(ev) => onChange(ev.target.value)}
        aria-label="סכום קופה לעריכה"
        style={inputStyle}
      />
      <button type="button" onClick={onSave} style={saveBtnStyle}>
        שמור
      </button>
      <button type="button" onClick={onCancel} style={cancelBtnStyle}>
        ביטול
      </button>
    </span>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* סטטיסטיקת הכסף של עדן (6.12.2026): הרווח שלו בפועל — מופרד
          לחלוטין מכספי הקופה שמתחתיו. כספי קופה לעולם לא נספרים כרווח. */}
      <div style={{ fontSize: 16, fontWeight: 800, color: C.brass }}>
        💼 הכסף שלי — בנפרד מכספי הקופה
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {stat("הרווחתי בפועל (סה״כ)", money.profit, "רווח מהג'יטונים בלבד · בלי שאריות", true)}
      </div>

      {money.months.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          {money.months.map((m) => (
            <div
              key={m.month}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontSize: 13,
                color: C.dim,
                padding: "2px 2px",
              }}
            >
              <span>
                חודש {m.month.slice(5)}/{m.month.slice(0, 4)} · {m.nights} ערבים
              </span>
              <b style={{ color: C.cream, fontVariantNumeric: "tabular-nums" }}>{fmtMoney(m.profit)}</b>
            </div>
          ))}
        </div>
      )}

      <div style={{ fontSize: 16, fontWeight: 800, color: C.brass }}>
        💰 קופת חיסכון — דשבורד מנהל
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {stat("יתרה בפועל", overview.balance, "המזומן שבקופה — היתרה הראשית", true)}
        {stat("הופקד סה״כ", overview.totalActual, "מההפקדות בפועל בלבד")}
        {stat("נרשם סה״כ", overview.totalRecorded, "ה־5% הרשמי מכל הערבים")}
        {stat("נמשך", overview.withdrawn)}
        {overview.totalPotAllocations > 0 &&
          stat("הופרש אליך מהקופה", overview.totalPotAllocations, "הורדות קופה אחרי חלוקה — ההפרש נרשם כהפרשה שלך")}
      </div>

      <div style={{ fontSize: 13, color: C.dim, lineHeight: 1.6 }}>
        הקופה היא ה־5% מהקניות של כל ערב (הסכום ה&quot;רשום&quot;) — היא נשמרת תמיד
        במלואה. &quot;בפועל&quot; הוא כמה מזומן באמת נשמר (ברירת מחדל: הרשום מעוגל
        למטה לכפולת־5); אם נשמר סכום אחר, עורכים אותו כאן. ההפרש בין הרשום
        לבפועל הוא שארית שלך, לא כסף של הקופה. פער של ערב (חוסר או עודף
        במאזן) מוצג בנפרד ולעולם לא יורד מהקופה — חוסר מתחלק בין המרוויחים
        בחלוקת ההעברות.
      </div>

      {overview.evenings.length === 0 ? (
        <div style={{ color: C.dim, fontSize: 13 }}>אין ערבים עדיין.</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {overview.evenings.map((e) => (
            <div
              key={e.id}
              style={{
                background: C.card,
                border: `1px solid ${C.line}`,
                borderRadius: 10,
                padding: "10px 12px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 6,
                }}
              >
                <b style={{ fontSize: 14 }}>ערב {e.date}</b>
                <span style={{ fontSize: 13, color: C.dim }}>
                  אתה: {fmtMoney(e.edenGross)} גולמי → משלם {fmtMoney(e.edenPaid)}
                  {e.edenWon > 0 && ` · מקבל ${fmtMoney(e.edenWon)}`}
                </span>
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 12,
                  alignItems: "center",
                  fontSize: 13,
                  flexWrap: "wrap",
                }}
              >
                {editingId === e.id ? (
                  <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <span style={{ color: C.dim }}>רשום:</span>
                    {amountEditor({
                      value: potValue,
                      onChange: setPotValue,
                      onSave: () => savePot(e.id),
                      onCancel: () => {
                        setEditingId(null);
                        setPotValue("");
                      },
                    })}
                  </span>
                ) : (
                  <span style={{ color: C.cream }}>
                    רשום:{" "}
                    <b style={{ fontVariantNumeric: "tabular-nums" }}>{fmtMoney(e.recorded)}</b>{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(e.id);
                        setPotValue(String(e.recorded));
                      }}
                      style={editBtnStyle}
                    >
                      ערוך
                    </button>
                  </span>
                )}
                {editingActualId === e.id ? (
                  <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <span style={{ color: C.dim }}>בפועל:</span>
                    {amountEditor({
                      value: actualValue,
                      onChange: setActualValue,
                      onSave: () => savePotActual(e.id),
                      onCancel: () => {
                        setEditingActualId(null);
                        setActualValue("");
                      },
                    })}
                  </span>
                ) : (
                  <span style={{ color: C.cream }}>
                    בפועל:{" "}
                    <b style={{ fontVariantNumeric: "tabular-nums" }}>{fmtMoney(e.actual)}</b>{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setEditingActualId(e.id);
                        setActualValue(String(e.actual));
                      }}
                      style={editBtnStyle}
                    >
                      ערוך
                    </button>
                  </span>
                )}
                <span style={{ color: C.dim }}>
                  פער הערב: {fmtGap(e.gap)}₪
                </span>
              </div>
              {e.actual !== e.recorded && (
                <div style={{ fontSize: 13, color: C.dim, marginTop: 4 }}>
                  נשמרו בפועל {fmtMoney(e.actual)} מתוך {fmtMoney(e.recorded)} רשומים — היתרה
                  הראשית עוקבת אחרי ה&quot;בפועל&quot;.
                </div>
              )}
              {e.potAllocation > 0 && (
                <div style={{ fontSize: 13, color: C.dim, marginTop: 4 }}>
                  הופרשו אליך {fmtMoney(e.potAllocation)} מהקופה
                  {e.potAllocationFrom ? ` (מהתשלום של ${e.potAllocationFrom})` : ""} — תשלום
                  הקופה השמור היה גבוה מהסכום הסופי, וההפרש נרשם כהפרשה שלך.
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
