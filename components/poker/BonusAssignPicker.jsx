"use client";

import React from "react";
import { C } from "@/lib/poker/colors";
import { fmtAmount } from "@/lib/poker/format";
import { ceil5 } from "@/lib/settlement";

/**
 * תוספות־עדן של עורך החלוקה (בקשת עדן): עדן מוסיף סכום לשחקן נבחר
 * מכיסו — חלקו בחלוקה קטן בדיוק בסך התוספות. רכיב מציג בלבד, באותם
 * דפוסים של בורר שיוך החוסר: שדות לא־מבוקרים שמתחייבים ב־blur/Enter,
 * בלי state פנימי. תנאי ההצגה (עידן־קופה + עדן בערב) נשאר
 * ב־LiveSettlementBuilder; בלגאסי הרכיב לא נטען.
 *
 * הסכומים מוצגים ונמדדים כפי שה־resolver צורך אותם: כל תוספת מתעגלת
 * למעלה לכפולת־5 (§8.5), ועדן מממן את הערך המעוגל. "זמין" הוא יתרתו
 * החיובית של עדן בחלוקה לפני התוספות (bonusCheck מ־lib/bonusAssign,
 * מחושב ב־useSettlementEditorState מול אותן יתרות של ה־resolver).
 */
export function BonusAssignPicker({
  playerNames,
  balanceOf,
  bonuses,
  bonusCheck,
  bonusNonce,
  onSetPlayerBonus,
  onClearBonuses,
}) {
  /* רק תוספת חיה (על יעד תקף) נחשבת "יש תוספות": מפה שכולה ערכים
     מתים שקולה למפה ריקה גם בתצוגה — בלי שורת סך ובלי כפתור ניקוי. */
  const hasBonuses = playerNames.some((n) => (bonuses || {})[n] > 0);
  const over = bonusCheck && !bonusCheck.ok && bonusCheck.total > 0;
  return (
    <div
      data-testid="bonus-assign"
      style={{
        border: `1px solid ${C.brass}66`,
        borderRadius: 14,
        padding: 12,
        marginBottom: 14,
        background: `${C.brass}14`,
      }}
    >
      <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 6, color: C.brass }}>
        תוספת משלך לשחקן
      </div>
      <div style={{ fontSize: 13, color: C.dim, marginBottom: 8, lineHeight: 1.45 }}>
        אפשר להוסיף סכום לשחקן על חשבונך: הסכום יורד מהחלק שלך בחלוקה ומתווסף לשחקן.
        זמין לך מהחלוקה: {fmtAmount(bonusCheck?.available ?? 0)}₪. סכום מתעגל למעלה לכפולת־5, כמו
        בשאר החלוקה.
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {playerNames.map((name) => (
          <div
            key={name}
            style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}
          >
            <span style={{ fontSize: 13, color: C.cream, minWidth: 92 }}>{name}</span>
            <input
              key={`${name}:${bonuses[name] || 0}:${bonusNonce}`}
              defaultValue={bonuses[name] || ""}
              inputMode="numeric"
              placeholder="0"
              aria-label={`תוספת ל${name}`}
              data-testid={`bonus-${name}`}
              onBlur={(e) => onSetPlayerBonus(name, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              style={{
                width: 84,
                padding: "6px 10px",
                borderRadius: 10,
                border: `1px solid ${bonuses[name] ? C.brass : C.line}`,
                background: C.feltDeep,
                color: C.cream,
                fontFamily: "inherit",
                fontSize: 13,
              }}
            />
            <span style={{ fontSize: 13, color: C.dim }}>
              ₪ · נטו {fmtAmount(balanceOf(name))}₪
              {bonuses[name] && ceil5(bonuses[name]) !== bonuses[name]
                ? ` · יתווספו ${fmtAmount(ceil5(bonuses[name]))}₪`
                : ""}
            </span>
          </div>
        ))}
      </div>

      <div data-testid="bonus-status" style={{ marginTop: 10 }}>
        {!hasBonuses && (
          <div style={{ fontSize: 13, color: C.dim }}>
            אין תוספות — החלוקה רגילה, בלי כסף נוסף ממך.
          </div>
        )}
        {hasBonuses && bonusCheck?.ok && (
          <div style={{ fontSize: 13, fontWeight: 700, color: C.win }}>
            ✓ סך התוספות: {fmtAmount(bonusCheck.total)}₪ על חשבונך — יישארו לך{" "}
            {fmtAmount(bonusCheck.available - bonusCheck.total)}₪ מהחלק שלך.
          </div>
        )}
        {over && (
          <div role="alert" style={{ fontSize: 13, fontWeight: 700, color: C.loss }}>
            {bonusCheck.error}
          </div>
        )}
      </div>

      {hasBonuses && (
        <button
          type="button"
          data-testid="bonus-assign-clear"
          onClick={onClearBonuses}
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
          נקה תוספות — חזרה לחלוקה רגילה
        </button>
      )}
    </div>
  );
}
