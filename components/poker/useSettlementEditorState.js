"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  openingBalances,
  openingBalancesWithPot,
  editorBalancesWithPot,
  applyManualShortfall,
  liveShortfallMap,
  shortfallCapForFrame,
  debtorsOf,
  creditorsOf,
  applyManualPayment,
  settleFromBalances,
  buildManualSettlementText,
} from "@/lib/manualSettlement";
import { POT_SINK_NAME, RESIDUAL_SINK_NAME } from "@/lib/nightShare";
import { savedSettlement, settlementBasis, roundShortfallMapUp5 } from "@/lib/savedSettlement";
import { ceil5 } from "@/lib/settlement";
import {
  buildSettlementInviteText,
  resolveBrowserInviteUrl,
  withSettlementLink,
} from "@/lib/settlementInvite";
import {
  normalizeShortfallAssign,
  shortfallAssignKey,
  shortfallCoverage,
} from "@/lib/shortfallAssign";
import {
  normalizeBonuses,
  bonusesKey,
  roundBonusesUp5,
  bonusStatus,
  applyBonuses,
} from "@/lib/bonusAssign";

/* מתאם העידנים (גל C1, מנה 2): כל הסתעפויות המודל הכפול מרוכזות כאן —
   שני מימושים, pot ו־legacy, מאחורי נקודות קריאה אחידות. כל מימוש מחזיר
   בדיוק מה שההסתעפות המקורית החזירה, באותם תנאים ובאותו סדר חישוב;
   נעילת ההתנהגות: test/eraOpsMatrix.test.js. */
const potEraOps = {
  /* ערב קופה (מודל 25.10): יתרות הפתיחה כוללות את כיור הקופה. */
  rawOpening: (players, cps, potAmount) =>
    openingBalancesWithPot(players, cps, potAmount, POT_SINK_NAME),
  /* אותן יתרות התחלה של ה־resolver בדיוק (unit5) — תקרות העורך
     (maxPayable/applyManualPayment) עומדות מול אותן התחייבויות
     שהשמירה אוכפת, לא מול מודל מקביל. */
  opening: ({ players, cps, balancesPot, prefer, shortfallMap, dirs, shortfallCapAmount }) =>
    editorBalancesWithPot(players, cps, balancesPot, POT_SINK_NAME, {
      preferCreditors: prefer,
      shortfallMap,
      shortfallCapAmount,
      unit5: true,
      roundingDirs: dirs,
    }),
  derive: ({
    players,
    cps,
    manualPayments,
    prefer,
    dirs,
    shortfallMap,
    bonusesMap,
    potAmount,
    potLegAmount,
    potDepositAmount,
    edenName,
  }) =>
    savedSettlement(
      players,
      cps,
      {
        basis: settlementBasis(players, cps),
        manualPayments,
        preferCreditors: prefer,
        roundingDirs: dirs,
        shortfall: shortfallMap,
        bonuses: bonusesMap,
      },
      {
        potAmount,
        potLegAmount: potLegAmount ?? undefined,
        potDepositAmount: potDepositAmount ?? undefined,
        potSinkName: POT_SINK_NAME,
        edenName: edenName || undefined,
      }
    ),
  pickBalances: (derived, fallback) =>
    derived && !derived.manualError ? derived.balances : fallback,
  remaining: ({ derived, balances, cps, prefer, potAmount }) =>
    derived && !derived.manualError
      ? derived.remaining
      : settleFromBalances(balances, cps, {
          preferCreditors: potAmount > 0 ? [POT_SINK_NAME, ...prefer] : prefer,
        }),
  /* הקופה פרטית למנהל — שורות הכיור לא יוצאות לטקסט החלוקה. */
  textRemaining: (remaining) => ({
    ...remaining,
    transfers: (remaining.transfers || []).filter(
      (t) => t.to !== POT_SINK_NAME && t.to !== RESIDUAL_SINK_NAME
    ),
  }),
  /* סכום ידני מתעגל למעלה לכפולת־5 כבר בעורך (§8). */
  roundManualAmount: (n) => ceil5(n),
};

