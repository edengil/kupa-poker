"use client";

import React, { useEffect, useMemo, useState } from "react";
import { C } from "@/lib/poker/colors";
import { IconBtn } from "./ui";
import { X, Send, Copy, CheckCircle2 } from "./icons";
import { brassCta, sectionEyebrow } from "@/lib/poker/festive";
import { postToGroup } from "@/lib/postToGroup";
import {
  openingBalances,
  openingBalancesWithPot,
  editorBalancesWithPot,
  applyManualShortfall,
  debtorsOf,
  creditorsOf,
  applyManualPayment,
  settleFromBalances,
  buildManualSettlementText,
  maxPayable,
} from "@/lib/manualSettlement";
import { POT_SINK_NAME, RESIDUAL_SINK_NAME } from "@/lib/nightShare";
import { savedSettlement, settlementBasis } from "@/lib/savedSettlement";
import { ceil5 } from "@/lib/settlement";
import {
  buildSettlementInviteText,
  resolveBrowserInviteUrl,
  withSettlementLink,
} from "@/lib/settlementInvite";
import { withBotMark } from "@/lib/botMark";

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
  edenName = "",
  unit5Era = false,
  /* אישורי כלל 3 של הערב השמור — כפתור ה«פירוט מלא» הישן פעיל רק
     כשהמנהל כבר אישר צפייה וסכומים לערב הזה. */
  settlementApproved = false,
  amountsApproved = false,
}) {
  /* עידן־הקופה (unit5Era): העורך חייב לחשב בדיוק כמו ה־resolver ששומר את
     התוכנית (savedSettlement) — יתרות מעוגלות לחמישיות, הצעות ממנוע
     החמישיות, וסכום ידני מעוגל למעלה (§8). כשהעורך חישב במודל הישן
     (settle בלי עיגול), התקרה שהוא הציע (179) נדחתה בשמירה (175) והכפתור
     נראה מת (באג 6.12.2026). במסלול לגאסי — ההתנהגות הקודמת בדיוק. */
  const potEra = unit5Era;
  // ערב קופה (מודל 25.10): יתרות הפתיחה כוללות את כיור הקופה, וחוסר
  // המימון (זכיות + קופה − חובות) הוא ה"חוסר" שהעורך מחלק בין המרוויחים.
  const rawOpening = useMemo(
    () =>
      potEra
        ? openingBalancesWithPot(players, cps, potAmount, POT_SINK_NAME)
        : openingBalances(players, cps),
    [players, cps, potAmount, potEra]
  );
  const winnerNames = useMemo(
    () =>
      Object.entries(rawOpening.balances)
        .filter(([name, n]) => n > 0 && name !== POT_SINK_NAME)
        .map(([name]) => name)
        .sort((a, b) => a.localeCompare(b, "he")),
    [rawOpening.balances]
  );

  const [prefer, setPrefer] = useState(() =>
    Array.isArray(initialPreferCreditors) ? [...initialPreferCreditors] : []
  );
  /* כיווני עיגול אישיים (הכרעת עדן 6.12.2026): מפה שם → "up"|"down" על
     סכום ההעברה בפועל; שם חסר = אוטומטי. כמו ההעדפה, שינוי כיוון משנה
     את בסיס החישוב ולכן מאפס העברות ידניות רשומות (עם אישור). */
  const [dirs, setDirs] = useState(() => {
    const out = {};
    if (initialRoundingDirs && typeof initialRoundingDirs === "object") {
      for (const [n, d] of Object.entries(initialRoundingDirs)) {
        if (d === "up" || d === "down") out[n] = d;
      }
    }
    return out;
  });
  // יתרות העבודה של העורך הן הזכאויות נטו (אחרי חלוקת החוסר): במסלול הקופה —
  // אחרי מפת החוסר השמורה אם יש, אחרת אחרי החלוקה האוטומטית לפי ההעדפה.
  // ככה תקרת ההעברה (maxPayable/ולידציית applyManualPayment) היא תמיד
  // min(חוב נותר, זכאות נטו נותרת) — אי אפשר לרשום מעבר למה שמגיע למקבל.
  // מפת החוסר היא אובייקט prop — המפתח ל־useMemo הוא החתימה הטקסטואלית
  // שלה (פרימיטיב יציב), לא זהות האובייקט שמשתנה בין רינדורים.
  const shortfallKey = initialShortfall ? JSON.stringify(initialShortfall) : "";
  const opening = useMemo(
    () => {
      const shortfallMap = shortfallKey ? JSON.parse(shortfallKey) : undefined;
      /* הזנת קופה ליתרות העורך (איחוד §8, 6.12.2026): עם מפת חוסר שמורה —
         ההפקדה בפועל (כמו ענף המפה ב־resolver); בלעדיה — סכום התוכנית
         (הרשום). ככה תקרות העורך זהות לאלה שהשמירה אוכפת בכל מסלול. */
      const balancesPot =
        shortfallMap && Object.keys(shortfallMap).length > 0 && potDepositAmount != null
          ? potDepositAmount
          : potAmount;
      if (potEra) {
        /* אותן יתרות התחלה של ה־resolver בדיוק (unit5) — תקרות העורך
           (maxPayable/applyManualPayment) עומדות מול אותן התחייבויות
           שהשמירה אוכפת, לא מול מודל מקביל. */
        return editorBalancesWithPot(players, cps, balancesPot, POT_SINK_NAME, {
          preferCreditors: prefer,
          shortfallMap,
          unit5: true,
          roundingDirs: dirs,
        });
      }
      if (potAmount > 0) {
        return editorBalancesWithPot(players, cps, balancesPot, POT_SINK_NAME, {
          preferCreditors: prefer,
          shortfallMap,
        });
      }
      const base = openingBalances(players, cps, { preferCreditors: prefer });
      // ערב בלי־קופה עם מפת חוסר שמורה: תקרות העורך מול אותן יתרות
      // שה־resolver מחיל (applyManualShortfall, דו־צדדי) — אחרת העורך
      // מאשר תשלום מעבר לזכאות שאחרי המפה, וה־resolver זורק אותו
      // (ממצא ביקורת 3).
      if (shortfallMap && Object.keys(shortfallMap).length) {
        return { ...base, balances: applyManualShortfall(base.balances, shortfallMap) };
      }
      return base;
    },
    [players, cps, prefer, potAmount, potDepositAmount, shortfallKey, potEra, dirs]
  );

  const [stateBalances, setBalances] = useState(opening.balances);
  const [manualPayments, setManualPayments] = useState(initialPayments);
  const [fromName, setFromName] = useState("");
  const [toName, setToName] = useState("");
  const [amount, setAmount] = useState("");
  const [err, setErr] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [updateSending, setUpdateSending] = useState(false);
  const [updateSent, setUpdateSent] = useState(false);
  const [copied, setCopied] = useState(false);
  /* חותמת הפתיחה של הבונה — לטקסט החלוקה כשאין endedAt (במקום Date.now בתוך useMemo). */
  const [openedAt] = useState(() => Date.now());
  const preferKey = prefer.slice().sort().join("\0");
  const dirsKey = Object.entries(dirs)
    .sort(([a], [b]) => a.localeCompare(b, "he"))
    .map(([n, d]) => `${n}=${d}`)
    .join("\0");
  /* בסיס החישוב = העדפת זוכים + כיווני עיגול. שינוי בכל אחד מהם מאפס
     את ההעברות הידניות ושומר רשומה מעודכנת — אותו מנגנון בדיוק. */
  const basisKey = `${preferKey}\n${dirsKey}`;
  const lastBasisKey = React.useRef(basisKey);

  useEffect(() => {
    const basisChanged = lastBasisKey.current !== basisKey;
    lastBasisKey.current = basisKey;
    const seed = basisChanged ? [] : initialPayments;
    let next = { ...opening.balances };
    const kept = [];
    for (const p of seed) {
      try {
        next = applyManualPayment(next, p);
        kept.push(p);
      } catch {
        break;
      }
    }
    setBalances(next);
    setManualPayments(kept);
    if (basisChanged) {
      /* שער שמירה (למשל נעילת העברה מסומנת בעורך שמור) עלול לזרוק —
         תופסים ומציגים כ־err במקום לקרוס בתוך האפקט. */
      let saveErr = "";
      try {
        onChange?.([], { preferCreditors: prefer, roundingDirs: dirs });
      } catch (e) {
        saveErr = e.message || "לא ניתן לשמור את החלוקה";
      }
      setFromName("");
      setToName("");
      setAmount("");
      setErr(saveErr);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [basisKey, players, cps, opening.shortfall]);

  /* עידן־קופה: היתרות השוטפות וההצעות נגזרות מה־resolver עצמו
     (savedSettlement על אותן כניסות שהעורך של הערב השמור שומר איתן) —
     מה שהעורך מציג הוא בדיוק מה שיישמר: עיגול חמישיות, קיצוץ ביחידות־5,
     רגל קופה floor5 ושארית לעדן. בכשל ולידציה של ה־resolver (manualError)
     נופלים חזרה ליתרות המקומיות ומציגים את השגיאה ליד הרשימה. */
  const derived = useMemo(() => {
    if (!potEra) return null;
    return savedSettlement(
      players,
      cps,
      {
        basis: settlementBasis(players, cps),
        manualPayments,
        preferCreditors: prefer,
        roundingDirs: dirs,
        shortfall: shortfallKey ? JSON.parse(shortfallKey) : {},
      },
      { potAmount, potLegAmount: potLegAmount ?? undefined, potDepositAmount: potDepositAmount ?? undefined, potSinkName: POT_SINK_NAME, edenName: edenName || undefined }
    );
  }, [potEra, players, cps, manualPayments, prefer, dirs, shortfallKey, potAmount, potLegAmount, potDepositAmount, edenName]);
  const balances =
    potEra && derived && !derived.manualError ? derived.balances : stateBalances;

  const debtors = debtorsOf(balances);
  const creditors = creditorsOf(balances);
  const remaining = useMemo(() => {
    if (potEra && derived && !derived.manualError) return derived.remaining;
    return settleFromBalances(balances, cps, {
      preferCreditors: potAmount > 0 ? [POT_SINK_NAME, ...prefer] : prefer,
    });
  }, [potEra, derived, balances, cps, prefer, potAmount]);
  const settlementText = useMemo(
    () =>
      buildManualSettlementText({
        manualPayments,
        // הקופה פרטית למנהל — שורות הכיור לא יוצאות לטקסט החלוקה.
        remaining:
          potEra
            ? {
                ...remaining,
                transfers: (remaining.transfers || []).filter(
                  (t) => t.to !== POT_SINK_NAME && t.to !== RESIDUAL_SINK_NAME
                ),
              }
            : remaining,
        now: endedAt || openedAt,
      }),
    [manualPayments, remaining, endedAt, openedAt, potEra]
  );

  const inviteUrl = resolveBrowserInviteUrl(inviteSlug, sessionId);
  const inviteText = useMemo(() => {
    if (summaryText) return withSettlementLink(summaryText, inviteUrl);
    let siteUrl;
    let slug = inviteSlug;
    if (inviteUrl) {
      const m = inviteUrl.match(/^(https?:\/\/[^/]+)\/g\/([^/?#]+)/i);
      if (m) {
        siteUrl = m[1];
        slug = decodeURIComponent(m[2]);
      }
    }
    return buildSettlementInviteText({
      dateLabel,
      siteUrl,
      slug,
      sessionId,
      headline: title || "חשבון סופי",
    });
  }, [summaryText, inviteUrl, inviteSlug, dateLabel, title, sessionId]);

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
      const amt = potEra ? ceil5(+amount) : Math.round(+amount);
      const next = applyManualPayment(balances, {
        from: fromName,
        to: toName,
        amount: amt,
      });
      const payments = [
        ...manualPayments,
        { from: fromName, to: toName, amount: amt, id: crypto.randomUUID() },
      ];
      onChange?.(payments, { preferCreditors: prefer, roundingDirs: dirs });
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
      onChange?.(kept, { preferCreditors: prefer, roundingDirs: dirs });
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
    const amt = potEra ? ceil5(parsed) : parsed;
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
      onChange?.(candidate, { preferCreditors: prefer, roundingDirs: dirs });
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

        {rawOpening.shortfall > 0 && winnerNames.length > 0 && (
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
              חוסר {rawOpening.shortfall}₪ — למי לשמור יותר?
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
                    onClick={() => togglePrefer(name)}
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

        {potEra && dirPlayerNames.length > 0 && (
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
            <div style={{ fontSize: 12, color: C.dim, marginBottom: 8, lineHeight: 1.45 }}>
              «אוטומטי» הוא הכלל הרגיל. «למעלה» — הסכום מתעגל כלפי מעלה: זוכה מקבל יותר, חייב
              משלם יותר. «למטה» — הסכום מתעגל כלפי מטה: זוכה מקבל פחות, חייב משלם פחות. ההפרש
              נספג בשארית שלך.
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {dirPlayerNames.map((name) => {
                const cur = dirs[name] || "auto";
                const net = finalAmountOf(name);
                const amountLabel =
                  net > 0 ? `יקבל ${net}₪` : net < 0 ? `ישלם ${-net}₪` : "סגור";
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
                            onClick={() => setPlayerDir(name, value)}
                            style={{
                              padding: "6px 10px",
                              borderRadius: 16,
                              border: `1px solid ${on ? C.brass : C.line}`,
                              background: on ? `${C.brass}33` : C.feltDeep,
                              color: C.cream,
                              fontFamily: "inherit",
                              fontSize: 12,
                              cursor: "pointer",
                            }}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                    <span style={{ fontSize: 12, color: C.dim }}>{amountLabel}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {debtors.length === 0 ? (
          <p role="status" style={{ color: C.win, fontWeight: 600 }}>
            הכול סגור — אין חובות פתוחים.
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
            <div style={{ fontSize: 12, color: C.dim }}>מי שצריך לשלם — בחר כדי לשייך מקבל</div>
            {debtors.map((d) => (
              <button
                key={d.name}
                type="button"
                onClick={() => selectDebtor(d.name)}
                style={{
                  textAlign: "right",
                  padding: "10px 12px",
                  borderRadius: 12,
                  border: `1px solid ${fromName === d.name ? C.brass : C.line}`,
                  background: fromName === d.name ? `${C.brass}22` : C.feltDeep,
                  color: C.cream,
                  fontFamily: "inherit",
                  cursor: "pointer",
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <span>{d.name}</span>
                <b style={{ color: C.loss }}>{d.owe}₪</b>
              </button>
            ))}
          </div>
        )}

        {fromName && creditors.length > 0 && (
          <div
            style={{
              border: `1px solid ${C.line}`,
              borderRadius: 14,
              padding: 12,
              marginBottom: 14,
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 600 }}>{fromName} יעביר למי?</div>
            <label style={{ fontSize: 12, color: C.dim }}>
              מקבל
              <select
                aria-label="בחירת מקבל"
                value={toName}
                onChange={(e) => onPickCreditor(e.target.value)}
                style={{ ...sel, marginTop: 4 }}
              >
                {creditors.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name} · נותר {c.due}₪
                  </option>
                ))}
              </select>
            </label>
            <label style={{ fontSize: 12, color: C.dim }}>
              סכום (₪)
              <input
                inputMode="numeric"
                aria-label="סכום העברה"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))}
                style={{ ...sel, marginTop: 4 }}
              />
            </label>
            <button type="button" onClick={addPayment} style={{ ...brassCta, width: "100%", padding: 12, borderRadius: 12 }}>
              רשום העברה
            </button>
          </div>
        )}

        {/* שגיאת רישום/עריכה מוצגת צמוד לטופס ולרשימה — לא רק בתחתית
            המודל, שם היא נבלעה מחוץ למסך והכפתור נראה מת (באג 6.12). */}
        {(err || derived?.manualError) && (
          <p role="alert" style={{ color: C.loss, fontSize: 13, margin: "0 0 14px" }}>
            {err || derived.manualError.message}
          </p>
        )}

        {manualPayments.length > 0 && (
          <div style={{ marginBottom: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ fontSize: 12, color: C.dim }}>נרשם ידנית</div>
              <button
                type="button"
                onClick={undoLastManual}
                style={{
                  background: "none",
                  border: "none",
                  color: C.brass,
                  fontSize: 12,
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
                    <>{p.amount}₪</>
                  ) : (
                    <input
                      key={`${p.id}:${p.amount}:${editNonce}`}
                      defaultValue={p.amount}
                      inputMode="numeric"
                      aria-label={`סכום העברה ${p.from} אל ${p.to}`}
                      data-testid="manual-payment-amount"
                      onBlur={(e) => editManualPayment(p, e.target.value)}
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
            <div style={{ fontSize: 11, color: C.dim, marginTop: 4 }}>
              אפשר לשנות סכום של העברה רשומה — הקלידו סכום חדש בשדה והיתרות יתעדכנו.
            </div>
          </div>
        )}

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
            onClick={() => copy(settlementText)}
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
              await send(inviteText);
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

        {onSendUpdate ? (
          <button
            type="button"
            disabled={updateSending || sending}
            data-testid="settlement-send-update"
            onClick={sendUpdate}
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

        <button
          type="button"
          disabled={sending || !settlementApproved || !amountsApproved}
          title={
            settlementApproved && amountsApproved
              ? undefined
              : "פירוט מלא לקבוצה — רק אחרי אישור צפייה ואישור סכומים לערב (כלל 3)"
          }
          onClick={() =>
            send(
              withBotMark(
                `${title || "חלוקה"}\n\n${settlementText}\n\n📱 סימון שולם באפליקציה:\n${inviteUrl || ""}`
              )
            )
          }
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
            cursor: settlementApproved && amountsApproved ? "pointer" : "not-allowed",
            opacity: settlementApproved && amountsApproved ? 1 : 0.45,
          }}
        >
          שלח גם פירוט מלא לקבוצה (ישן)
        </button>
      </div>
    </div>
  );
}
