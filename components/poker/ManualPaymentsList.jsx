"use client";

import React from "react";
import { C } from "@/lib/poker/colors";
import { fmtAmount } from "@/lib/poker/format";

/**
 * רשימת התשלומים הידניים של עורך החלוקה: עריכת סכום inline וביטול אחרונה.
 * רכיב מציג בלבד: הרשימה, editNonce והידיות נשארים בבעלות ה־hook והאב
 * ומגיעים כ־props (ערכים + callbacks), בלי state פנימי. תנאי ההצגה
 * (יש תשלומים) נשאר ב־LiveSettlementBuilder.
 */
export function ManualPaymentsList({
  manualPayments,
  editNonce,
  onUndoLastManual,
  onEditManualPayment,
}) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ fontSize: 13, color: C.dim }}>נרשם ידנית</div>
        <button
          type="button"
          onClick={onUndoLastManual}
          style={{
            background: "none",
            border: "none",
            color: C.brass,
            fontSize: 13,
            cursor: "pointer",
            fontFamily: "inherit",
          }}
        >
          בטל אחרונה
        </button>
      </div>
      <ul style={{ margin: "6px 0 0", paddingInlineStart: 18, lineHeight: 1.7, fontSize: 13 }}>
        {manualPayments.map((p) => (
          <li key={p.id}>
            {p.from} → {p.to} ·{" "}
            {p.fromSplit ? (
              <>{fmtAmount(p.amount)}₪</>
            ) : (
              <input
                key={`${p.id}:${p.amount}:${editNonce}`}
                defaultValue={p.amount}
                inputMode="numeric"
                aria-label={`סכום העברה ${p.from} אל ${p.to}`}
                data-testid="manual-payment-amount"
                onBlur={(e) => onEditManualPayment(p, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                style={{
                  width: 72,
                  padding: "2px 8px",
                  borderRadius: 8,
                  border: `1px solid ${C.line}`,
                  background: C.feltDeep,
                  color: C.cream,
                  fontFamily: "inherit",
                  fontSize: 13,
                }}
              />
            )}
            {!p.fromSplit && <>₪</>}
          </li>
        ))}
      </ul>
      <div style={{ fontSize: 13, color: C.dim, marginTop: 4 }}>
        אפשר לשנות סכום של העברה רשומה — הקלידו סכום חדש בשדה והיתרות יתעדכנו.
      </div>
    </div>
  );
}
