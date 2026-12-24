"use client";

import React, { useMemo, useState } from "react";
import { SavedSettlementEditor } from "./SavedSettlementEditor";
import { SendSettlementLink } from "./SendSettlementLink";
import { C } from "@/lib/poker/colors";
import { festiveCardSoft, festiveGlow, sectionEyebrow } from "@/lib/poker/festive";
import { settlementTextForSession, potActualFor, potRecordedFor, edenNameIn } from "@/lib/nightShare";
import { fmtMoney } from "@/lib/poker/format";
import { isSettlementApproved, isAmountsApproved } from "@/lib/settlementApproval";
import { paymentPlan, markTransfer, markReceipt, markPotPaid } from "@/lib/paymentTracking";
import { withRecordedPot, potEditBlockReason } from "@/lib/poker/potEdits";
import { r2 } from "@/lib/poker/helpers";
import { settlementVersionLabel } from "@/lib/savedSettlement";
import { confirmationStatusText, sessionConfirmations, settlementLinkSummary } from "@/lib/nightConfirmations";
import { latestSession, pastSettlementSessions } from "@/lib/lastSession";
import { allTransfersPaid } from "@/lib/settlementClosed";
import { canMarkTransfer, couplePartner } from "@/lib/paymentAccess";
import { announceSettlementClosed } from "@/lib/announceSettlementClosed";
import { notifyPaymentConfirmed } from "@/lib/poker/notifyTransfersClient";
import { isCashOnly } from "@/lib/settlement";
import { flushStore } from "@/lib/store";
import { AL, canon } from "@/lib/poker/helpers";
import {
  playerOfNightCandidates,
  playerOfNightTally,
  voteForPlayer,
} from "@/lib/poker/playerOfNight";
import { ChevronDown } from "./icons";
import { playerPhone } from "@/lib/poker/phones";
import { StatusChip } from "./ui";

/**
 * כרטיס «חלוקה אחרונה» בראש טאב הטבלה — מי מעביר למי.
 * מחושב תמיד מחדש; גלוי גם לצופים ב־/g/{slug}.
 * onMarkPayment(session, index, paid) — לצופים (RPC); אחרת commit מקומי.
 * collapsible — כותרת שפותחת וסוגרת את הכרטיס (ערבים קודמים מתחילים סגורים).
 */
/* שורת ההפקדה לקופת החיסכון — מנהל בלבד, שורה אחת בלבד (R2): שדה עריכת
   הקופה ("רשום") קשור רק אליה, לא לכל שורה של עדן. הסכום בשורה הוא סכום
   התוכנית (ה"בפועל" אם נערך — R3); הכיתוב מראה רשום/בפועל. */
