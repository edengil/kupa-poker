"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { store, flushStore, subscribeStoreKey } from "@/lib/store";
import { buildReport, DEFAULT_BUYIN, ENTRY } from "@/lib/report";
import { nightSummaryText } from "@/lib/nightShare";
import { C } from "@/lib/poker/colors";
import { fmt, fmtAmount } from "@/lib/poker/format";
import { r2, AL, canon, waSend, potForBuyin } from "@/lib/poker/helpers";
import { applyTipTotalsToPlayers, canonLivePlayers, liveAlreadySaved } from "@/lib/liveMerge";
import { pickLiveMeta } from "@/lib/liveMeta";
import { computeLiveRebuys } from "@/lib/poker/liveRebuys";
import { labelAction, undoLast } from "@/lib/liveActionLog";
import { buildPlayersView, playerChips, effectivePot } from "@/lib/liveView";
import { computeLivePace, averageNightMs, formatClock } from "@/lib/poker/livePace";
import { notifyTransfersSettlement } from "@/lib/poker/notifyTransfersClient";
import { detectLiveRecords, liveRecordAnnouncement } from "@/lib/poker/liveRecords";
import { postToGroup } from "@/lib/postToGroup";
import { getConfig, onConfig, setConfig, LIVE_KEY } from "@/lib/poker/config";
import { brokenRecords } from "@/lib/poker/brokenRecords";
import { createLiveTipActions } from "./live/liveTipActions";
import { createLivePlayerActions } from "./live/livePlayerActions";
import { IconBtn, Empty, RoundBtn, inputStyle } from "./ui";
import { SavedSettlementEditor } from "./SavedSettlementEditor";
import { LiveDistributionPanel } from "./live/LiveDistributionPanel";
import { LivePlayerSetupPanel } from "./live/LivePlayerSetupPanel";
import { LiveBuyinControls } from "./live/LiveBuyinControls";
import { LivePlayerRow } from "./live/LivePlayerRow";
import { LivePotPanel } from "./live/LivePotPanel";
import { LiveRebuysBoard } from "./live/LiveRebuysBoard";
import { LiveBitShare, LiveShareSheet, LiveSendPrompt } from "./live/LiveShare";
import { PlanCard } from "./PlanCard";
import { BotToggle } from "./BotToggle";
import { PokerTable } from "./PokerTable";
import { Plus, Minus, UserPlus, Coins, X } from "./icons";
import { brassCta, sectionEyebrow, sectionTitle } from "@/lib/poker/festive";
import { buildNightRecord } from "./live/buildNightRecord";

/* שעון לפעולות משתמש בתוך handlers (לא לרינדור) — saveNight ודומיו. */
const nowMs = () => Date.now();

