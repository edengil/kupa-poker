"use client";

import { AlertTriangle, CheckCircle2 } from "../icons";
import { C } from "@/lib/poker/colors";
import { r2 } from "@/lib/poker/helpers";
import { fmtAmount } from "@/lib/poker/format";
import { brassCta, brassCtaMuted } from "@/lib/poker/festive";
import { labelAction } from "@/lib/liveActionLog";

/** מאזן יציאות, סיום הערב, ויומן הביטולים לפני החלוקה.
 *  השוואת הג'יטונים היא חולקו מול חזרו בלבד (עדן, 6.12): potChips הוא
 *  סך הג'יטונים שחולקו לשחקנים (95 לכל קניית ₪50 כשהקופה דלוקה), בלי
 *  שום קשר לקופת החיסכון או לטיפים — הטיפים בתוך היציאות, והקופה היא
 *  שורת כסף נפרדת. חריגה לכאן או לכאן היא עניין של ספירה, לא של הקופה. */
export function LiveDistributionPanel({
  anyCash,
  cashSumChips,
  potChips,
  cps,
  canFinish,
  onFinish,
  actionLog,
  onUndo,
  onCancelGame,
}) {
  const chipsDiff = cashSumChips - potChips;
  const diffShekels = fmtAmount(Math.abs(r2(chipsDiff / cps)));
  return (
    <>
      {anyCash && (
        <div
          style={{
            marginTop: 10,
            background: C.card,
            border: `1px solid ${chipsDiff === 0 ? C.line : C.brass}`,
            borderRadius: 12,
            padding: 13,
            fontSize: 13.5,
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              marginBottom: 6,
            }}
          >
            <span style={{ color: C.dim }}>ג&apos;יטונים — יצא / חולק</span>
            <b
              style={{
                fontVariantNumeric: "tabular-nums",
                color: chipsDiff === 0 ? C.cream : C.brass,
              }}
            >
              {cashSumChips} / {potChips}
            </b>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 7,
              color: chipsDiff === 0 ? C.win : C.brass,
              fontWeight: 600,
            }}
          >
            {chipsDiff === 0 ? (
              <CheckCircle2 size={16} />
            ) : (
              <AlertTriangle size={16} />
            )}
            {chipsDiff === 0
              ? "מאוזן — כל הג'יטונים שחולקו חזרו"
              : chipsDiff > 0
                ? `חזרו ${chipsDiff} ג'יטונים יותר ממה שחולקו — פער פלוס ${diffShekels}₪ · בדקו ריבאי שלא נרשם או ספירת יציאה`
                : `חסרים ${-chipsDiff} ג'יטונים מהחלוקה — פער חוסר ${diffShekels}₪`}
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={onFinish}
        disabled={!canFinish}
        data-testid="live-finish"
        aria-label="סיים ערב"
        style={{
          ...(canFinish ? brassCta : brassCtaMuted),
          width: "100%",
          marginTop: 12,
          padding: 14,
          borderRadius: 12,
          fontSize: 16,
          cursor: canFinish ? "pointer" : "not-allowed",
        }}
      >
        סיים · שמור · שלח סיכום
      </button>
      {!canFinish && (
        <p role="status" style={{ color: C.dim, fontSize: 13 }}>
          יש להשלים ג׳יטונים ביציאה לכל השחקנים, כולל 0 למי שהפסיד הכול.
        </p>
      )}
      {actionLog.length > 0 && (
        <details style={{ marginTop: 10, color: C.dim, fontSize: 13 }}>
          <summary style={{ cursor: "pointer" }}>יומן פעולות ({actionLog.length})</summary>
          <ul style={{ margin: "8px 0 0", paddingInlineStart: 18, lineHeight: 1.7 }}>
            {[...actionLog].reverse().slice(0, 8).map((a) => (
              <li key={a.id}>{labelAction(a)}</li>
            ))}
          </ul>
        </details>
      )}
      <div
        style={{
          marginTop: 10,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          fontSize: 13,
          color: C.dim,
        }}
      >
        <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <CheckCircle2 size={13} color={C.win} />
          המשחק נשמר אוטומטית
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {actionLog.length > 0 && (
            <button
              type="button"
              onClick={onUndo}
              title={labelAction(actionLog[actionLog.length - 1])}
              data-testid="live-undo"
              aria-label="בטל אחרון"
              style={{
                background: "none",
                border: "none",
                color: C.brass,
                fontSize: 13,
                cursor: "pointer",
                textDecoration: "underline",
                fontFamily: "inherit",
              }}
            >
              בטל אחרון
            </button>
          )}
          <button
            onClick={onCancelGame}
            style={{
              background: "none",
              border: "none",
              color: C.loss,
              fontSize: 13,
              cursor: "pointer",
              textDecoration: "underline",
              fontFamily: "inherit",
            }}
          >
            בטל משחק
          </button>
        </span>
      </div>
    </>
  );
}