function PotRow({ session, potTransfer, potPaid, potDiff, potUnderfunded, busy, markPot, editingPot, setEditingPot, potValue, setPotValue, savePot }) {
  if (!potTransfer) return null;
  /* הרשום דרך potRecordedFor (לא השדה הגולמי): ערב עם savings5 ורשומות
     אך בלי שדה שמור מציג את ה־5% המחושב, ובשער POT_START כמו בכל מקום. */
  const pot = potRecordedFor(session);
  const potActual = potActualFor(session);
  return (
    <label
      style={{
        display: "flex",
        gap: 10,
        alignItems: "center",
        padding: "9px 8px",
        borderTop: `1px dashed ${C.brass}55`,
        background: `${C.brass}14`,
        borderRadius: 8,
      }}
    >
      <input
        type="checkbox"
        checked={!!potPaid}
        disabled={busy != null}
        onChange={(e) => markPot(e.target.checked)}
        aria-label={`הפקדה לקופת חיסכון, ${potTransfer.amount} שקלים`}
        style={{ width: 20, height: 20, accentColor: C.win }}
      />
      <span style={{ flex: 1 }}>
        {/* הצגה (הכרעת עדן 6.12.2026): כסף הקופה עובר תמיד לעדן ונשמר
            אצלו — נושא שאינו עדן מוצג כמעביר אליו; עדן כנושא שומר בעצמו. */}
        {edenNameIn(session) && canon(potTransfer.from, AL) === canon(edenNameIn(session), AL) ? (
          <>אתה שומר <b>לקופת החיסכון</b></>
        ) : (
          <>{potTransfer.from} מעביר אליך <b>לקופת החיסכון</b></>
        )}
        <span style={{ color: C.brass, fontSize: 13, marginInlineStart: 6 }}>
          (רשום: {fmtMoney(pot)}{potActual !== pot ? ` · בפועל ${fmtMoney(potActual)}` : ""})
        </span>
        {potDiff > 0 && (
          <span style={{ color: C.brass, fontSize: 13, marginInlineStart: 6 }}>
            הפרש קופה אליך: +{fmtMoney(potDiff)}
          </span>
        )}
        {/* מימון־חסר של הקופה (הכרעות 6.12.2026): שורה בולטת למנהל בלבד
            (PotRow נטען רק בנתיב המנהל). המספרים הם funded/planned כפי
            שהחזיר paymentPlan — לא מחושבים כאן מחדש ולא נגזרים
            מ־potTransfer.amount. כש־potUnderfunded הוא null אין שום
            שינוי תצוגה. */}
        {potUnderfunded && (
          <span
            data-testid="pot-underfunded-note"
            style={{ display: "block", marginTop: 3, fontSize: 13, fontWeight: 700, color: "#fca5a5" }}
          >
            הקופה מומנה חלקית: {fmtMoney(potUnderfunded.funded)} מתוך {fmtMoney(potUnderfunded.planned)}
          </span>
        )}
        {!editingPot && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              setPotValue(String(pot));
              setEditingPot(true);
            }}
            style={{
              marginInlineStart: 4,
              fontSize: 13,
              padding: "2px 6px",
              borderRadius: 6,
              cursor: "pointer",
              border: `1px solid ${C.line}`,
              background: "transparent",
              color: C.dim,
            }}
          >
            ערוך רשום
          </button>
        )}
        {editingPot && (
          <span style={{ display: "inline-flex", gap: 4, alignItems: "center", marginInlineStart: 6 }}>
            <input
              type="number"
              value={potValue}
              onChange={(e) => setPotValue(e.target.value)}
              aria-label="סכום קופת חיסכון רשום"
              style={{
                width: 70,
                padding: "0px 6px",
                borderRadius: 6,
                border: `1px solid ${C.line}`,
                background: C.felt,
                color: C.cream,
                fontSize: 16,
              }}
            />
            <button
              type="button"
              onClick={savePot}
              style={{
                fontSize: 13,
                padding: "6px 10px",
                minHeight: 26,
                borderRadius: 6,
                cursor: "pointer",
                border: "none",
                background: C.brass,
                color: C.feltDeep,
                fontWeight: 700,
              }}
            >
              שמור
            </button>
            <button
              type="button"
              onClick={() => setEditingPot(false)}
              style={{
                fontSize: 13,
                padding: "6px 10px",
                minHeight: 26,
                borderRadius: 6,
                cursor: "pointer",
                border: `1px solid ${C.line}`,
                background: "transparent",
                color: C.dim,
              }}
            >
              ביטול
            </button>
          </span>
        )}
      </span>
      <b>{fmtMoney(potTransfer.amount)}</b>
      <StatusChip closed={!!potPaid}>{potPaid ? "נסגר" : "ממתין"}</StatusChip>
    </label>
  );
}

