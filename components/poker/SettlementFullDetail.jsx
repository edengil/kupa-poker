"use client";

import React from "react";
import { C } from "@/lib/poker/colors";

/**
 * כפתור «שלח גם פירוט מלא לקבוצה (ישן)» של עורך החלוקה הידנית.
 * רכיב מציג בלבד, בלי state פנימי. שערי כלל 3 נשארים ב־LiveSettlementBuilder:
 * האב הוא שמחשב את canSendFullDetail מ־settlementApproved ומ־amountsApproved
 * ובונה את טקסט הפירוט המלא בתוך onSendFullDetail — הרכיב לא מקבל את דגלי
 * האישור עצמם ולא שום נתון פירוט (לא settlementText ולא inviteUrl).
 */
export function SettlementFullDetail({
  sending,
  canSendFullDetail,
  onSendFullDetail,
}) {
  return (
    <button
      type="button"
      disabled={sending || !canSendFullDetail}
      title={
        canSendFullDetail
          ? undefined
          : "פירוט מלא לקבוצה — רק אחרי אישור צפייה ואישור סכומים לערב (כלל 3)"
      }
      onClick={onSendFullDetail}
      style={{
        width: "100%",
        marginTop: 8,
        padding: 10,
        borderRadius: 12,
        border: "none",
        background: "transparent",
        color: C.dim,
        fontFamily: "inherit",
        fontSize: 12,
        textDecoration: "underline",
        cursor: canSendFullDetail ? "pointer" : "not-allowed",
        opacity: canSendFullDetail ? 1 : 0.45,
      }}
    >
      שלח גם פירוט מלא לקבוצה (ישן)
    </button>
  );
}
