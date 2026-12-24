"use client";

import React from "react";
import { C } from "@/lib/poker/colors";
import { fmtAmount } from "@/lib/poker/format";

/**
 * שיוך חוסר ידני של עורך החלוקה (בקשת עדן): סכום החוסר הכולל בולט,
 * ועדן בוחר אילו זוכים יישאו בו ובאיזה סכום כל אחד. רכיב מציג בלבד:
 * props = ערכים + callbacks, בלי state פנימי (שדות הסכום לא־מבוקרים,
 * מתחייבים ב־blur/Enter כמו עריכת העברה ידנית). תנאי ההצגה (עידן־קופה
 * + חוסר + זוכים) נשאר ב־LiveSettlementBuilder; בלגאסי הרכיב לא נטען.
 *
 * הכיסוי (coverage, מ־lib/shortfallAssign) נמדד בעולם המעוגל שבו
 * החלוקה רצה: היעד הוא ceil5 של החוסר שהמנוע מדווח, וכל סכום שיוך
 * נספר אחרי ceil5 — כי ככה ה־resolver צורך את המפה (§8.5).
 */
export function ShortfallAssignPicker({
  shortfall,
  winnerNames,
  grossOf,
  assign,
  coverage,
  assignNonce,
  onSetPlayerAssign,
  onClearAssign,
}) {
  /* רק שיוך חי (על זוכה בפועל) נחשב "יש שיוך": מפה שכולה ערכים מתים
     שקולה למפה ריקה גם בתצוגה — בלי כפתור ניקוי ובלי שורת מצב. */
  const hasAssign = winnerNames.some((n) => (assign || {})[n] > 0);
  return (
    <div
      data-testid="shortfall-assign"
      style={{
        border: `1px solid ${C.brass}66`,
        borderRadius: 14,
        padding: 12,
        marginBottom: 14,
        background: `${C.brass}14`,
      }}
    >
      <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 6, color: C.brass }}>
        חוסר כולל: {fmtAmount(shortfall)}₪
      </div>
      <div style={{ fontSize: 13, color: C.dim, marginBottom: 8, lineHeight: 1.45 }}>
        ברירת המחדל: החוסר מתחלק אוטומטית בין הזוכים. אפשר לבחור ידנית מי יישא בו וכמה —
        כתבו סכום ליד שם הזוכה. סכום מתעגל למעלה לכפולת־5, כמו בשאר החלוקה. רק זוכים
        יכולים לספוג חוסר.
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {winnerNames.map((name) => (
          <div
            key={name}
            style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}
          >
            <span style={{ fontSize: 13, color: C.cream, minWidth: 92 }}>{name}</span>
            <input
              key={`${name}:${assign[name] || 0}:${assignNonce}`}
              defaultValue={assign[name] || ""}
              inputMode="numeric"
              placeholder="0"
              aria-label={`סכום חוסר — ${name}`}
              data-testid={`assign-${name}`}
              onBlur={(e) => onSetPlayerAssign(name, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              style={{
                width: 84,
                padding: "6px 10px",
                borderRadius: 10,
                border: `1px solid ${assign[name] ? C.brass : C.line}`,
                background: C.feltDeep,
                color: C.cream,
                fontFamily: "inherit",
                fontSize: 13,
              }}
            />
            <span style={{ fontSize: 13, color: C.dim }}>₪ · זכאות {fmtAmount(grossOf(name))}₪</span>
          </div>
        ))}
      </div>

      <div data-testid="shortfall-coverage" style={{ marginTop: 10 }}>
        {coverage.status === "auto" && (
          <div style={{ fontSize: 13, color: C.dim }}>
            מצב אוטומטי — אין שיוך ידני; החוסר מחולק אוטומטית.
          </div>
        )}
        {coverage.status === "exact" && (
          <div style={{ fontSize: 13, fontWeight: 700, color: C.win }}>
            ✓ השיוך מכסה את החוסר במלואו: {fmtAmount(coverage.assigned)}₪ מתוך {fmtAmount(coverage.targetCover)}₪
            {coverage.targetCover !== coverage.target
              ? ` (החוסר ${fmtAmount(coverage.target)}₪ נחתך בפועל ב־${fmtAmount(coverage.targetCover)}₪, בעיגול לחמישיות)`
              : ""}
          </div>
        )}
        {coverage.status === "partial" && (
          <div role="alert" style={{ fontSize: 13, fontWeight: 700, color: C.loss }}>
            שויכו {fmtAmount(coverage.assigned)}₪ מתוך {fmtAmount(coverage.targetCover)}₪ — נותרו {fmtAmount(coverage.remaining)}₪
            בלי שיוך. השארית תחולק אוטומטית בין הזוכים עד שתשלימו את השיוך.
          </div>
        )}
        {coverage.status === "excess" && (
          <div role="alert" style={{ fontSize: 13, fontWeight: 700, color: C.loss }}>
            שויכו {fmtAmount(coverage.assigned)}₪ — {fmtAmount(coverage.excess)}₪ מעבר לחוסר ({fmtAmount(coverage.targetCover)}₪).
            העודף מעבר לחוסר לא ייחתך — רק סכום החוסר עצמו נחתך מהזוכים; הקטינו סכום כדי לכסות בדיוק.
          </div>
        )}
      </div>

      {hasAssign && (
        <button
          type="button"
          data-testid="shortfall-assign-clear"
          onClick={onClearAssign}
          style={{
            marginTop: 10,
            padding: "8px 12px",
            borderRadius: 20,
            border: `1px solid ${C.line}`,
            background: C.feltDeep,
            color: C.cream,
            fontFamily: "inherit",
            fontSize: 13,
            cursor: "pointer",
          }}
        >
          נקה שיוך ידני — חזרה לחלוקה אוטומטית
        </button>
      )}
    </div>
  );
}
