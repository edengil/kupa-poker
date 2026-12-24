"use client";

import React, { useMemo, useState } from "react";
import { C } from "@/lib/poker/colors";
import { fmtAmount } from "@/lib/poker/format";
import { IconBtn } from "./ui";
import { X } from "./icons";
import { sectionEyebrow } from "@/lib/poker/festive";
import { postToGroup } from "@/lib/postToGroup";
import {
  creditorsOf,
  applyManualPayment,
  maxPayable,
} from "@/lib/manualSettlement";
import { POT_SINK_NAME } from "@/lib/nightShare";
import { parseShortfallAssignInput } from "@/lib/shortfallAssign";
import { parseBonusInput } from "@/lib/bonusAssign";
import { ceil5 } from "@/lib/settlement";
import { withBotMark } from "@/lib/botMark";
import { useSettlementEditorState } from "./useSettlementEditorState";
import { ShortfallPreferPicker } from "./ShortfallPreferPicker";
import { ShortfallAssignPicker } from "./ShortfallAssignPicker";
import { BonusAssignPicker } from "./BonusAssignPicker";
import { RoundingDirsPicker } from "./RoundingDirsPicker";
import { ManualPaymentForm } from "./ManualPaymentForm";
import { ManualPaymentsList } from "./ManualPaymentsList";
import { SettlementSendActions } from "./SettlementSendActions";
import { SettlementFullDetail } from "./SettlementFullDetail";

/**
 * חלוקה ידנית (מנהל):
 * - העדפת זוכים כשיש חוסר
 * - בחירת מי מעביר למי
 * - שליחת לינק לקבוצה (לא פירוט העברות)
 */