export function LastSettlementCard({
  db,
  commit,
  readOnly = false,
  viewerName = null,
  isAdmin = false,
  sessionId = null,
  onMarkPayment = null,
  onVotePlayer = null,
  onPotEdit = null,
  collapsible = false,
  defaultOpen = true,
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(null);
  const [copiedIdx, setCopiedIdx] = useState(null);
  const [editingPot, setEditingPot] = useState(false);
  const [potValue, setPotValue] = useState("");

  const savePot = async () => {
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
    const sid = sessionId || session?.id;
    if (!sid || !commit) return;
    /* סבב תיקון (בודק 2): עריכת "רשום" מהכרטיס עוברת באותו מסלול משותף
       כמו שני המסכים האחרים — withRecordedPot (הקפאה־מודע, זורע
       frozenPot) ודרך onPotEdit‏/CAS (B6) כשהוא מחווט. כתיבה ישירה של
       savingsPot הייתה עוקפת את ההקפאה ומזיזה תוכנית של ערב סגור. */
    if (typeof onPotEdit === "function") {
      const ok = await onPotEdit(sid, (s) => withRecordedPot(s, v));
      if (!ok) {
        alert("הערך לא נשמר (בעיית רשת או התנגשות). העורך נשאר פתוח — נסה שוב בעוד רגע.");
        return;
      }
    } else {
      commit({
        ...db,
        sessions: db.sessions.map((s) => (s.id === sid ? withRecordedPot(s, v) : s)),
      });
      if ((await flushStore().catch(() => false)) === false) {
        alert("הערך נשמר במכשיר אבל לא הגיע לענן (בעיית רשת או התנגשות). העורך נשאר פתוח — נסה שוב בעוד רגע.");
        return;
      }
    }
    setEditingPot(false);
    setPotValue("");
  };
  const [open, setOpen] = useState(defaultOpen);
  const A = useMemo(() => AL(db), [db]);
  const me = viewerName ? canon(viewerName, A) : null;

  const card = useMemo(() => {
    const session = sessionId
      ? (db?.sessions || []).find((s) => s.id === sessionId) || null
      : latestSession(db?.sessions);
    if (!session) return null;
    const text = settlementTextForSession(session, { manager: isAdmin });
    const isLatest = latestSession(db?.sessions)?.id === session.id;
    return { session, isLatest, text: text || "", ...paymentPlan(session) };
  }, [db?.sessions, sessionId, isAdmin]);

  /* הצבעת שחקן הערב — הקולות על הערב עצמו; צופה מצביע דרך RPC, מנהל דרך commit */
  const potnSession = card?.session || null;
  const potn = useMemo(() => playerOfNightTally(potnSession, A), [potnSession, A]);
  const potnCandidates = useMemo(
    () => playerOfNightCandidates(potnSession, A),
    [potnSession, A]
  );
  const [voting, setVoting] = useState(false);

  if (!card) return null;

  /* שער כלל 3 (25.11.2026): צופה לא רואה את כרטיס החלוקה של ערב שהמנהל
     עוד לא אישר לצפייה. המנהל רואה תמיד. */
  if (!isAdmin && !isSettlementApproved(card.session)) return null;
  /* אישור סכומים נפרד: בלעדיו צופה רואה מי־מעביר־למי בלי סכומים. */
  const amountsVisible = isAdmin || isAmountsApproved(card.session);

  const { session, isLatest, text, transfers, potTransfer, potPaid, potDiff, potUnderfunded, problems } = card;
  const dateLabel = `${session.d}.${session.mo}.${session.y}`;
  const heading = isLatest ? `חלוקה · ערב אחרון · ${dateLabel}` : `חלוקה · ערב ${dateLabel}`;
  const expanded = !collapsible || open;
  const confirmations = sessionConfirmations(session);
  /* סכום היתרה בשורת הסיכום כפוף לאישור הסכומים (כלל 3) כמו שאר הסכומים. */
  const summary = settlementLinkSummary(confirmations?.rows, { amountsApproved: amountsVisible });

  const partner = couplePartner(me, A);
  const isMine = (transfer) => {
    if (!me) return false;
    const from = canon(transfer.from, A);
    return from === me || from === partner;
  };
  const isSelf = (transfer) => me && canon(transfer.from, A) === me;
  const mine = me ? transfers.map((t, i) => ({ t, i })).filter(({ t }) => isMine(t)) : [];
  const others = me ? transfers.map((t, i) => ({ t, i })).filter(({ t }) => !isMine(t)) : transfers.map((t, i) => ({ t, i }));

  const canMark = (!readOnly && !!commit) || typeof onMarkPayment === "function";
  const canEditManual = !readOnly && !!commit;
  const canSendLink = isAdmin || canEditManual;

  const myVote = me ? session.playerOfNightVotes?.[me] : undefined;
  const canVote = !!me && (typeof onVotePlayer === "function" || (!readOnly && !!commit));
  const vote = async (candidate) => {
    if (!canVote || voting) return;
    setVoting(true);
    try {
      if (typeof onVotePlayer === "function") {
        /* השרת משווה לשמות כפי שנשמרו בערב — שולחים את השם הגולמי מהרשומה */
        const rawCandidate =
          (session.entries || []).find((e) => canon(e.name, A) === candidate)?.name ||
          candidate;
        await onVotePlayer(session, rawCandidate, me);
      } else if (commit) {
        const next = voteForPlayer(session, me, candidate, A);
        if (next !== session) {
          commit({
            ...db,
            sessions: db.sessions.map((s) => (s.id === session.id ? next : s)),
          });
          await flushStore();
        }
      }
    } finally {
      setVoting(false);
    }
  };

  const mayToggle = (transfer) => {
    if (!canMark) return false;
    if (!readOnly && commit) return true;
    return canMarkTransfer({ viewerName, transfer, isAdmin, aliases: A });
  };

  /* גל 5 (החלטת עדן 6, ממצא 32): ביטול סימון «התקבל» — החזרת הצד של
     המקבל ל־pending. אותם כללי הרשאה כמו סימון ה־received עצמו:
     המקבל, בן/בת זוגו, או המנהל (ובמסך הבעלים — כמו mayToggle). */
  const mayUnmarkReceived = (transfer) => {
    if (!canMark) return false;
    if (!readOnly && commit) return true;
    if (isAdmin) return true;
    if (!me || !transfer?.to) return false;
    const to = canon(transfer.to, A);
    return me === to || (partner != null && partner === to);
  };

  const unmarkReceived = async (index) => {
    if (!mayUnmarkReceived(transfers[index]) || busy != null) return;
    setBusy(index);
    try {
      const next = markReceipt(session, index, false, viewerName);
      if (typeof onMarkPayment === "function") {
        await onMarkPayment(session, index, false, "received", viewerName);
      } else if (commit && next !== session) {
        commit({
          ...db,
          sessions: db.sessions.map((s) => (s.id === session.id ? next : s)),
        });
        await flushStore();
      }
    } finally {
      setBusy(null);
    }
  };

  const mark = async (index, value) => {
    if (!mayToggle(transfers[index]) || busy != null) return;
    setBusy(index);
    try {
      const next = markTransfer(session, index, value, viewerName);
      /* גל 3ב (ממצא 10): ההתראות מותנות בכך שהסימון נחת בשרת בפועל —
         תוצאת ה־RPC או ה־flush — לא בתקווה המקומית. */
      let persisted = false;
      if (typeof onMarkPayment === "function") {
        persisted = Boolean(await onMarkPayment(session, index, value, "paid", viewerName));
      } else if (commit) {
        commit({
          ...db,
          sessions: db.sessions.map((s) => (s.id === session.id ? next : s)),
        });
        persisted = Boolean(await flushStore());
      }
      if (value && persisted && allTransfersPaid(next)) {
        await announceSettlementClosed(session.id);
      }
      if (value && persisted) {
        // שחקן אישר תשלום — מתריע למנהל
        const t = transfers[index];
        void notifyPaymentConfirmed(session.id, {
          transferIndex: index,
          payerName: viewerName || t?.from,
          payeeName: t?.to,
          amount: t?.amount,
        });
      }
    } finally {
      setBusy(null);
    }
  };

  const markPot = async (value) => {
    if (!isAdmin || !commit || busy != null) return;
    setBusy("pot");
    try {
      const next = markPotPaid(session, value, viewerName);
      if (next !== session) {
        commit({
          ...db,
          sessions: db.sessions.map((s) => (s.id === session.id ? next : s)),
        });
        await flushStore();
      }
    } finally {
      setBusy(null);
    }
  };

  const Row = ({ transfer, index }) => {
    const mineRow = isMine(transfer);
    const statusRow = confirmations?.rows[index];
    const closed = !!statusRow?.closed;
    // חלקו האישי של עדן בהעברה זוגית — רק האדמין רואה (שיראה שהקופה ירדה ממנו)
    let edenShare = null;
    if (isAdmin && transfer.fromSplit && typeof transfer.fromSplit === "object") {
      for (const [n, a] of Object.entries(transfer.fromSplit)) {
        if (canon(n, A) === "עדן גיל") { edenShare = a; break; }
      }
    }
    return (
      <label
        key={index}
        style={{
          display: "flex",
          gap: 10,
          alignItems: "center",
          padding: "9px 0",
          borderBottom: `1px solid ${C.line}`,
          background: mineRow ? `${C.brass}14` : "transparent",
          borderRadius: mineRow ? 8 : 0,
          paddingInline: mineRow ? 8 : 0,
        }}
      >
        {mayToggle(transfer) && (
          <input
            type="checkbox"
            checked={closed}
            disabled={busy === index || (closed && !statusRow.confirmed)}
            onChange={(e) => mark(index, e.target.checked)}
            aria-label={`${confirmationStatusText(statusRow)}: ${transfer.from} אל ${transfer.to}, ${transfer.amount} שקלים`}
            style={{ width: 20, height: 20, accentColor: C.win }}
          />
        )}
        {!mayToggle(transfer) && <span style={{ width: 20 }} />}
        <span style={{ flex: 1 }}>
          {isSelf(transfer) ? (
            <>
              אתה מעביר ל־<b>{transfer.to}</b>
            </>
          ) : (
            <>
              {transfer.from} אל {transfer.to}
            </>
          )}
        </span>
        {amountsVisible ? <b>{fmtMoney(transfer.amount)}</b> : <b>₪•••</b>}
        {/* כפתור «מספר לביט» לא מוצג למקבלי פייבוקס/מזומן בלבד (כלל 11:
            עדן/אורן לעולם לא מקבלים בביט — אין להציע הוראת ביט אליהם). */}
        {amountsVisible && playerPhone(db, transfer.to) && (isAdmin || isSelf(transfer)) && !isCashOnly(transfer.to) && (
          <button
            type="button"
            aria-label={`העתק מספר וסכום: ${transfer.to}, ${transfer.amount} שקלים`}
            onClick={async (e) => {
              e.preventDefault();
              const text = `להעברה בביט: ${playerPhone(db, transfer.to)} · ${fmtMoney(transfer.amount)}`;
              try {
                await navigator.clipboard.writeText(text);
                setCopiedIdx(index);
                setTimeout(() => setCopiedIdx((c) => (c === index ? null : c)), 1600);
              } catch {
                alert(text);
              }
            }}
            style={{
              fontSize: 13,
              padding: "3px 8px",
              borderRadius: 6,
              cursor: "pointer",
              border: `1px solid ${C.line}`,
              background: "transparent",
              color: copiedIdx === index ? C.win : C.dim,
              fontFamily: "inherit",
              whiteSpace: "nowrap",
            }}
          >
            {copiedIdx === index ? "הועתק ✓" : "📋 מספר"}
          </button>
        )}
        {edenShare != null && (
          <span style={{ color: C.brass, fontSize: 13 }}>(חלקך: {fmtMoney(edenShare)})</span>
        )}
        <StatusChip closed={closed}>{confirmationStatusText(statusRow)}</StatusChip>
        {statusRow?.received && mayUnmarkReceived(transfer) && (
          <button
            type="button"
            data-testid={`unmark-received-${index}`}
            disabled={busy === index}
            aria-label={`בטל סימון התקבל: ${transfer.from} אל ${transfer.to}, ${transfer.amount} שקלים`}
            onClick={(e) => {
              e.preventDefault();
              unmarkReceived(index);
            }}
            style={{
              fontSize: 13,
              padding: "3px 8px",
              borderRadius: 6,
              cursor: "pointer",
              border: `1px solid ${C.line}`,
              background: "transparent",
              color: C.dim,
              fontFamily: "inherit",
              whiteSpace: "nowrap",
            }}
          >
            בטל «התקבל»
          </button>
        )}
      </label>
    );
  };

  return (
    <section
      style={{
        ...festiveCardSoft,
        position: "relative",
        overflow: "hidden",
        padding: "13px 14px 12px",
        marginBottom: 12,
      }}
      aria-label={isLatest ? `חלוקה אחרונה ${dateLabel}` : `חלוקה ${dateLabel}`}
      data-testid={isLatest ? "last-settlement-card" : `past-settlement-card-${session.id}`}
    >
      {editing && (
        <SavedSettlementEditor
          db={db}
          commit={commit}
          sessionId={session.id}
          onClose={() => setEditing(false)}
        />
      )}
      <div style={festiveGlow} aria-hidden />
      <div style={{ position: "relative" }}>
        {collapsible ? (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            data-testid={`settlement-toggle-${session.id}`}
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: 0,
              marginBottom: 8,
              border: "none",
              background: "transparent",
              color: "inherit",
              cursor: "pointer",
              textAlign: "start",
              fontFamily: "inherit",
            }}
          >
            <span style={{ ...sectionEyebrow, flex: 1 }}>
              <span>♠</span>
              {heading}
            </span>
            <ChevronDown
              size={18}
              color={C.dim}
              style={{ transform: open ? "rotate(180deg)" : "none" }}
            />
          </button>
        ) : (
          <div style={{ ...sectionEyebrow, marginBottom: 8 }}>
            <span>♠</span>
            {heading}
          </div>
        )}
        <p
          style={{
            margin: expanded ? "0 0 8px" : 0,
            fontSize: 13,
            color: C.dim,
            lineHeight: 1.5,
          }}
        >
          {summary}
        </p>
        {settlementVersionLabel(session) ? (
          <p
            data-testid="settlement-version"
            style={{ margin: "0 0 8px", fontSize: 13, color: C.brass, lineHeight: 1.5 }}
          >
            {settlementVersionLabel(session)}
          </p>
        ) : null}
        {expanded && (
        <>
        {canMark && (
          <p style={{ margin: "0 0 8px", fontSize: 13, color: C.dim, lineHeight: 1.5 }}>
            כל אחד מסמן רק את ההעברה שלו. זוגות מסמנים אחד לשני. המנהל מסמן הכל.
          </p>
        )}
        {canEditManual && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            style={{
              color: C.brass,
              background: C.feltDeep,
              border: `1px solid ${C.line}`,
              borderRadius: 8,
              padding: 8,
              marginBottom: 8,
            }}
          >
            עריכת מי מעביר למי
          </button>
        )}
        {canSendLink && transfers.length > 0 && <SendSettlementLink session={session} />}
        {isAdmin && problems?.length > 0 && (
          <div
            data-testid="settlement-validation-warning"
            style={{
              background: "#7f1d1d",
              border: "1px solid #ef4444",
              borderRadius: 10,
              padding: "9px 12px",
              marginBottom: 8,
              fontSize: 13,
              lineHeight: 1.6,
              color: "#fecaca",
            }}
          >
            <b>⚠️ החלוקה לא מאוזנת — לבדיקה:</b>
            <ul style={{ margin: "4px 0 0", paddingInlineStart: 18 }}>
              {problems.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          </div>
        )}
        <div
          dir="rtl"
          style={{
            whiteSpace: "pre-wrap",
            fontSize: 14.5,
            lineHeight: 1.65,
            color: C.cream,
            fontVariantNumeric: "tabular-nums",
            background: C.feltDeep,
            border: `1px solid ${C.brass}44`,
            borderRadius: 10,
            padding: "11px 12px",
          }}
        >
          {transfers.length === 0 ? (
            <div style={{ color: C.dim, fontSize: 13 }}>אין העברות לתשלום בערב הזה.</div>
          ) : (
            <>
              {mine.length > 0 && (
                <>
                  <div style={{ fontSize: 13, color: C.brass, marginBottom: 4, fontWeight: 700 }}>
                    {partner ? "ההעברות שלך ושל בן או בת הזוג" : "מה שאתה צריך להעביר"}
                  </div>
                  {mine.map(({ t, i }) => (
                    <Row key={`mine-${i}`} transfer={t} index={i} />
                  ))}
                </>
              )}
              {others.length > 0 && (
                <>
                  {mine.length > 0 && (
                    <div style={{ fontSize: 13, color: C.dim, margin: "10px 0 4px", fontWeight: 600 }}>
                      שאר ההעברות
                    </div>
                  )}
                  {others.map(({ t, i }) => (
                    <Row key={`other-${i}`} transfer={t} index={i} />
                  ))}
                </>
              )}
            </>
          )}
          {isAdmin && !readOnly && commit && potTransfer && (
          <PotRow
            session={session}
            potTransfer={potTransfer}
            potPaid={potPaid}
            potDiff={potDiff}
            potUnderfunded={potUnderfunded}
            busy={busy}
            markPot={markPot}
            editingPot={editingPot}
            setEditingPot={setEditingPot}
            potValue={potValue}
            setPotValue={setPotValue}
            savePot={savePot}
          />
          )}
          {/* נוסח החלוקה המלא כולל סכומים — נפתח רק עם אישור סכומים
              (או למנהל). בלעדיו הכרטיס מציג מי־מעביר־למי בלי סכומים. */}
          {amountsVisible && text.trim() && (
            <details style={{ marginTop: 8 }}>
              <summary style={{ cursor: "pointer", color: C.dim, fontSize: 13 }}>
                נוסח החלוקה המלא
              </summary>
              {text}
            </details>
          )}
        </div>
        {session.handOfNight && (
          <div
            style={{
              marginTop: 8,
              fontSize: 13.5,
              lineHeight: 1.55,
              color: C.cream,
              background: `${C.brass}12`,
              border: `1px solid ${C.brass}44`,
              borderRadius: 10,
              padding: "9px 12px",
            }}
          >
            🃏 <b>יד הערב:</b> {session.handOfNight}
          </div>
        )}
        {potnCandidates.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: C.brass, marginBottom: 6 }}>
              ⭐ שחקן הערב
              {potn.winner
                ? ` · מוביל: ${potn.winner.name} (${potn.winner.count} קולות)`
                : " · עדיין אין קולות"}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {potnCandidates.map((name) => {
                const count = potn.counts[name] || 0;
                const mineVote = myVote === name;
                const style = {
                  fontSize: 13,
                  padding: "5px 10px",
                  borderRadius: 999,
                  border: `1px solid ${mineVote ? C.brass : C.line}`,
                  background: mineVote ? `${C.brass}22` : C.feltDeep,
                  color: mineVote ? C.brass : C.cream,
                  fontFamily: "inherit",
                  cursor: canVote ? "pointer" : "default",
                  fontWeight: mineVote ? 700 : 500,
                };
                return canVote ? (
                  <button
                    key={name}
                    type="button"
                    disabled={voting}
                    onClick={() => vote(name)}
                    style={style}
                    aria-pressed={mineVote}
                  >
                    {name}
                    {count ? ` · ${count}` : ""}
                  </button>
                ) : (
                  <span key={name} style={style}>
                    {name}
                    {count ? ` · ${count}` : ""}
                  </span>
                );
              })}
            </div>
            {!canVote && !me && (
              <div style={{ fontSize: 13, color: C.dim, marginTop: 5 }}>
                התחבר כדי להצביע לשחקן הערב.
              </div>
            )}
            {myVote && (
              <div style={{ fontSize: 13, color: C.dim, marginTop: 5 }}>
                הצבעת ל־{myVote} — אפשר לשנות בלחיצה על שם אחר.
              </div>
            )}
          </div>
        )}
        </>
        )}
      </div>
    </section>
  );
}

/**
 * חלוקות של ערבים קודמים — כרטיס מתקפל לכל ערב, סגור כברירת מחדל,
 * עם אותם סימוני «שולם». ערב חדש לא מעלים את החלוקה של הקודם.
 */
export function SettlementHistory({ db, excludeId = null, ...cardProps }) {
  const past = useMemo(
    () => pastSettlementSessions(db?.sessions, { excludeId }),
    [db?.sessions, excludeId]
  );
  if (!past.length) return null;
  return (
    <div data-testid="settlement-history" style={{ marginBottom: 12 }}>
      <div style={{ ...sectionEyebrow, color: C.dim, margin: "0 2px 8px" }}>חלוקות קודמות</div>
      {past.map((s) => (
        <LastSettlementCard
          key={s.id}
          db={db}
          sessionId={s.id}
          collapsible
          defaultOpen={false}
          {...cardProps}
        />
      ))}
    </div>
  );
}
