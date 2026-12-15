"use client";

import React from "react";
import { C } from "@/lib/poker/colors";
import { Send, Copy, CheckCircle2 } from "./icons";
import { brassCta } from "@/lib/poker/festive";

/**
 * תצוגת התצוגה־המקדימה ופעולות השליחה/ההעתקה של עורך החלוקה הידנית:
 * פירוט החלוקה וההודעה שתישלח לקבוצה (תצוגה בלבד), העתקת הפירוט,
 * שליחת לינק ההזמנה ושליחת עדכון לקבוצה.
 * רכיב מציג בלבד: הידיות send/copy/sendUpdate וכל מצבי
 * sending/sent/updateSending/updateSent/copied נשארים בבעלות ה־hook
 * והאב ומגיעים כ־props (ערכים + callbacks), בלי state פנימי.
 * כפתור העדכון מוצג רק כשהאב העביר hasSendUpdate (יש onSendUpdate).
 */
export function SettlementSendActions({
  settlementText,
  inviteText,
  err,
  copied,
  sending,
  sent,
  updateSending,
  updateSent,
  hasSendUpdate,
  onCopy,
  onSend,
  onSendUpdateClick,
}) {
  return (
    <>
      <div style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 12, color: C.dim, marginBottom: 6 }}>תצוגה מקדימה (רק אצלך)</div>
        <pre
          dir="rtl"
          style={{
            margin: 0,
            whiteSpace: "pre-wrap",
            fontFamily: "inherit",
            fontSize: 13,
            lineHeight: 1.6,
            background: C.feltDeep,
            borderRadius: 12,
            padding: 12,
            border: `1px solid ${C.line}`,
          }}
        >
          {settlementText}
        </pre>
        <details style={{ marginTop: 8 }} data-testid="settlement-group-preview">
          <summary style={{ cursor: "pointer", color: C.dim, fontSize: 12 }}>
            ההודעה שתישלח לקבוצה
          </summary>
          <pre
            dir="rtl"
            style={{
              margin: "6px 0 0",
              whiteSpace: "pre-wrap",
              fontFamily: "inherit",
              fontSize: 13,
              lineHeight: 1.6,
              background: C.feltDeep,
              borderRadius: 12,
              padding: 12,
              border: `1px solid ${C.line}`,
            }}
          >
            {inviteText}
          </pre>
        </details>
      </div>

      {/* בלי role=alert כאן — ההתראה האחת של המודל היא זו שליד הטופס
          (שני alerts שברו strict-mode ב־e2e של נעילת החלטה 4). */}
      {err && (
        <p style={{ color: C.loss, fontSize: 13 }}>
          {err}
        </p>
      )}

      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <button
          type="button"
          onClick={() => onCopy(settlementText)}
          style={{
            flex: 1,
            padding: 12,
            borderRadius: 12,
            border: `1px solid ${C.line}`,
            background: "transparent",
            color: C.cream,
            fontFamily: "inherit",
            fontWeight: 600,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
          }}
        >
          <Copy size={16} />
          {copied ? "הועתק" : "העתק פירוט"}
        </button>
        <button
          type="button"
          disabled={sending}
          data-testid="settlement-send-invite"
          onClick={async () => {
            await onSend(inviteText);
          }}
          style={{
            ...brassCta,
            flex: 1.6,
            padding: 12,
            borderRadius: 12,
            opacity: sending ? 0.7 : 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
          }}
        >
          {sent ? <CheckCircle2 size={16} /> : <Send size={16} />}
          {sent ? "אושר ונשלח" : sending ? "שולח…" : "אשר ושלח לינק"}
        </button>
      </div>

      {hasSendUpdate ? (
        <button
          type="button"
          disabled={updateSending || sending}
          data-testid="settlement-send-update"
          onClick={onSendUpdateClick}
          style={{
            width: "100%",
            marginTop: 8,
            padding: 12,
            borderRadius: 12,
            border: `1px solid ${C.brass}`,
            background: updateSent ? C.win : "transparent",
            color: updateSent ? "#06301B" : C.brass,
            fontFamily: "inherit",
            fontWeight: 700,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            opacity: updateSending ? 0.7 : 1,
          }}
        >
          {updateSent ? <CheckCircle2 size={16} /> : <Send size={16} />}
          {updateSent ? "העדכון נשלח לקבוצה" : updateSending ? "שולח עדכון…" : "שלח עדכון לקבוצה"}
        </button>
      ) : null}
    </>
  );
}
