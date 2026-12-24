"use client";

import React from "react";
import { C } from "@/lib/poker/colors";
import { fmtAmount } from "@/lib/poker/format";

/**
 * בחירת כיווני העיגול של עורך החלוקה הידנית (עידן־קופה).
 * רכיב מציג בלבד: props = ערכים + callbacks, בלי state פנימי.
 * תנאי ההצגה (potEra + שחקנים עם יתרה) נשאר ב־LiveSettlementBuilder.
 */
export function RoundingDirsPicker({
  dirPlayerNames,
  dirs,
  finalAmountOf,
  onSetPlayerDir,
}) {
  return (
    <div
      data-testid="rounding-dirs"
      style={{
        border: `1px solid ${C.line}`,
        borderRadius: 14,
        padding: 12,
        marginBottom: 14,
      }}
    >
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6, color: C.cream }}>
        כיוון עיגול — הסכום שכל שחקן מעביר בפועל
      </div>
      <div style={{ fontSize: 13, color: C.dim, marginBottom: 8, lineHeight: 1.45 }}>
        «אוטומטי» הוא הכלל הרגיל. «למעלה» — הסכום מתעגל כלפי מעלה: זוכה מקבל יותר, חייב
        משלם יותר. «למטה» — הסכום מתעגל כלפי מטה: זוכה מקבל פחות, חייב משלם פחות. ההפרש
        נספג בשארית שלך.
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {dirPlayerNames.map((name) => {
          const cur = dirs[name] || "auto";
          const net = finalAmountOf(name);
          const amountLabel =
            net > 0 ? `יקבל ${fmtAmount(net)}₪` : net < 0 ? `ישלם ${fmtAmount(-net)}₪` : "סגור";
          return (
            <div
              key={name}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <span style={{ fontSize: 13, color: C.cream, minWidth: 92 }}>{name}</span>
              <div
                role="group"
                aria-label={`כיוון עיגול — ${name}`}
                style={{ display: "flex", gap: 4 }}
              >
                {[
                  ["auto", "אוטומטי"],
                  ["up", "למעלה"],
                  ["down", "למטה"],
                ].map(([value, label]) => {
                  const on = cur === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      data-testid={`dir-${value}`}
                      aria-pressed={on}
                      onClick={() => onSetPlayerDir(name, value)}
                      style={{
                        padding: "6px 10px",
                        borderRadius: 16,
                        border: `1px solid ${on ? C.brass : C.line}`,
                        background: on ? `${C.brass}33` : C.feltDeep,
                        color: C.cream,
                        fontFamily: "inherit",
                        fontSize: 13,
                        cursor: "pointer",
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <span style={{ fontSize: 13, color: C.dim }}>{amountLabel}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
