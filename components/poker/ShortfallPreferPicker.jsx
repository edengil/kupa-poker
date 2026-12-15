"use client";

import React from "react";
import { C } from "@/lib/poker/colors";

/**
 * הודעת העריכה + בחירת מועדפי החוסר של עורך החלוקה הידנית.
 * רכיב מציג בלבד: props = ערכים + callbacks, בלי state פנימי.
 * תנאי ההצגה של כל בלוק נשמרים כמות שהיו ב־LiveSettlementBuilder,
 * והרכיב נטען באב רק כשאחד מהם מתקיים.
 */
export function ShortfallPreferPicker({
  notice,
  shortfall,
  winnerNames,
  prefer,
  onTogglePrefer,
}) {
  return (
    <>
      {notice ? (
        <div
          role="note"
          data-testid="settlement-edit-notice"
          style={{
            border: `1px solid ${C.brass}66`,
            borderRadius: 14,
            padding: 12,
            marginBottom: 14,
            background: `${C.brass}14`,
            color: C.cream,
            fontSize: 13,
            lineHeight: 1.6,
            whiteSpace: "pre-line",
          }}
        >
          {notice}
        </div>
      ) : null}

      {shortfall > 0 && winnerNames.length > 0 && (
        <div
          data-testid="shortfall-prefer"
          style={{
            border: `1px solid ${C.brass}66`,
            borderRadius: 14,
            padding: 12,
            marginBottom: 14,
            background: `${C.brass}14`,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6, color: C.brass }}>
            חוסר {shortfall}₪ — למי לשמור יותר?
          </div>
          <div style={{ fontSize: 12, color: C.dim, marginBottom: 8, lineHeight: 1.45 }}>
            מי שמסומן ייפגע פחות מהחוסר; השאר יישאו קודם.
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {winnerNames.map((name) => {
              const on = prefer.includes(name);
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => onTogglePrefer(name)}
                  style={{
                    padding: "8px 10px",
                    borderRadius: 20,
                    border: `1px solid ${on ? C.brass : C.line}`,
                    background: on ? `${C.brass}33` : C.feltDeep,
                    color: C.cream,
                    fontFamily: "inherit",
                    fontSize: 13,
                    cursor: "pointer",
                  }}
                >
                  {on ? "★ " : ""}
                  {name}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