/* טאב לייב — חולץ מ-PokerApp.jsx כ-JSX נקי. */
export function LiveTab({
  db,
  commit,
  onGameStart,
  renderRsvps,
  onRecords,
  onPlanShared,
}) {
  const A = AL(db);
  /* נוכחות ~100 יום אחרונים + סה"כ — משותף להצעות ולהצגת שחקנים בשולחן */
  const activity = useMemo(() => {
    const aliases = AL(db);
    const dates = db.sessions.map((s) => s.iso).sort();
    const latest = dates.length ? dates[dates.length - 1] : null;
    // חלון "החודשים האחרונים": ~100 ימים אחורה מהערב האחרון
    const cutoff = latest
      ? new Date(new Date(latest).getTime() - 100 * 864e5).toISOString().slice(0, 10)
      : "0000-00-00";
    const recent = {},
      allc = {};
    for (const s of db.sessions) {
      const seen = new Set();
      for (const e of s.entries) {
        const n = canon(e.name, aliases);
        if (seen.has(n)) continue;
        seen.add(n);
        allc[n] = (allc[n] || 0) + 1;
        if (s.iso >= cutoff) recent[n] = (recent[n] || 0) + 1;
      }
    }
    return { recent, allc };
  }, [db]);
  const known = useMemo(() => {
    const aliases = AL(db);
    const { recent, allc } = activity;
    const names = new Set(Object.keys(allc));
    (db.roster || []).forEach((n) => names.add(canon(n, aliases)));
    // הכי פעילים לאחרונה קודם, אחר כך לפי סה"כ, ואז א"ב
    return [...names].sort(
      (a, b) =>
        (recent[b] || 0) - (recent[a] || 0) ||
        (allc[b] || 0) - (allc[a] || 0) ||
        a.localeCompare(b, "he")
    );
  }, [db, activity]);
  const [cfg, setCfg] = useState(getConfig());
  useEffect(() => onConfig(setCfg), []);
  const cps = cfg.chipsPerShekel || 2;
  const [players, setPlayers] = useState([]); // {name, buyin(₪), cashout(chips string), tipsGiven?}
  const anyCash = players.some((p) => p.cashout !== "");
  /** במשחק: לפי פעילות. בסגירה: זוכים → שורה → חייבים → פתוחים למטה. */
  const playersView = useMemo(
    () =>
      buildPlayersView(players, {
        recent: activity.recent,
        allc: activity.allc,
        aliases: AL(db),
        anyCash,
        cps,
      }),
    [players, activity, db, anyCash, cps]
  );
  const [name, setName] = useState("");
  const [addAmt, setAddAmt] = useState(() => cfg.defaultBuyin || DEFAULT_BUYIN);
  const [savings5, setSavings5] = useState(true); // 5% לקופת החיסכון — דלוק אוטומטית בכל משחק (עדן, 2026-10-14); הכפתור מכבה לערב ספציפי
  const [potDraft, setPotDraft] = useState(""); // עריכת המנהל לסכום קופת הערב — ריק = המחושב האוטומטי (עדן, 19.10)
  const [entriesCount, setEntriesCount] = useState(""); // כניסות שהכנתי (מלאי כולל)
  const [share, setShare] = useState(null);
  const [settleBuilder, setSettleBuilder] = useState(null);
  const [hydrated, setHydrated] = useState(false);
  const [startedAt, setStartedAt] = useState(null); // חותמת זמן התחלת המשחק
  const [prompt, setPrompt] = useState(null); // הצעה לשלוח עדכון אחרי כניסה
  const [nowTs, setNowTs] = useState(() => Date.now()); // מתקתק לטיימר החי
  /* טיפים + מילוי זוגי — נשמרים בלייב; מילוי זוגי רק מהאפליקציה (לא בוואטסאפ) */
  const [tips, setTips] = useState([]);
  const [coupleFills, setCoupleFills] = useState([]);
  const [actionLog, setActionLog] = useState([]);
  const [handOfNight, setHandOfNight] = useState(""); // יד הערב — טקסט חופשי, נשמר עם הערב
  const [liveAnnounced, setLiveAnnounced] = useState([]); // מפתחות שיאים חיים שכבר הוכרזו הערב (דדופ)
  /* צילום ההזמנה ברגע פתיחת המשחק: אישורי הגעה + מיקום (התוכנית נמחקת כשהמשחק מתחיל) */
  const [planSnap, setPlanSnap] = useState(null);
  const rsvpRowsRef = useRef([]);
  const handleRsvpRows = (rows) => {
    rsvpRowsRef.current = Array.isArray(rows) ? rows : [];
  };
  const [menuIdx, setMenuIdx] = useState(null); // תפריט עדין למילוי זוגי
  const [tipPickerIdx, setTipPickerIdx] = useState(null); // שורת שחקן עם בוחר טיפ פתוח
  const [tipAmt, setTipAmt] = useState(""); // סכום (ג'יטונים) בבוחר הטיפ הידני
  const [tipListName, setTipListName] = useState(null); // שחקן שרשימת הטיפים שלו פתוחה
  const [tipDelConfirm, setTipDelConfirm] = useState(null); // מזהה אירוע טיפ שממתין לאישור מחיקה
  const longPressRef = useRef(null);
  /* שדות שהבוט כותב (applied/pending/closing/מחמאות) — נשמרים כדי לא לדרוס אותם */
  const liveMetaRef = useRef({});
  const cashoutDraftRef = useRef({}); // ערך יצא לפני עריכה — ליומן ביטול
  const dbRef = useRef(db); // ה־db העדכני לקריאות מתוך מנוי הרקע (ההידרציה חד־פעמית)
  useEffect(() => {
    dbRef.current = db;
  }, [db]);
  const lastLiveRawRef = useRef(null); // מחרוזת הלייב האחרונה שיושמה מהחנות — דילוג על אימוץ כפול
  const hydratedRef = useRef(false);
  useEffect(() => {
    hydratedRef.current = hydrated;
  }, [hydrated]);

  /* איפוס מלא של מצב הלייב — ערב שהסתיים/נוקה. משותף לגילוי ערב שמור
     ב־db ולאימוץ מרוחק של לייב ריק. */
  const resetLiveState = () => {
    setPlayers([]);
    setEntriesCount("");
    setStartedAt(null);
    setSavings5(true); // הערב הבא מתחיל שוב עם 5% אוטומטי
    setLiveAnnounced([]);
    setTips([]);
    setCoupleFills([]);
    setActionLog([]);
    setHandOfNight("");
    setPlanSnap(null);
    /* ממצא 22: גם טיוטת הקופה ומטא־הלייב מתאפסים — בלעדיהם טיוטת הערב
       הקודם הייתה נרשמת שוב בקופת הערב הבא, ו־applied ישן היה רוכב עליו. */
    setPotDraft("");
    liveMetaRef.current = {};
    /* גל Whapi 2: כל נתיב שמנקה/מסיים את הלייב מהאפליקציה מכבה גם את
       הבוט — כמו saveNight. עד הגל, משחק שבוטל השאיר בוט דלוק לנצח
       (שורש שריפת המכסה). הכיבוי עובר דרך setConfig, שדוחף botOn
       לשרת מיד (flush), לא דרך טיוטת הלייב. הממתינים חיים בתוך
       liveMetaRef — הניקוי שלו כאן סוגר אותם עם הערב (הכרעת D2). */
    if (getConfig().botOn) setConfig({ botOn: false });
  };

  /* יישום בלוב לייב מהחנות על כל פלחי המצב. ההידרציה בטעינה והאימוץ
     המרוחק חולקים את אותה דרך בדיוק, כדי שעדכון מהבוט ייראה כמו טעינה. */
  const applyLiveBlob = (d) => {
    const liveTips = Array.isArray(d.tips) ? d.tips : [];
    if (Array.isArray(d.players)) {
      setPlayers(applyTipTotalsToPlayers(canonLivePlayers(d.players, A), liveTips, A));
    }
    if (d.entriesCount !== undefined) setEntriesCount(d.entriesCount);
    if (d.addAmt) setAddAmt(d.addAmt);
    if (d.savings5 !== undefined) setSavings5(d.savings5 !== false);
    if (typeof d.potDraft === "string") setPotDraft(d.potDraft);
    if (d.startedAt) setStartedAt(d.startedAt);
    if (Array.isArray(d.tips)) setTips(liveTips);
    if (Array.isArray(d.coupleFills)) setCoupleFills(d.coupleFills);
    if (Array.isArray(d.actionLog)) setActionLog(d.actionLog);
    if (typeof d.handOfNight === "string") setHandOfNight(d.handOfNight);
    if (Array.isArray(d.liveAnnounced)) setLiveAnnounced(d.liveAnnounced);
    if (d.planSnap && typeof d.planSnap === "object") setPlanSnap(d.planSnap);
    // מטא־הבוט נשמר כמו שהוא דרך pickLiveMeta — כולל חותמות
    // התזכורות של הבוט, ששמירת אפליקציה בלי הן הייתה מאפסת (ממצא 5)
    liveMetaRef.current = pickLiveMeta(d);
  };

  /* הגרסאות העדכניות של מיישמי הלייב — למנוי הרקע, שרץ פעם אחת בלבד. */
  const liveApplyRef = useRef(null);
  useEffect(() => {
    liveApplyRef.current = { applyLiveBlob, resetLiveState };
  });

  // שחזור משחק פעיל אחרי סגירת האפליקציה
  useEffect(() => {
    let alive = true;
    (async () => {
      const raw = await store.get(LIVE_KEY);
      if (alive && raw) {
        lastLiveRawRef.current = raw;
        try {
          const d = JSON.parse(raw);
          /* שריד של ערב שכבר נסגר ונשמר — לא משחזרים; מנקים את מצב הלייב */
          if (liveAlreadySaved(d, db?.sessions)) {
            store.set(LIVE_KEY, "");
            if (alive) setHydrated(true);
            return;
          }
          applyLiveBlob(d);
        } catch {}
      }
      if (alive) setHydrated(true);
    })();
    return () => {
      alive = false;
    };
    // שחזור חד־פעמי בטעינה בלבד: db/A נקראים כצילום של רגע הטעינה. הגעת db
    // מאוחרת מטופלת באפקט הניקוי הייעודי למטה — הוספתם לכאן תשחזר שוב ושוב.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* אימוץ מרוחק שקט של הלייב: checkLive/ה־flush זרעו במטמון החנות לייב
     ממוזג מהשרת ופרסמו את המפתח — מיישמים את הבלוב על המצב במקום. יציאות
     שהבוט רשם מופיעות מיד, בלי הרכבה מחדש של הטאב: טיוטות שדות, תפריטים
     פתוחים ומיקום הגלילה שורדים. */
  useEffect(() => {
    const adopt = async () => {
      if (!hydratedRef.current) return; // לפני ההידרציה — היא קוראת את המטמון העדכני בעצמה
      const raw = await store.get(LIVE_KEY);
      if (raw === lastLiveRawRef.current) return;
      lastLiveRawRef.current = raw;
      const fns = liveApplyRef.current;
      if (!fns) return;
      if (raw == null || raw === "") {
        fns.resetLiveState(); // המשחק נגמר/נוקה בצד השרת — מנקים גם כאן
        return;
      }
      let d;
      try {
        d = JSON.parse(raw);
      } catch {
        return;
      }
      if (liveAlreadySaved(d, dbRef.current?.sessions)) {
        store.set(LIVE_KEY, "");
        fns.resetLiveState();
        return;
      }
      fns.applyLiveBlob(d);
    };
    return subscribeStoreKey(LIVE_KEY, () => {
      void adopt();
    });
  }, []);

  // שמירה אוטומטית בכל שינוי
  useEffect(() => {
    if (!hydrated) return;
    if (players.length === 0) {
      store.set(LIVE_KEY, "");
      return;
    }
    store.set(
      LIVE_KEY,
      JSON.stringify({
        ...liveMetaRef.current,
        players,
        entriesCount,
        addAmt,
        savings5,
        potDraft,
        startedAt,
        tips,
        coupleFills,
        actionLog,
        handOfNight,
        liveAnnounced,
        planSnap,
        cps,
        editedAt: Date.now(),
      })
    );
  }, [players, entriesCount, addAmt, savings5, potDraft, startedAt, tips, coupleFills, actionLog, handOfNight, liveAnnounced, planSnap, cps, hydrated]);

  // שריד לייב של ערב שכבר נשמר — אם ה-db נטען רק אחרי שהלייב שוחזר,
  // מנקים את המשחק המת ברגע שמתגלה שהוא כבר קיים כערב שמור.
  useEffect(() => {
    if (!hydrated || !startedAt || players.length === 0) return;
    if (!liveAlreadySaved({ startedAt }, db?.sessions)) return;
    store.set(LIVE_KEY, "");
    // ניקוי מצב כשה־db מגלה שהערב כבר שמור — סנכרון מול מקור חיצוני (המסד),
    // לא נגזרת של הרינדור; אין דרך לבצעו בשלב הרינדור בלי לכתוב לחנות באמצעו.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    resetLiveState();
  }, [hydrated, startedAt, players.length, db?.sessions]);

  // שיא חי נשבר באמצע הערב → הכרזה בקבוצה פעם אחת לכל שיא+שחקן.
  // רק כשהבוט דלוק; נכשל בשקט כמו שאר ההכרזות — המשחק חשוב יותר.
  useEffect(() => {
    if (!hydrated || !cfg.botOn || players.length === 0) return;
    const fresh = detectLiveRecords({
      db,
      players,
      announced: liveAnnounced,
    });
    if (!fresh.length) return;
    // סימון "הוכרז" הוא ספר־החשבונות של אפקט ההכרזה החיצוני (שליחה לקבוצה) —
    // חייב להישמר יחד עם השליחה, באותו אפקט.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLiveAnnounced((prev) => [...new Set([...prev, ...fresh.map((r) => r.key)])]);
    const text = liveRecordAnnouncement(fresh);
    if (text) {
      postToGroup(text).catch((e) =>
        console.warn("live record announce failed:", e.message)
      );
    }
  }, [players, cfg.botOn, hydrated, db, liveAnnounced]);

  // ערב חדש מתחיל מרשימת שחקנים ריקה — הדדופ של ההכרזות מתאפס בכל נתיב
  // שרוקן את השחקנים (ביטול משחק, ניקוי ערב שמור, סיום שמירה), לא באפקט נפרד.

  // ההצעה נעלמת לבד אחרי 15 שניות כדי לא להפריע
  useEffect(() => {
    if (!prompt) return;
    const id = setTimeout(() => setPrompt(null), 15000);
    return () => clearTimeout(id);
  }, [prompt]);

  // שעון חי — מתעדכן כל שנייה כל עוד יש משחק פעיל
  useEffect(() => {
    if (!startedAt || players.length === 0) return;
    const id = setInterval(() => setNowTs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [startedAt, players.length]);
  const now = new Date();
  const dLbl = `${String(now.getDate()).padStart(2, "0")}.${String(now.getMonth() + 1).padStart(2, "0")}.${now.getFullYear()}`;
  /* פעולות השחקן והקנייה חולצו ל־live/livePlayerActions (גל 8, 8.2) */
  const { addPlayer, bump, editBuyin, setField, commitCashout, rm } =
    createLivePlayerActions({
      players,
      aliases: A,
      addAmt,
      savings5,
      startedAt,
      planSnap,
      db,
      commit,
      onGameStart,
      rsvpRowsRef,
      cashoutDraftRef,
      setPlayers,
      setActionLog,
      setName,
      setStartedAt,
      setPlanSnap,
      setPrompt,
    });
  const undoAction = () => {
    const out = undoLast({ players, tips, coupleFills, actionLog });
    if (!out) return;
    setPlayers(out.players);
    setTips(out.tips);
    setCoupleFills(out.coupleFills);
    setActionLog(out.actionLog);
    // ביטול שאינו שינוי מצב (התראת כשל וואטסאפ) עדיין חייב להיראות (4.4)
    if (out.notice) alert(out.notice);
  };
  const pot = r2(players.reduce((s, p) => s + (+p.buyin || 0), 0));
  // קופת החיסכון כשהמתג דלוק — נוסחת הקופה האחת (גל 4, ממצא 14):
  // סכום potForBuyin על קניית כל שחקן, כמו בצבירת הבוט והלייב.
  const savingsPot = savings5 ? r2(players.reduce((s, p) => s + potForBuyin(+p.buyin || 0), 0)) : 0;
  const rebuyBoard = useMemo(() => computeLiveRebuys(players, A), [players, A]);
  const potChips = players.reduce((s, p) => s + playerChips(p, cps), 0);
  const nets = players.map((p) => ({
    name: p.name,
    net: p.cashout === "" ? null : r2((+p.cashout || 0) / cps - (+p.buyin || 0)),
  }));
  const settled = nets.filter((n) => n.net !== null);
  const canFinish = players.length > 0 && players.every((p) => p.cashout !== "");
  const netSum = r2(settled.reduce((s, n) => s + n.net, 0));
  const cashSumChips = players.reduce(
    (s, p) => s + (p.cashout === "" ? 0 : +p.cashout || 0),
    0
  );

  // מונה כניסות: כניסה אחת = ENTRY₪ (הקבוע האחד מ־report). בשימוש = הקופה חלקי ENTRY. נותרו = שהכנתי פחות בשימוש.
  const entriesUsed = r2(pot / ENTRY);
  const entriesPrepared = entriesCount === "" ? null : +entriesCount || 0;
  const entriesLeft = entriesPrepared === null ? null : r2(entriesPrepared - entriesUsed);

  // דוח ביט מתעדכן — בפורמט הקבוצה
  // אותו מפרמט בדיוק שהבוט בוואטסאפ משתמש בו — כדי ששני הטקסטים לא יתפצלו
  const bitReport = useMemo(
    () =>
      buildReport({
        players,
        entriesCount,
        startedAt,
        now: nowTs,
        cps,
      }),
    [players, entriesCount, startedAt, nowTs, cps]
  );
  /* קצב חי: פעולות לשעה מהיומן, וסיום משוער לפי משך הערב החציוני ההיסטורי */
  const avgNightMs = useMemo(() => averageNightMs(db.sessions), [db]);
  const livePace = computeLivePace({
    startedAt,
    actionCount: actionLog.length,
    now: nowTs,
    avgNightMs,
  });
  async function saveNight() {
    if (players.some((p) => p.cashout === "")) {
      alert("יש שחקנים שעדיין לא הוזנו להם ג׳יטונים ביציאה. יש להשלים את כולם לפני סיום הערב (גם 0).");
      return;
    }
    /* בניית רשומת הערב חולצה ל־live/buildNightRecord (גל 8, 8.2) —
       כאן נשארות רק תופעות הלוואי: שיאים, commit, שטיפה והתראות. */
    const built = buildNightRecord({
      players,
      cps,
      cashSumChips,
      potChips,
      startedAt,
      planSnap,
      db,
      aliases: A,
      tips,
      coupleFills,
      actionLog,
      handOfNight,
      savings5,
      savingsPot,
      potDraft,
      nowMs,
    });
    if (built.status !== "ok") return;
    const { rec, roster, endedAt } = built;
    const { d, mo, y } = built.dateParts;
    /* גל 7 (7.5): מונה הקופה הקבוצתי db.savingsPot כבר לא מתוחזק
       ידנית — היתרה נגזרת תמיד מ־potOverview (סכום ה"בפועל" של הערבים
       פחות המשיכות). השדה הישן נשאר בנתונים כמו שהוא, לא נכתב ולא
       נקרא. הסכום שאושר לערב נשמר על הערב עצמו (rec.savingsPot). */
    // שבירת שיאים נבדקת מול ה-db שלפני ההוספה — ואם נשבר משהו, הבוט מכריז בקבוצה
    if (typeof onRecords === "function") {
      try {
        const broken = brokenRecords(db, rec);
        if (broken.length) onRecords(broken);
      } catch (e) {
        console.warn("record check failed:", e.message);
      }
    }
    commit({
      ...db,
      sessions: [...db.sessions, rec].sort((a, b) => a.iso.localeCompare(b.iso)),
      roster,
      plan: null, // הערב התקיים — ההזמנה כבר לא רלוונטית
    });
    store.set(LIVE_KEY, "");
    const saved = await flushStore();
    if (saved === false) {
      alert("הערב נשמר במכשיר, אבל השמירה לשרת נכשלה. השאר את המסך פתוח עד שמופיע «כל השינויים נשמרו».");
    } else {
      // הערב נשמר — שולח לכל שחקן פוש אישי עם ההעברות שלו (למי להעביר / מי יעביר אליו)
      void notifyTransfersSettlement(rec.id);
    }
    /* סיכום + טיפים; חלוקה ידנית במסך נפרד לפני שליחה לקבוצה */
    const summaryText = nightSummaryText({ ...rec, cps }, A);
    const playersSnap = players.map((p) => ({ ...p }));
    setPlayers([]);
    setEntriesCount("");
    setStartedAt(null);
    setSavings5(true); // הערב הבא מתחיל שוב עם 5% אוטומטי
    setTips([]);
    setCoupleFills([]);
    setActionLog([]);
    /* ממצא 22: טיוטת הקופה ומטא־הלייב של הערב שנסגר לא עוברים הלאה —
       טיוטה ישנה הייתה מתאמתת שוב כקופת הערב הבא בשמירתו. */
    setPotDraft("");
    liveMetaRef.current = {};
    setHandOfNight("");
    setPlanSnap(null);
    setMenuIdx(null);
    setTipPickerIdx(null);
    setTipAmt("");
    setTipListName(null);
    setTipDelConfirm(null);
    // הערב נסגר — הבוט חוזר לישון עד המשחק הבא
    if (getConfig().botOn) setConfig({ botOn: false });
    setSettleBuilder({
      sessionId: rec.id,
      players: playersSnap,
      cps,
      endedAt,
      summaryText,
      title: `חלוקה ${d}.${mo}.${y}`,
    });
  }

  /* משחק מושעה (גל Whapi 2, כלב־השמירה): הלייב השמור חי ב־db תחת
     suspendedLive — אותו אובייקט לייב בדיוק, לא צורה שנייה. ההמשך
     מחזיר אותו ללייב דרך applyLiveBlob (עם שעון 6־שעות טרי ובוט
     דולק); הסגירה מחזירה אותו ללייב בלי הדלקה, והערב נסגר בנתיב
     החלוקה הרגיל (saveNight) אחרי השלמת היציאות — המשך־ואז־סגירה.
     ניקוי החריץ הוא suspendedLive: null מפורש — מיזוג ה־flush שומר
     מפתחות מרוחקים שחסרים מקומית, אז מחיקה בשקט לא הייתה מנקה. */
  const suspendedLive =
    db?.suspendedLive && typeof db.suspendedLive === "object" ? db.suspendedLive : null;
  const resumeSuspended = ({ restartClock }) => {
    if (!suspendedLive) return;
    const { suspendedAt: _suspendedAt, ...blob } = suspendedLive;
    applyLiveBlob(restartClock ? { ...blob, startedAt: nowMs() } : blob);
    commit({ ...db, suspendedLive: null });
    if (restartClock) setConfig({ botOn: true });
  };

  /* פעולות הטיפים והמילוי הזוגי חולצו ל־live/liveTipActions (גל 8, 8.2) */
  const { doCoupleFill, addManualTip, deleteManualTip } = createLiveTipActions({
    players,
    tips,
    tipAmt,
    aliases: A,
    setPlayers,
    setTips,
    setCoupleFills,
    setActionLog,
    setMenuIdx,
    setTipPickerIdx,
    setTipAmt,
    setTipDelConfirm,
  });

  return (
    <div style={{ marginTop: 4 }}>
      <BotToggle on={!!cfg.botOn} onChange={(v) => setConfig({ botOn: v })} health={cfg.botHealth || null} quota={cfg.waQuota || null} />
      {suspendedLive && players.length === 0 && (
        <div
          data-testid="suspended-game-card"
          style={{
            background: C.card,
            border: `1px solid ${C.brass}66`,
            borderRadius: 12,
            padding: 13,
            margin: "0 0 12px",
            fontSize: 13.5,
          }}
        >
          <div style={{ fontWeight: 700, marginBottom: 4 }}>⏸️ משחק מושעה — נשמר כמו שהוא</div>
          <div style={{ color: C.dim, fontSize: 13, marginBottom: 8 }}>
            המשחק היה פתוח 6 שעות בלי פעילות, אז כלב־השמירה השעה אותו ושמר את כל הנתונים.
            {suspendedLive.suspendedAt
              ? ` הושעה ב־${new Date(suspendedLive.suspendedAt).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })}.`
              : ""}
          </div>
          <div style={{ marginBottom: 4 }}>
            ♠ שחקנים: {(suspendedLive.players || []).map((p) => p.name).join(", ") || "—"}
          </div>
          <div style={{ marginBottom: 4 }}>
            💰 סך כניסות: {fmt(r2((suspendedLive.players || []).reduce((s, p) => s + (+p.buyin || 0), 0)))}₪
            {Array.isArray(suspendedLive.pendingApprovals) && suspendedLive.pendingApprovals.length > 0
              ? ` · ⏳ ממתינים לאישור: ${suspendedLive.pendingApprovals.map((p) => p.name).join(", ")}`
              : ""}
          </div>
          <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
            <button
              type="button"
              onClick={() => resumeSuspended({ restartClock: true })}
              style={{
                fontSize: 13,
                padding: "6px 14px",
                borderRadius: 8,
                cursor: "pointer",
                border: `1px solid ${C.brass}`,
                background: "transparent",
                color: C.brass,
                fontFamily: "inherit",
                fontWeight: 700,
              }}
            >
              ▶️ המשך משחק
            </button>
            <button
              type="button"
              onClick={() => resumeSuspended({ restartClock: false })}
              style={{
                fontSize: 13,
                padding: "6px 14px",
                borderRadius: 8,
                cursor: "pointer",
                border: `1px solid ${C.line}`,
                background: "transparent",
                color: C.dim,
                fontFamily: "inherit",
              }}
            >
              🏁 סגירת ערב מהנתונים השמורים
            </button>
          </div>
          <div style={{ color: C.dim, fontSize: 13, marginTop: 6 }}>
            «סגירת ערב» מחזירה את הנתונים לשולחן — משלימים יציאות וסוגרים ב«סיום ערב» כרגיל.
          </div>
        </div>
      )}
      {/* הזמנה לקבוצה (תאריך / מיקום / אישורי הגעה) — תמיד זמינה בלייב, לא תלויה בשולחן */}
      <PlanCard
        db={db}
        commit={commit}
        renderRsvps={
          renderRsvps ? (iso) => renderRsvps(iso, handleRsvpRows) : renderRsvps
        }
        onPlanShared={onPlanShared}
      />
      <LivePlayerSetupPanel
        name={name}
        setName={setName}
        addPlayer={addPlayer}
        known={known}
        players={players}
        cps={cps}
        setConfig={setConfig}
      />
      {players.length === 0 ? (
        <Empty text="♠ השולחן מחכה. הוסף שחקן ראשון — כל כניסה מוסיפה לקופה, והג'יטונים מתעדכנים לבד." />
      ) : (
        <>
          <div style={sectionTitle({ marginBottom: 8 })}>
            ♠ שחקנים בשולחן · {players.length}
          </div>
          <LiveBuyinControls
            savings5={savings5}
            onToggleSavings={() => setSavings5((v) => !v)}
            addAmt={addAmt}
            onAddAmt={setAddAmt}
            cps={cps}
          />

          <PokerTable
            players={players}
            cps={cps}
            addAmt={addAmt}
            pot={pot}
            potChips={potChips}
            onSeat={(i) => bump(i, addAmt)}
            startedAt={startedAt}
            elapsed={startedAt ? nowTs - startedAt : 0}
          />

          {livePace && (
            <div style={{ fontSize: 13, color: C.dim, textAlign: "center", margin: "6px 0 2px" }}>
              ⏱ קצב הערב: {livePace.actionsPerHour} פעולות לשעה
              {livePace.projectedEnd
                ? ` · סיום משוער ${formatClock(livePace.projectedEnd)}`
                : ""}
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {playersView.map(({ p, index: i, group }, rowIdx) => (
              <LivePlayerRow
                key={p.name + ":" + i}
                p={p}
                index={i}
                group={group}
                prevGroup={rowIdx > 0 ? playersView[rowIdx - 1].group : null}
                players={players}
                coupleFills={coupleFills}
                tips={tips}
                aliases={A}
                cps={cps}
                menuIdx={menuIdx}
                setMenuIdx={setMenuIdx}
                tipPickerIdx={tipPickerIdx}
                setTipPickerIdx={setTipPickerIdx}
                tipAmt={tipAmt}
                setTipAmt={setTipAmt}
                tipListName={tipListName}
                setTipListName={setTipListName}
                tipDelConfirm={tipDelConfirm}
                setTipDelConfirm={setTipDelConfirm}
                longPressRef={longPressRef}
                cashoutDraftRef={cashoutDraftRef}
                doCoupleFill={doCoupleFill}
                addManualTip={addManualTip}
                deleteManualTip={deleteManualTip}
                bump={bump}
                editBuyin={editBuyin}
                addAmt={addAmt}
                rm={rm}
                setField={setField}
                commitCashout={commitCashout}
              />
            ))}
          </div>

          <LivePotPanel
            pot={pot}
            potChips={potChips}
            entriesCount={entriesCount}
            setEntriesCount={setEntriesCount}
            entriesUsed={entriesUsed}
            entriesLeft={entriesLeft}
            bitReport={bitReport}
            waSend={waSend}
            setShare={setShare}
          />
          <LiveRebuysBoard board={rebuyBoard} />

          <label style={{ display: "block", fontSize: 13, color: C.dim, margin: "4px 0 12px" }}>
            🃏 יד הערב (לא חובה — טקסט חופשי, יישמר עם הערב ויופיע בעמוד הערב הציבורי)
            <input
              dir="auto"
              value={handOfNight}
              onChange={(e) => setHandOfNight(e.target.value)}
              placeholder="למשל: אבי תפס סטרייט פלוש על הריבר"
              style={{ ...inputStyle, marginTop: 4, width: "100%" }}
            />
          </label>

          {savings5 && players.length > 0 && (
            <div
              style={{
                background: C.card,
                border: `1px solid ${C.brass}66`,
                borderRadius: 12,
                padding: 13,
                margin: "0 0 12px",
                fontSize: 13.5,
              }}
            >
              <div style={{ fontWeight: 700, marginBottom: 4 }}>🏦 קופת חיסכון מהערב — לאישורך</div>
              <div style={{ color: C.dim, fontSize: 13, marginBottom: 8 }}>
                מחושב אוטומטית: {fmtAmount(savingsPot)}₪ (5% מהקניות) · יישמר בפועל {fmtAmount(effectivePot(savingsPot, ""))}₪ — עיגול למטה לכפולת־5. אם השדה ריק — יישמר הבפועל הזה.
              </div>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input
                  type="number"
                  min="0"
                  value={potDraft}
                  onChange={(e) => setPotDraft(e.target.value)}
                  placeholder={String(effectivePot(savingsPot, ""))}
                  aria-label="סכום קופה מאושר לערב"
                  style={{ ...inputStyle, width: 110 }}
                />
                <span>₪</span>
                {potDraft.trim() !== "" && (
                  <button
                    type="button"
                    onClick={() => setPotDraft("")}
                    style={{
                      fontSize: 13,
                      padding: "4px 10px",
                      borderRadius: 7,
                      cursor: "pointer",
                      border: `1px solid ${C.line}`,
                      background: "transparent",
                      color: C.dim,
                      fontFamily: "inherit",
                    }}
                  >
                    אפס לברירת המחדל
                  </button>
                )}
              </div>
              {potDraft.trim() !== "" && (
                <div style={{ fontSize: 13, color: C.brass, marginTop: 6 }}>
                  יישמר בפועל: {fmtAmount(effectivePot(savingsPot, potDraft))}₪
                </div>
              )}
              {potDraft.trim() !== "" && savingsPot - effectivePot(savingsPot, potDraft) > 0 && (
                <div style={{ fontSize: 13, color: C.brass, marginTop: 4 }}>
                  הפרש קופה אליך: +{fmtAmount(r2(savingsPot - effectivePot(savingsPot, potDraft)))}₪ — יזוכה לך בחלוקת הערב, לא ייכנס לקופה
                </div>
              )}
            </div>
          )}

          <LiveDistributionPanel
            anyCash={anyCash}
            netSum={netSum}
            cashSumChips={cashSumChips}
            potChips={potChips}
            cps={cps}
            canFinish={canFinish}
            onFinish={saveNight}
            actionLog={actionLog}
            onUndo={undoAction}
            onCancelGame={() => {
              if (confirm("לבטל את המשחק הפעיל? הנתונים שלו יימחקו.")) {
                /* איפוס מרשימה אחת (גל 4, 4.3): resetLiveState הוא מקור
                   האמת היחיד לאיפוס ערב — הרשימה הידנית שהייתה כאן פספסה
                   את startedAt/entriesCount/savings5/liveMetaRef, וערב חדש
                   ירש תאריך ו־5% ישנים. */
                resetLiveState();
                setMenuIdx(null);
                setTipPickerIdx(null);
                setTipAmt("");
                setTipListName(null);
                setTipDelConfirm(null);
              }
            }}
          />
        </>
      )}

      {settleBuilder && (
        <SavedSettlementEditor
          db={db} commit={commit} sessionId={settleBuilder.sessionId}
          onClose={() => setSettleBuilder(null)}
        />
      )}

      <LiveShareSheet
        share={share}
        dLbl={dLbl}
        aliases={A}
        onClose={() => setShare(null)}
      />
      <LiveSendPrompt
        prompt={prompt}
        bitReport={bitReport}
        onDismiss={() => setPrompt(null)}
      />
    </div>
  );
}
