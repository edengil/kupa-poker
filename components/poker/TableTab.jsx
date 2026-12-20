"use client";

import React, { useMemo, useState } from "react";
import { C } from "@/lib/poker/colors";
import { fmt, fmtGap, MONTHS } from "@/lib/poker/format";
import { AL, r2, toWhatsApp } from "@/lib/poker/helpers";
import { periodTotals, yearNum } from "@/lib/poker/totals";
import { Empty, GroupLabel, IconBtn, SegBar, Select } from "./ui";
import { Award, Crown, Share2 } from "./icons";
import { ShareSheet } from "./ShareSheet";
import { LastSettlementCard, SettlementHistory } from "./LastSettlementCard";
import { latestSession } from "@/lib/lastSession";
import { computeLeague } from "@/lib/poker/leaguePoints";
import { seasonWrapText } from "@/lib/poker/seasonWrap";
import { compareToLastMonth } from "@/lib/poker/monthCompare";
import { GroupMoMLine, MoMDelta } from "./MoMDelta";

function Ledger({ totals, official, readOnly = false, deltas = {}, moved = null }) {
  const winners = totals.filter((t) => t.amount > 0),
    losers = totals.filter((t) => t.amount < 0),
    zeros = totals.filter((t) => t.amount === 0);
  const sum = r2(totals.reduce((s, t) => s + t.amount, 0));
  const max = Math.max(1, ...totals.map((t) => Math.abs(t.amount)));

  const Row = ({ t, top }) => (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "8px 4px",
      }}
    >
      <span
        style={{
          flex: "0 0 96px",
          fontSize: 14,
          fontWeight: top ? 700 : 500,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          display: "flex",
          alignItems: "center",
          gap: 4,
        }}
      >
        {top && <Crown size={14} color={C.brass} />}
        {t.name}
      </span>
      <div
        style={{
          flex: 1,
          height: 7,
          borderRadius: 5,
          background: C.feltDeep,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            height: "100%",
            width: `${(Math.abs(t.amount) / max) * 100}%`,
            background: t.amount > 0 ? C.win : t.amount < 0 ? C.loss : C.dim,
            borderRadius: 5,
          }}
        />
      </div>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2 }}>
        <b
          style={{
            color: t.amount > 0 ? C.win : t.amount < 0 ? C.loss : C.dim,
            fontVariantNumeric: "tabular-nums",
            fontSize: 15,
          }}
        >
          {fmt(t.amount)}
        </b>
        <MoMDelta delta={deltas[t.name]?.delta} compact />
      </div>
    </div>
  );

  return (
    <div
      style={{
        background: C.card,
        border: `1px solid ${official ? C.brassSoft : C.line}`,
        borderRadius: 14,
        padding: "8px 14px",
      }}
    >
      {winners.length > 0 && <GroupLabel>מרוויחים</GroupLabel>}
      {winners.map((t, i) => (
        <Row key={t.name} t={t} top={i === 0} />
      ))}
      {zeros.length > 0 && (
        <div style={{ borderTop: `1px solid ${C.line}`, marginTop: 6, paddingTop: 4 }}>
          <GroupLabel>סגרו באפס</GroupLabel>
        </div>
      )}
      {zeros.map((t) => (
        <Row key={t.name} t={t} />
      ))}
      {losers.length > 0 && (
        <div style={{ borderTop: `1px solid ${C.line}`, marginTop: 6, paddingTop: 4 }}>
          <GroupLabel>מפסידים</GroupLabel>
        </div>
      )}
      {losers.map((t) => (
        <Row key={t.name} t={t} />
      ))}
      {/* בדיקת הסגירה (והפער, אם יש) — עניין פנימי של המנהל. צופים מהלינק
          רואים רק את הסה"כ הרשמי כשקיים כזה. */}
      {(official || !readOnly) && (
        <div
          style={{
            borderTop: `1px solid ${C.line}`,
            marginTop: 8,
            paddingTop: 8,
            display: "flex",
            justifyContent: "space-between",
            fontSize: 12.5,
            color: official ? C.dim : sum === 0 ? C.dim : C.brass,
          }}
        >
          <span>{official ? 'סה"כ רשמי' : "בדיקת סגירה"}</span>
          <span style={{ fontVariantNumeric: "tabular-nums" }}>
            {official ? fmt(sum) : sum === 0 ? "✓ 0" : `${fmtGap(sum)} — פער מצטבר`}
          </span>
        </div>
      )}
      {moved && <GroupMoMLine moved={moved} />}
    </div>
  );
}