const legacyEraOps = {
  rawOpening: (players, cps) => openingBalances(players, cps),
  opening: ({ players, cps, balancesPot, potAmount, prefer, shortfallMap }) => {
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
  derive: () => null,
  pickBalances: (_derived, fallback) => fallback,
  remaining: ({ balances, cps, prefer, potAmount }) =>
    settleFromBalances(balances, cps, {
      preferCreditors: potAmount > 0 ? [POT_SINK_NAME, ...prefer] : prefer,
    }),
  textRemaining: (remaining) => remaining,
  roundManualAmount: (n) => Math.round(n),
};

/* ליבת החישוב של עורך החלוקה הידנית — חולצה מ־LiveSettlementBuilder
   (גל C1, מנה 1): מודל הפתיחה, ה־state המקומי, אפקט זריעת התשלומים
   והנגזרות. אותו קוד בדיוק, שורה מול שורה; הידיות וה־JSX נשארו ברכיב. */
export function useSettlementEditorState({
  players,
  cps,
  endedAt,
  summaryText,
  title,
  initialPayments = [],
  initialPreferCreditors = [],
  initialRoundingDirs = {},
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
}) {
  /* עידן־הקופה (unit5Era): העורך חייב לחשב בדיוק כמו ה־resolver ששומר את
     התוכנית (savedSettlement) — יתרות מעוגלות לחמישיות, הצעות ממנוע
     החמישיות, וסכום ידני מעוגל למעלה (§8). כשהעורך חישב במודל הישן
     (settle בלי עיגול), התקרה שהוא הציע (179) נדחתה בשמירה (175) והכפתור
     נראה מת (באג 6.12.2026). במסלול לגאסי — ההתנהגות הקודמת בדיוק. */
  const potEra = unit5Era;
  const eraOps = potEra ? potEraOps : legacyEraOps;
  // חוסר המימון (זכיות + קופה − חובות) הוא ה"חוסר" שהעורך מחלק בין המרוויחים.
  const rawOpening = useMemo(
    () => eraOps.rawOpening(players, cps, potAmount),
    [players, cps, potAmount, eraOps]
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
  /* שיוך חוסר ידני (בקשת עדן): מפת שם → סכום שכל זוכה סופג בפועל.
     ברירת המחדל היא המפה השמורה (initialShortfall) — ריקה = החלוקה
     האוטומטית הקיימת. שינוי במפה הוא שינוי בסיס (כמו prefer/dirs):
     מאפס העברות ידניות ושומר דרך onChange עם opts.shortfall. */
  /* הזריעה היא בצורה הנצרכת (מעוגלת־למעלה §8.5, כמו שה־resolver צורך
     מפה שמורה) — כך שיתרות העורך וה«זמין» של התוספות מחושבים מול אותה
     מפה בדיוק שהשמירה אוכפת, גם כשהאחסון נשא ערך לא־כפול־5 ישן. */
  const [shortfallAssign, setShortfallAssign] = useState(
    () => roundShortfallMapUp5(normalizeShortfallAssign(initialShortfall)).map
  );
  /* תוספות־עדן ידניות (בקשת עדן): מפת שם → סכום שעדן מוסיף לשחקן
     מכיסו. ברירת המחדל היא המפה השמורה (initialBonuses) — ריקה = אין
     תוספות, התנהגות זהה לקודם. כמו שיוך החוסר, שינוי במפה הוא שינוי
     בסיס: מאפס העברות ידניות ושומר דרך onChange עם opts.bonuses.
     נצרך בעידן־הקופה בלבד (ה־resolver בלגאסי מתעלם מהשדה). */
  const [bonuses, setBonuses] = useState(() => normalizeBonuses(initialBonuses));
  const bonusesKeyStr = bonusesKey(bonuses);
  // יתרות העבודה של העורך הן הזכאויות נטו (אחרי חלוקת החוסר): במסלול הקופה —
  // אחרי מפת החוסר השמורה אם יש, אחרת אחרי החלוקה האוטומטית לפי ההעדפה.
  // ככה תקרת ההעברה (maxPayable/ולידציית applyManualPayment) היא תמיד
  // min(חוב נותר, זכאות נטו נותרת) — אי אפשר לרשום מעבר למה שמגיע למקבל.
  // מפת החוסר היא state מקומי — המפתח ל־useMemo הוא החתימה הקנונית
  // שלה (פרימיטיב יציב), לא זהות האובייקט שמשתנה בין רינדורים.
  const shortfallKey = shortfallAssignKey(shortfallAssign);
  const openingBase = useMemo(
    () => {
      const shortfallMap = shortfallKey ? shortfallAssign : undefined;
      /* הזנת קופה ליתרות העורך (איחוד §8, 6.12.2026): עם מפת חוסר שמורה —
         ההפקדה בפועל (כמו ענף המפה ב־resolver); בלעדיה — סכום התוכנית
         (הרשום). ככה תקרות העורך זהות לאלה שהשמירה אוכפת בכל מסלול. */
      /* רק שיוך חי מפעיל את הזנת ההפקדה — מפה שכולה ערכים מתים שקולה
         למפה ריקה (תיקון QA). החיות היא בדיוק של ה־resolver
         (liveShortfallMap מול אותה מסגרת): גם ערך על שחקן ביתרת 0 הוא
         חי ומפעיל את מסלול־המפה, אף שחיתוכו 0 — בדיקת winnerNames
         (נטו > 0 בלבד) החמיצה אותו ופתחה פער הזנה מול ה־resolver
         (סריקת אותה־משפחה, חוסם QA 3). */
      const hasLiveAssign =
        shortfallMap &&
        Object.keys(liveShortfallMap(rawOpening.balances, shortfallMap, POT_SINK_NAME)).length > 0;
      const balancesPot =
        hasLiveAssign && potDepositAmount != null
          ? potDepositAmount
          : potAmount;
      return eraOps.opening({
        players,
        cps,
        balancesPot,
        potAmount,
        prefer,
        shortfallMap,
        dirs,
        /* תקרת חיתוך במסגרת הרשום (כמו ב־resolver): rawOpening חושב מול
           potAmount הרשום, גם כשהיתרות מוזנות בהפקדה. התקרה היא
           shortfallCapForFrame על אותה מסגרת — בערב עם חוסר, ceil5 של
           החוסר בלבד וערך־חייב במפה מת לחלוטין (חוסם QA 3). */
        shortfallCapAmount: shortfallCapForFrame(rawOpening, shortfallAssign, POT_SINK_NAME),
      });
    },
    [players, cps, prefer, potAmount, potDepositAmount, shortfallKey, eraOps, dirs, shortfallAssign, winnerNames]
  );

  /* תוספות־עדן מול יתרות הפתיחה של העורך: המפה הנצרכת היא המעוגלת
     למעלה (§8.5) — בדיוק מה שה־resolver יחיל — והזמין הוא יתרתו
     החיובית של עדן ביתרות שלפני התוספות, אותו בסיס כמו ב־resolver.
     יתרות העבודה הן אחרי התוספות (כשהמפה תקינה), כדי שתקרות ההעברה
     והזריעה יעמדו מול אותן יתרות שהשמירה אוכפת. מפה לא־תקינה לא
     מוחלת גם כאן — ה־resolver ידווח עליה ב־derived.bonusError. */
  const consumedBonuses = potEra ? roundBonusesUp5(bonuses).map : bonuses;
  const bonusCheck = bonusStatus(openingBase.balances, consumedBonuses, edenName, POT_SINK_NAME);
  const opening =
    potEra && bonusCheck.ok && bonusCheck.total > 0
      ? {
          ...openingBase,
          balances: applyBonuses(openingBase.balances, bonusCheck.map, edenName, POT_SINK_NAME),
        }
      : openingBase;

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
  /* בסיס החישוב = העדפת זוכים + כיווני עיגול + שיוך חוסר ידני + תוספות־
     עדן. שינוי בכל אחד מהם מאפס את ההעברות הידניות ושומר רשומה
     מעודכנת — אותו מנגנון בדיוק. */
  const basisKey = `${preferKey}\n${dirsKey}\n${shortfallKey}\n${bonusesKeyStr}`;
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
        onChange?.([], {
          preferCreditors: prefer,
          roundingDirs: dirs,
          shortfall: shortfallAssign,
          bonuses,
        });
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
  const derived = useMemo(
    () =>
      eraOps.derive({
        players,
        cps,
        manualPayments,
        prefer,
        dirs,
        shortfallMap: shortfallAssign,
        bonusesMap: bonuses,
        potAmount,
        potLegAmount,
        potDepositAmount,
        edenName,
      }),
    [eraOps, players, cps, manualPayments, prefer, dirs, potAmount, potLegAmount, potDepositAmount, edenName, shortfallAssign, bonuses]
  );
  const balances = eraOps.pickBalances(derived, stateBalances);

  /* כיסוי החוסר על ידי השיוך הידני — מול החוסר הגולמי שהמנוע מדווח
     (rawOpening.shortfall), במדידת העולם המעוגל (ראו lib/shortfallAssign).
     רק ערכים חיים נספרים: ערך־חייב/כיור/זר שנטען מהאחסון הוא מת לחלוטין
     (אותו סינון של ה־resolver) — אחרת התצוגה הייתה מדווחת "מכוסה"
     כשה־resolver חותך פחות (אותה משפחת חוסם QA 3). */
  const coverage = useMemo(
    () =>
      shortfallCoverage(
        rawOpening.shortfall,
        liveShortfallMap(rawOpening.balances, shortfallAssign, POT_SINK_NAME)
      ),
    [rawOpening, shortfallAssign]
  );

  const debtors = debtorsOf(balances);
  const creditors = creditorsOf(balances);
  const remaining = useMemo(
    () => eraOps.remaining({ derived, balances, cps, prefer, potAmount }),
    [eraOps, derived, balances, cps, prefer, potAmount]
  );
  const settlementText = useMemo(
    () =>
      buildManualSettlementText({
        manualPayments,
        remaining: eraOps.textRemaining(remaining),
        now: endedAt || openedAt,
      }),
    [manualPayments, remaining, endedAt, openedAt, eraOps]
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

  return {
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
  };
}
