"use client";

import React from "react";
import { C } from "@/lib/poker/colors";
import { fmtAmount } from "@/lib/poker/format";
import { brassCta } from "@/lib/poker/festive";

/**
 * טופס הוספת תשלום ידני של עורך החלוקה: בחירת חייב, בחירת מקבל וסכום.
 * רכיב מציג בלבד: מצב הטופס והידיות נשארים בבעלות ה־hook והאב ומגיעים
 * כ־props (ערכים + callbacks), בלי state פנימי. תנאי ההצגה הפנימיים
 * (אין חובות / נבחר חייב) נשמרים כמות שהיו ב־LiveSettlementBuilder.
 */
export function ManualPaymentForm({
  debtors,
  creditors,
  fromName,
  toName,
  amount,
  sel,
  onSelectDebtor,
  onPickCreditor,
  onAmountChange,
  onAddPayment,
}) {
  return (
    <>
      {debtors.length === 0 ? (
        <p role="status" style={{ color: C.win, fontWeight: 600 }}>
          הכול סגור — אין חובות פתוחים.
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
          <div style={{ fontSize: 13, color: C.dim }}>מי שצריך לשלם — בחר כדי לשייך מקבל</div>
          {debtors.map((d) => (
            <button
              key={d.name}
              type="button"
              onClick={() => onSelectDebtor(d.name)}
              style={{
                textAlign: "start",
                padding: "10px 12px",
                borderRadius: 12,
                border: `1px solid ${fromName === d.name ? C.brass : C.line}`,
                background: fromName === d.name ? `${C.brass}22` : C.feltDeep,
                color: C.cream,
                fontFamily: "inherit",
                cursor: "pointer",
                display: "flex",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <span>{d.name}</span>
              <b style={{ color: C.loss }}>{fmtAmount(d.owe)}₪</b>
            </button>
          ))}
        </div>
      )}

      {fromName && creditors.length > 0 && (
        <div
          style={{
            border: `1px solid ${C.line}`,
            borderRadius: 14,
            padding: 12,
            marginBottom: 14,
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 600 }}>{fromName} יעביר למי?</div>
          <label style={{ fontSize: 13, color: C.dim }}>
            מקבל
            <select
              aria-label="בחירת מקבל"
              value={toName}
              onChange={(e) => onPickCreditor(e.target.value)}
              style={{ ...sel, marginTop: 4 }}
            >
              {creditors.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name} · נותר {fmtAmount(c.due)}₪
                </option>
              ))}
            </select>
          </label>
          <label style={{ fontSize: 13, color: C.dim }}>
            סכום (₪)
            <input
              inputMode="numeric"
              aria-label="סכום העברה"
              value={amount}
              onChange={(e) => onAmountChange(e.target.value.replace(/\D/g, ""))}
              style={{ ...sel, marginTop: 4 }}
            />
          </label>
          <button type="button" onClick={onAddPayment} style={{ ...brassCta, width: "100%", padding: 12, borderRadius: 12 }}>
            רשום העברה
          </button>
        </div>
      )}
    </>
  );
}