export function LiveSettlementBuilder({
  players,
  cps,
  endedAt,
  summaryText,
  title,
  onClose,
  onDone,
  initialPayments = [],
  initialPreferCreditors = [],
  initialRoundingDirs = {},
  notice = "",
  onSendUpdate,
  onChange,
  inviteSlug,
  sessionId,
  dateLabel,
  potAmount = 0,
  potLegAmount = null,
  potDepositAmount = null,
  initialShortfall = null,
  initialBonuses = null,
  edenName = "",
  unit5Era = false,
  /* אישורי כלל 3 של הערב השמור — כפתור ה«פירוט מלא» הישן פעיל רק
     כשהמנהל כבר אישר צפייה וסכומים לערב הזה. */
  settlementApproved = false,
  amountsApproved = false,
}) {
  const {
    potEra,
    eraOps,
    rawOpening,
    winnerNames,
    prefer,
    setPrefer,
    dirs,
    setDirs,
    shortfallAssign,
    setShortfallAssign,
    coverage,
    bonuses,
    setBonuses,
    bonusCheck,
    opening,
    setBalances,
    manualPayments,
    setManualPayments,
    fromName,
    setFromName,
    toName,
    setToName,
    amount,
    setAmount,
    err,
    setErr,
    sending,
    setSending,
    sent,
    setSent,
    updateSending,
    setUpdateSending,
    updateSent,
    setUpdateSent,
    copied,
    setCopied,
    derived,
    balances,
    debtors,
    creditors,
    settlementText,
    inviteUrl,
    inviteText,
  } = useSettlementEditorState({
    players,
    cps,
    endedAt,
    summaryText,
    title,
    initialPayments,
    initialPreferCreditors,
    initialRoundingDirs,
    onChange,
    inviteSlug,
    sessionId,
    dateLabel,
    potAmount,
    potLegAmount,
    potDepositAmount,
    initialShortfall,
    initialBonuses,
    edenName,
    unit5Era,
  });
  const togglePrefer = (name) => {
    if (
      manualPayments.length > 0 &&
      typeof window !== "undefined" &&
      !window.confirm(
        "יש העברות ידניות רשומות. שינוי העדפת הזוכים משנה את בסיס החישוב ויאפס אותן. להמשיך?"
      )
    ) {
      return;
    }
    setPrefer((prev) =>
      prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]
    );
  };

  /* שינוי כיוון עיגול לשחקן: "auto" מוחק את הסימון (חזרה לכלל הרגיל).
     כמו שינוי העדפה — משנה בסיס ולכן מאפס ידניות, עם אותו אישור. */
  const setPlayerDir = (name, dir) => {
    const next = { ...dirs };
    if (dir === "up" || dir === "down") next[name] = dir;
    else delete next[name];
    const changed =
      Object.keys(next).length !== Object.keys(dirs).length ||
      Object.entries(next).some(([n, d]) => dirs[n] !== d);
    if (!changed) return;
    if (
      manualPayments.length > 0 &&
      typeof window !== "undefined" &&
      !window.confirm(
        "יש העברות ידניות רשומות. שינוי כיוון עיגול משנה את בסיס החישוב ויאפס אותן. להמשיך?"
      )
    ) {
      return;
    }
    setDirs(next);
  };

  /* שיוך חוסר ידני: קביעת סכום לזוכה (commit ב־blur/Enter, כמו עריכת
     העברה ידנית). 0/ריק מוחק את השיוך של אותו שחקן. כמו שינוי העדפה —
     משנה בסיס ולכן מאפס ידניות, עם אותו אישור. nonce מרענן את שדות
     הקלט אחרי דחייה/ניקוי. */
  const [assignNonce, setAssignNonce] = useState(0);
  const confirmAssignReset = () =>
    manualPayments.length === 0 ||
    typeof window === "undefined" ||
    window.confirm(
      "יש העברות ידניות רשומות. שינוי שיוך החוסר משנה את בסיס החישוב ויאפס אותן. להמשיך?"
    );
  const setPlayerAssign = (name, rawValue) => {
    /* פירוק sane (תיקון QA): עשרוני נקרא כמות שהוא ("62.5" → 63, לא
       625) ושלילי נדחה בהודעה — לא הופך לחיובי. ראו
       parseShortfallAssignInput ב־lib/shortfallAssign. */
    const { ok, value: parsed } = parseShortfallAssignInput(rawValue);
    if (!ok) {
      setErr("סכום השיוך חייב להיות מספר שלם וחיובי.");
      setAssignNonce((n) => n + 1);
      return;
    }
    const next = { ...shortfallAssign };
    if (parsed > 0) next[name] = parsed;
    else delete next[name];
    const changed =
      Object.keys(next).length !== Object.keys(shortfallAssign).length ||
      Object.entries(next).some(([n, v]) => shortfallAssign[n] !== v);
    if (!changed) {
      setAssignNonce((n) => n + 1);
      return;
    }
    if (!confirmAssignReset()) {
      setAssignNonce((n) => n + 1);
      return;
    }
    setErr("");
    setShortfallAssign(next);
  };
  const clearAssign = () => {
    if (Object.keys(shortfallAssign).length === 0) return;
    if (!confirmAssignReset()) return;
    setErr("");
    setShortfallAssign({});
    setAssignNonce((n) => n + 1);
  };

  /* תוספות־עדן: קביעת סכום לשחקן על חשבון עדן (commit ב־blur/Enter).
     0/ריק מוחק את התוספת של אותו שחקן. כמו שיוך החוסר — שינוי בסיס
     שמאפס ידניות, עם אישור. חסימת הזמינות היא כאן, בממשק: הסך הנצרך
     (אחרי ceil5 לכל תוספת, כמו שה־resolver יחיל) לא יעבור את הזמין
     לעדן — מעבר לכך השינוי נדחה בהודעה, בלי לגעת במצב. ה־resolver
     ונתיב הכתיבה אוכפים את אותה חסימה כגיבוי. */
  const [bonusNonce, setBonusNonce] = useState(0);
  /* יעדי תוספת: כל שחקני הערב חוץ מעדן עצמו וחוץ מכיור הקופה. */
  const bonusTargetNames = useMemo(
    () =>
      Object.keys(rawOpening.balances)
        .filter((name) => name !== POT_SINK_NAME && name !== bonusCheck?.edenKey)
        .sort((a, b) => a.localeCompare(b, "he")),
    [rawOpening.balances, bonusCheck?.edenKey]
  );
  const confirmBonusReset = () =>
    manualPayments.length === 0 ||
    typeof window === "undefined" ||
    window.confirm(
      "יש העברות ידניות רשומות. שינוי התוספות משנה את בסיס החישוב ויאפס אותן. להמשיך?"
    );
  const setPlayerBonus = (name, rawValue) => {
    const { ok, value: parsed } = parseBonusInput(rawValue);
    if (!ok) {
      setErr("סכום התוספת חייב להיות מספר שלם וחיובי.");
      setBonusNonce((n) => n + 1);
      return;
    }
    const next = { ...bonuses };
    if (parsed > 0) next[name] = parsed;
    else delete next[name];
    const changed =
      Object.keys(next).length !== Object.keys(bonuses).length ||
      Object.entries(next).some(([n, v]) => bonuses[n] !== v);
    if (!changed) {
      setBonusNonce((n) => n + 1);
      return;
    }
    /* רק יעדים חיים נספרים בסך שמול הזמין: ערך מת במצב (על עדן עצמו,
       על הכיור או על שם לא קיים) אינרטי לחלוטין — כמו ב־resolver
       ובנתיב הכתיבה (liveBonuses) — ואסור לו לחסום עריכה לגיטימית או
       לנפח את הסך שבהודעת השגיאה (סריקת אותה־משפחה, חוסם QA 3). */
    const nextTotal = Object.entries(next)
      .filter(([n]) => bonusTargetNames.includes(n))
      .reduce((s, [, v]) => s + ceil5(v), 0);
    if (nextTotal > (bonusCheck?.available ?? 0)) {
      setErr(
        `סך התוספות (${fmtAmount(nextTotal)}₪) גדול ממה שזמין לך בחלוקה (${fmtAmount(bonusCheck?.available ?? 0)}₪). הקטן סכום או נקה תוספת.`
      );
      setBonusNonce((n) => n + 1);
      return;
    }
    if (!confirmBonusReset()) {
      setBonusNonce((n) => n + 1);
      return;
    }
    setErr("");
    setBonuses(next);
  };
  const clearBonuses = () => {
    if (Object.keys(bonuses).length === 0) return;
    if (!confirmBonusReset()) return;
    setErr("");
    setBonuses({});
    setBonusNonce((n) => n + 1);
  };
  /* שחקנים עם יתרה לא־אפסית — שורת כיוון העיגול חלה עליהם (הקופה לא שחקן). */
  const dirPlayerNames = useMemo(
    () =>
      Object.entries(rawOpening.balances)
        .filter(([name, n]) => n !== 0 && name !== POT_SINK_NAME)
        .map(([name]) => name)
        .sort((a, b) => a.localeCompare(b, "he")),
    [rawOpening.balances]
  );
  /* הסכום הסופי שכל שחקן יעביר/יקבל לפי החישוב הנוכחי — מה־resolver
     (derived.opening) כשהוא זמין, אחרת מהיתרות המקומיות. */
  const finalAmountOf = (name) => {
    if (potEra && derived && !derived.manualError && Array.isArray(derived.opening)) {
      const row = derived.opening.find((r) => r.name === name);
      if (row) return row.net;
    }
    return balances[name] || 0;
  };

  const selectDebtor = (name) => {
    setFromName(name);
    setErr("");
    const owe = debtors.find((d) => d.name === name)?.owe || 0;
    const firstCreditor = creditors[0]?.name || "";
    setToName((prev) => {
      const nextTo = creditors.some((c) => c.name === prev) ? prev : firstCreditor;
      setAmount(String(maxPayable(balances, name, nextTo) || owe));
      return nextTo;
    });
  };

  const onPickCreditor = (name) => {
    setToName(name);
    if (fromName) setAmount(String(maxPayable(balances, fromName, name)));
  };

  const addPayment = () => {
    setErr("");
    try {
      /* עידן־קופה: הסכום מתעגל למעלה לכפולת־5 כבר בעורך (§8) — אותו ערך
         שהשמירה תאכוף, כדי שהמוצג, הנרשם והנשמר יהיו אותו מספר. */
      const amt = eraOps.roundManualAmount(+amount);
      const next = applyManualPayment(balances, {
        from: fromName,
        to: toName,
        amount: amt,
      });
      const payments = [
        ...manualPayments,
        { from: fromName, to: toName, amount: amt, id: crypto.randomUUID() },
      ];
      onChange?.(payments, { preferCreditors: prefer, roundingDirs: dirs, shortfall: shortfallAssign, bonuses });
      setBalances(next);
      setManualPayments(payments);
      const stillOwes = Math.max(0, -(next[fromName] || 0));
      if (stillOwes > 0) {
        const creds = creditorsOf(next);
        const pick = creds[0]?.name || "";
        setToName(pick);
        setAmount(String(maxPayable(next, fromName, pick)));
      } else {
        setFromName("");
        setToName("");
        setAmount("");
      }
    } catch (e) {
      setErr(e.message || "לא ניתן לרשום את ההעברה");
    }
  };

  const undoLastManual = () => {
    if (!manualPayments.length) return;
    const kept = manualPayments.slice(0, -1);
    let next = { ...opening.balances };
    for (const p of kept) next = applyManualPayment(next, p);
    try {
      onChange?.(kept, { preferCreditors: prefer, roundingDirs: dirs, shortfall: shortfallAssign, bonuses });
    } catch (e) {
      /* שער שמירה חסם (למשל נעילת העברה מסומנת) — לא מעדכנים מצב מקומי */
      setErr(e.message || "לא ניתן לשמור את החלוקה");
      return;
    }
    setManualPayments(kept);
    setBalances(next);
    setErr("");
  };

  /* עריכת סכום של העברה ידנית רשומה (בקשת עדן 6.12): הרשימה נבנית מחדש
     עם הסכום החדש, עוברת ולידציית שידור־חוזר מלאה מיתרות ההתחלה ואת שער
     השמירה (כולל נעילת העברות מסומנות) — ורק אז מתעדכנת. תשלום זוגי
     (fromSplit) לא נערך כאן: סכומו הוא סכום חלקיו. */
  const [editNonce, setEditNonce] = useState(0);
  const editManualPayment = (payment, rawValue) => {
    const parsed = Math.round(+String(rawValue ?? "").replace(/\D/g, ""));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setErr("הסכום חייב להיות מספר שלם וחיובי.");
      setEditNonce((n) => n + 1);
      return;
    }
    const amt = eraOps.roundManualAmount(parsed);
    if (amt === payment.amount) return;
    const candidate = manualPayments.map((p) =>
      p.id === payment.id ? { ...p, amount: amt } : p
    );
    let next = { ...opening.balances };
    try {
      for (const p of candidate) next = applyManualPayment(next, p);
    } catch (e) {
      setErr(e.message || "לא ניתן לעדכן את ההעברה");
      setEditNonce((n) => n + 1);
      return;
    }
    try {
      onChange?.(candidate, { preferCreditors: prefer, roundingDirs: dirs, shortfall: shortfallAssign, bonuses });
    } catch (e) {
      /* שער שמירה חסם (למשל נעילת העברה מסומנת) — לא מעדכנים מצב מקומי */
      setErr(e.message || "לא ניתן לשמור את החלוקה");
      setEditNonce((n) => n + 1);
      return;
    }
    setManualPayments(candidate);
    setBalances(next);
    setErr("");
  };

  const send = async (text) => {
    setSending(true);
    setErr("");
    try {
      await postToGroup(text);
      setSent(true);
      onDone?.({ manualPayments, settlementText: text });
      setTimeout(() => {
        setSent(false);
        onClose?.();
      }, 900);
      return true;
    } catch (e) {
      setErr(e.message);
      return false;
    } finally {
      setSending(false);
    }
  };

  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  const sendUpdate = async () => {
    if (!onSendUpdate || updateSending) return;
    setUpdateSending(true);
    setErr("");
    try {
      await onSendUpdate();
      setUpdateSent(true);
      setTimeout(() => setUpdateSent(false), 4000);
    } catch (e) {
      setErr(e.message || "שליחת העדכון נכשלה");
    } finally {
      setUpdateSending(false);
    }
  };

  const sel = {
    width: "100%",
    padding: "9px 12px",
    borderRadius: 10,
    border: `1px solid ${C.line}`,
    background: C.feltDeep,
    color: C.cream,
    fontFamily: "inherit",
    fontSize: 16,
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,.6)",
        zIndex: 55,
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
      }}
    >
      <div
        role="dialog"
        aria-label="חלוקת תשלומים"
        data-testid="live-settlement-builder"
        style={{
          width: "100%",
          maxWidth: 640,
          maxHeight: "92vh",
          overflow: "auto",
          background: C.card,
          borderRadius: "18px 18px 0 0",
          border: `1px solid ${C.brass}55`,
          padding: "14px 14px 22px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
          <div style={{ flex: 1 }}>
            <div style={sectionEyebrow}>חלוקה · עריכה אצלך · לינק לקבוצה</div>
            <h2 style={{ margin: "4px 0 0", fontSize: 17, color: C.cream }}>{title || "חלוקת ערב"}</h2>
          </div>
          <IconBtn onClick={onClose} aria-label="סגור" data-testid="settlement-close">
            <X size={18} />
          </IconBtn>
        </div>

        <p style={{ margin: "0 0 12px", color: C.dim, fontSize: 13, lineHeight: 1.5 }}>
          ערוך מי מעביר למי (ואם יש חוסר — למי לשמור יותר). לחיצה על «אשר ושלח לינק» שולחת לקבוצה
          הודעה אחת: הסיכום המלא ומתחתיו לינק לערב — כולם נכנסים, רואים מי מעביר למי ומסמנים שולם.
          אפשר לחזור ולערוך מאוחר יותר מכרטיס החלוקה.
        </p>

        {(notice || (rawOpening.shortfall > 0 && winnerNames.length > 0)) && (
          <ShortfallPreferPicker
            notice={notice}
            shortfall={rawOpening.shortfall}
            winnerNames={winnerNames}
            prefer={prefer}
            onTogglePrefer={togglePrefer}
          />
        )}

        {/* שיוך חוסר ידני — עידן־קופה בלבד: בלגאסי המפה דו־צדדית
            (applyManualShortfall) והפיצ׳ר לא נתמך שם, אז ה־UI מוסתר
            במפורש ומפה שמורה קיימת ממשיכה להיצרך כמו תמיד. */}
        {potEra && rawOpening.shortfall > 0 && winnerNames.length > 0 && (
          <ShortfallAssignPicker
            shortfall={rawOpening.shortfall}
            winnerNames={winnerNames}
            grossOf={(name) => rawOpening.balances[name] || 0}
            assign={shortfallAssign}
            coverage={coverage}
            assignNonce={assignNonce}
            onSetPlayerAssign={setPlayerAssign}
            onClearAssign={clearAssign}
          />
        )}

        {/* תוספות־עדן — עידן־קופה בלבד, ורק כשעדן עצמו בערב (הוא
            המממן). בלגאסי ה־UI מוסתר במפורש והשדה לא נצרך. */}
        {potEra && bonusCheck?.edenKey && (
          <BonusAssignPicker
            playerNames={bonusTargetNames}
            balanceOf={(name) => rawOpening.balances[name] || 0}
            bonuses={bonuses}
            bonusCheck={bonusCheck}
            bonusNonce={bonusNonce}
            onSetPlayerBonus={setPlayerBonus}
            onClearBonuses={clearBonuses}
          />
        )}

        {potEra && dirPlayerNames.length > 0 && (
          <RoundingDirsPicker
            dirPlayerNames={dirPlayerNames}
            dirs={dirs}
            finalAmountOf={finalAmountOf}
            onSetPlayerDir={setPlayerDir}
          />
        )}

        <ManualPaymentForm
          debtors={debtors}
          creditors={creditors}
          fromName={fromName}
          toName={toName}
          amount={amount}
          sel={sel}
          onSelectDebtor={selectDebtor}
          onPickCreditor={onPickCreditor}
          onAmountChange={setAmount}
          onAddPayment={addPayment}
        />

        {/* שגיאת רישום/עריכה מוצגת צמוד לטופס ולרשימה — לא רק בתחתית
            המודל, שם היא נבלעה מחוץ למסך והכפתור נראה מת (באג 6.12). */}
        {(err || derived?.manualError || derived?.bonusError) && (
          <p role="alert" style={{ color: C.loss, fontSize: 13, margin: "0 0 14px" }}>
            {err || derived.manualError?.message || derived.bonusError?.message}
          </p>
        )}

        {manualPayments.length > 0 && (
          <ManualPaymentsList
            manualPayments={manualPayments}
            editNonce={editNonce}
            onUndoLastManual={undoLastManual}
            onEditManualPayment={editManualPayment}
          />
        )}

        <SettlementSendActions
          settlementText={settlementText}
          inviteText={inviteText}
          err={err}
          copied={copied}
          sending={sending}
          sent={sent}
          updateSending={updateSending}
          updateSent={updateSent}
          hasSendUpdate={Boolean(onSendUpdate)}
          onCopy={copy}
          onSend={send}
          onSendUpdateClick={sendUpdate}
        />

        {/* שערי כלל 3 נשארים כאן באב: רק כאן מחושב canSendFullDetail
            מהדגלים, וטקסט הפירוט המלא נבנה כאן בתוך ה־callback — רכיב
            הפירוט לא מקבל את הדגלים ולא שום נתון פירוט. */}
        <SettlementFullDetail
          sending={sending}
          canSendFullDetail={settlementApproved && amountsApproved}
          onSendFullDetail={() =>
            send(
              withBotMark(
                `${title || "חלוקה"}\n\n${settlementText}\n\n📱 סימון שולם באפליקציה:\n${inviteUrl || ""}`
              )
            )
          }
        />
      </div>
    </div>
  );
}