/* טאב טבלה — חולץ מ-PokerApp.jsx כ-JSX נקי. */
export function TableTab({ db, commit, years, readOnly = false, scope, setScope, y, setY, mo, setMo, viewerName = null, isAdmin = false, onMarkPayment = null, onVotePlayer = null, onPotEdit = null, focusSessionId = null }) {
  const [share, setShare] = useState(false);
  const [wrapShare, setWrapShare] = useState(false);
  const league = useMemo(
    () => (scope === "year" ? computeLeague(db, y) : null),
    [db, scope, y]
  );
  /* בלינק לערב (/n/…) הכרטיס של אותו ערב כבר מוצג למעלה — לא מכפילים */
  const showLatest = !focusSessionId || latestSession(db.sessions)?.id !== focusSessionId;
  const cardProps = { commit, readOnly, viewerName, isAdmin, onMarkPayment, onVotePlayer, onPotEdit };
  const { totals, official, recCount } = useMemo(
    () => periodTotals(db, scope, y, mo),
    [db, scope, y, mo]
  );
  const mom = useMemo(() => compareToLastMonth(db, scope, y, mo), [db, scope, y, mo]);
  const yearHasOfficial =
    scope === "month" && db.yearly.some((x) => yearNum(x.y) === yearNum(y) && x.official);
  const title =
    scope === "all" ? "כל הזמן" : scope === "year" ? `${y}` : `${MONTHS[mo - 1]} ${y}`;

  return (
    <div style={{ marginTop: 4 }}>
      {showLatest && <LastSettlementCard db={db} collapsible {...cardProps} />}
      <SettlementHistory db={db} excludeId={focusSessionId} {...cardProps} />
      <SegBar
        value={scope}
        onChange={setScope}
        options={[
          ["month", "חודשי"],
          ["year", "שנתי"],
          ["all", "הכל"],
        ]}
      />
      {scope !== "all" && (
        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
          {scope === "month" && (
            <Select
              value={mo}
              onChange={setMo}
              options={MONTHS.map((m, i) => [i + 1, m])}
              label="חודש"
              grow
            />
          )}
          <Select
            value={y}
            onChange={setY}
            options={years.map((yy) => [yy, yy])}
            label="שנה"
            grow={scope === "year"}
          />
        </div>
      )}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          margin: "16px 2px 10px",
        }}
      >
        <h2
          style={{
            fontSize: 17,
            fontWeight: 700,
            margin: 0,
            display: "flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          {official && <Award size={16} color={C.brass} />}
          סיכום — {title}
        </h2>
        {totals.length > 0 && (
          <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
            {scope === "year" && (
              <button
                type="button"
                onClick={() => setWrapShare(true)}
                style={{
                  border: `1px solid ${C.brass}66`,
                  background: "transparent",
                  color: C.brass,
                  borderRadius: 999,
                  padding: "6px 12px",
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                🎁 סיכום שנה
              </button>
            )}
            <IconBtn onClick={() => setShare(true)} aria-label="שיתוף טבלת מאזנים">
              <Share2 size={15} />
            </IconBtn>
          </span>
        )}
      </div>
      {totals.length === 0 ? (
        <Empty text="אין נתונים לתקופה הזו." />
      ) : (
        <>
          <Ledger totals={totals} official={official} readOnly={readOnly} deltas={mom.deltas} moved={mom.moved} />
          <p
            style={{
              color: official ? C.brass : C.dim,
              fontSize: 12.5,
              marginTop: 8,
              lineHeight: 1.6,
            }}
          >
            {official ? "מאזן שנתי רשמי — גובר על סכום הערבים." : `מ־${recCount} ערבים.`}
            {yearHasOfficial && (
              <>
                <br />
                שים לב: לשנה זו יש מאזן שנתי רשמי; החודשיים לא בהכרח מסתכמים אליו.
              </>
            )}
          </p>
        </>
      )}
      {league && league.rows.length > 0 && (
        <div style={{ marginTop: 18 }}>
          <h2
            style={{
              fontSize: 17,
              fontWeight: 700,
              margin: "0 2px 4px",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            🏆 ליגת נקודות {league.year}
          </h2>
          <p style={{ color: C.dim, fontSize: 12, margin: "0 2px 10px", lineHeight: 1.6 }}>
            נקודות לפי מיקום בערב (10/7/5/3/1) — בלי קשר לכסף. מ־{league.nights} ערבים.
          </p>
          <div
            style={{
              background: C.card,
              border: `1px solid ${C.line}`,
              borderRadius: 14,
              padding: "6px 14px",
            }}
          >
            {league.rows.map((r, i) => (
              <div
                key={r.name}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "8px 4px",
                  borderTop: i === 0 ? "none" : `1px solid ${C.line}44`,
                }}
              >
                <span style={{ flex: "0 0 26px", fontSize: 15 }}>
                  {i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `${i + 1}.`}
                </span>
                <span
                  style={{
                    flex: 1,
                    fontSize: 14,
                    fontWeight: i === 0 ? 700 : 500,
                    color: C.cream,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {r.name}
                  <span style={{ color: C.dim, fontWeight: 400, fontSize: 12 }}>
                    {" "}· {r.wins}× ראשון · {r.nights} ערבים
                  </span>
                </span>
                <b style={{ color: C.brass, fontVariantNumeric: "tabular-nums", fontSize: 15 }}>
                  {r.points} נק׳
                </b>
              </div>
            ))}
          </div>
        </div>
      )}
      {share && (
        <ShareSheet
          title={`סיכום פוקר — ${title}`}
          text={toWhatsApp(totals, null, title, AL(db), true)}
          onClose={() => setShare(false)}
        />
      )}
      {wrapShare && (
        <ShareSheet
          title={`🎁 סיכום שנה — ${y}`}
          text={seasonWrapText(db, y, viewerName)}
          onClose={() => setWrapShare(false)}
        />
      )}
    </div>
  );
}
