/* התראות בתוך האפליקציה — מחושבות מהנתונים שכבר קיימים.
   מייל הוא רק גיבוי, אחרי שהפריט נשאר פתוח ונכנסו אליו כמה פעמים. */

import { couplePartner } from "./paymentAccess.js";
import { sessionConfirmations } from "./nightConfirmations.js";
import { jerusalemYmd } from "./paymentReminder.js";
import { isPlanStale } from "./planTiming.js";
import { planInviteLabel } from "./planInvite.js";
import { brokenRecords } from "./poker/brokenRecords.js";
import { fmtAmount } from "./poker/format.js";
import { AL, canon, DEFAULT_ALIASES } from "./poker/helpers.js";
import { knownPlayerNames, matchViewerToPlayer } from "./poker/personalHighlights.js";
import { playerRecentForm } from "./poker/recentForm.js";
import { latestSession, sessionsNewestFirst } from "./lastSession.js";
import { dueReports, reportTitle } from "./summary.js";

/** כמה כניסות בלי טיפול לפני מייל אחד. */
export const NOTICE_EMAIL_AFTER = 3;

const KIND_ORDER = { transfer: 0, record: 1, summary: 2, streak: 3, plan: 4 };

function israelDate(now = new Date()) {
  const [y, m, d] = jerusalemYmd(now).split("-").map(Number);
  return new Date(y, m - 1, d, 12, 0, 0);
}

function sessionYm(session) {
  const y = Number(session?.y);
  const mo = Number(session?.mo);
  if (Number.isFinite(y) && Number.isFinite(mo) && mo >= 1 && mo <= 12) return y * 100 + mo;
  const match = String(session?.iso || "").match(/^(\d{4})-(\d{2})/);
  if (match) return Number(match[1]) * 100 + Number(match[2]);
  return null;
}

function periodBounds(rep) {
  if (rep.kind === "m") return [rep.y * 100 + rep.mo, rep.y * 100 + rep.mo];
  if (rep.kind === "q") return [rep.y * 100 + (rep.q - 1) * 3 + 1, rep.y * 100 + rep.q * 3];
  if (rep.kind === "h") return rep.h === 1 ? [rep.y * 100 + 1, rep.y * 100 + 6] : [rep.y * 100 + 7, rep.y * 100 + 12];
  return [rep.y * 100 + 1, rep.y * 100 + 12];
}

function periodNets(db, rep) {
  const aliases = AL(db);
  const [from, to] = periodBounds(rep);
  const nets = {};
  let nights = 0;
  for (const session of db.sessions || []) {
    const ym = sessionYm(session);
    if (ym == null || ym < from || ym > to) continue;
    nights += 1;
    for (const entry of session.entries || []) {
      const name = canon(entry.name, aliases);
      nets[name] = Math.round(((nets[name] || 0) + (Number(entry.amount) || 0)) * 100) / 100;
    }
  }
  if (!nights) return null;
  return nets;
}

/** שם המנהל הקנוני — נמען התראות החלוקה המלאות (כלל 7). */
const EDEN_FULL_NAME = "עדן גיל";

function withPartner(name, aliases) {
  const names = [name];
  const partner = couplePartner(name, aliases);
  if (partner) names.push(partner);
  return names;
}

function sessionDateLabel(session) {
  if (session?.d && session?.mo && session?.y) return `${session.d}.${session.mo}.${session.y}`;
  const m = String(session?.iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${Number(m[3])}.${Number(m[2])}.${m[1]}` : "";
}

/* גל 5, פריט 5.1 (D9): התראות ההעברה נגזרות מכל הערבים עם התחייבויות
   לא־סגורות — לא רק מהערב האחרון. עד הגל, שמירת ערב חדש הסירה מהמגירה
   (וממעקב המייל/פוש) חובות פתוחים של ערב קודם, למשל ערב 24.10.
   היקף: הערב האחרון תמיד נכלל; ערב ישן נכלל רק אם יש לו מעקב תשלומים
   (payments/manualSettlement) — אותו כלל כמו כרטיסי העבר בטבלה
   (pastSettlementSessions), כדי שערבים עתיקים שנסגרו מחוץ למעקב לא
   יציפו את המגירה. כל פריט נושא sessionId משלו. */
function transferNotices(db) {
  const aliases = AL(db);
  const sessions = sessionsNewestFirst(db.sessions);
  const latestId = sessions[0]?.id ?? null;
  const items = [];
  for (const session of sessions) {
    if (session.id !== latestId && !session.payments && !session.manualSettlement) continue;
    const view = sessionConfirmations(session);
    if (!view) continue;
    const dateLabel = sessionDateLabel(session);
    for (const row of view.rows) {
      if (row.closed) continue;
      const from = canon(row.from, aliases);
      const to = canon(row.to, aliases);
      /* כלל 7 המתוקן (25.11.2026): התראות החלוקה המלאה (מי→מי + סכום) —
         רק לעדן. שחקן מקבל התראה רק על העברה שהוא עצמו צריך לבצע.
         הכרעת עדן 1.1.2027: בהתראות לשחקנים לא מופיעים סכומים כלל —
         גם לא כשהמנהל אישר הצגת סכומים לערב (כלל 3). אישור הסכומים
         ממשיך לחול על תצוגת החלוקה באפליקציה, לא על התראות; גוף
         השחקן תמיד בלי הסכום, והסכום נשאר רק בפריטי־המנהל למטה.
         העברה שנסגרה כבר לא מגיעה לכאן (row.closed מדולג למעלה). */
      const fullBody = `${row.from} אל ${row.to} · ${fmtAmount(row.amount)}₪ · ערב ${dateLabel}`;
      const playerBody = `${row.from} אל ${row.to} · ערב ${dateLabel}`;
      items.push({
        id: `transfer:${session.id}:${row.index}:paid`,
        kind: "transfer",
        title: "העברה ממתינה",
        body: playerBody,
        actorRole: "מעביר",
        actorName: from,
        action: "paid",
        actionLabel: "שולם",
        sessionId: session.id,
        index: row.index,
        audience: withPartner(from, aliases),
      });
      items.push({
        id: `transfer:${session.id}:${row.index}:admin:paid`,
        kind: "transfer",
        title: "העברה ממתינה",
        body: fullBody,
        actorRole: "מעביר",
        actorName: from,
        action: "paid",
        actionLabel: "שולם",
        sessionId: session.id,
        index: row.index,
        audience: [EDEN_FULL_NAME],
        adminOnly: true,
      });
      items.push({
        id: `transfer:${session.id}:${row.index}:admin:received`,
        kind: "transfer",
        title: "העברה ממתינה",
        body: fullBody,
        actorRole: "מקבל",
        actorName: to,
        action: "received",
        actionLabel: "התקבל",
        sessionId: session.id,
        index: row.index,
        audience: [EDEN_FULL_NAME],
        adminOnly: true,
      });
    }
  }
  return items;
}

function recordNotices(db) {
  const latest = latestSession(db.sessions);
  if (!latest) return [];
  const prior = (db.sessions || []).filter((session) => session.id !== latest.id);
  /* הכרעת עדן 1.1.2027: התראת השיאים לשחקנים בלי סכומים — שורות
     השיא נבנות כאן בגרסת בלי־סכומים (amounts:false); מסכי הרשומות
     והלייב ממשיכים להציג את השיאים עם הסכומים כרגיל. */
  const lines = brokenRecords({ ...db, sessions: prior }, latest, { amounts: false });
  if (!lines.length) return [];
  const aliases = AL(db);
  const audience = [...new Set((latest.entries || []).map((entry) => canon(entry.name, aliases)))];
  return [{
    id: `record:${latest.id}`,
    kind: "record",
    title: lines.length > 1 ? "שיאים חדשים" : "שיא חדש",
    body: lines.join("\n"),
    action: null,
    audience,
  }];
}

function summaryNotices(db, now) {
  const reports = dueReports(israelDate(now));
  const items = [];
  for (const rep of reports) {
    const nets = periodNets(db, rep);
    if (!nets) continue;
    const title = reportTitle(rep);
    for (const name of Object.keys(nets)) {
      items.push({
        id: `summary:${rep.key}:${name}`,
        kind: "summary",
        title,
        /* הכרעת עדן 1.1.2027: גם התראת הסיכום לשחקן בלי סכום —
           הנטו עצמו מחכה באפליקציה, ההתראה רק אומרת שהוא מוכן. */
        body: "הנטו שלך מחכה באפליקציה",
        action: null,
        audience: [name],
      });
    }
  }
  return items;
}

function streakNotices(db) {
  const items = [];
  for (const name of knownPlayerNames(db)) {
    const form = playerRecentForm(db, name);
    if (!form || !form.streakType || form.streak < 3) continue;
    const last = form.nights[form.nights.length - 1];
    const win = form.streakType === "win";
    items.push({
      id: `streak:${name}:${form.streakType}:${last?.iso || ""}`,
      kind: "streak",
      title: win ? "רצף נצחונות" : "רצף הפסדים",
      body: `${form.streak} ערבים ברצף`,
      action: null,
      audience: [name],
    });
  }
  return items;
}

function planNotices(db, now) {
  const plan = db.plan;
  if (!plan?.iso || isPlanStale(plan, jerusalemYmd(now))) return [];
  const place = plan.location ? `\n${plan.location}` : "";
  return [{
    id: `plan:${plan.iso}`,
    kind: "plan",
    title: "ערב מתוכנן",
    body: `${planInviteLabel(plan)}${place}`,
    action: null,
    audience: knownPlayerNames(db),
  }];
}

/** כל ההתראות הפתוחות עכשיו, לפני סינון לפי צופה. */
export function collectNotices(db, now = new Date()) {
  if (!db) return [];
  const items = [
    ...transferNotices(db),
    ...recordNotices(db),
    ...summaryNotices(db, now),
    ...streakNotices(db),
    ...planNotices(db, now),
  ];
  return items.sort((a, b) => (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9));
}

/** הרשימה של מי שפתח: שלו, ובמסך הניהול גם העברות, שיאים וערב מתוכנן. */
export function noticesForViewer(items, viewerName, { isAdmin = false, aliases = DEFAULT_ALIASES } = {}) {
  const me = viewerName ? canon(viewerName, aliases) : null;
  const seen = new Set();
  const out = [];
  /* תאומי־המנהל של פריטי העברה: פריט שחקן ופריט adminOnly על אותה העברה
     (אותו ערב + אינדקס + פעולה). המנהל רואה רק את פריט המנהל המלא —
     פריט השחקן האישי שלו על אותה העברה הוא כפילות תצוגה. */
  const adminTwins = new Set(
    (items || [])
      .filter((item) => item.kind === "transfer" && item.adminOnly)
      .map((item) => `${item.sessionId}:${item.index}:${item.action}`)
  );
  for (const item of items || []) {
    const personal = me != null && (item.audience || []).some((name) => canon(name, aliases) === me);
    /* המנהל רואה את פריטי החלוקה המלאה (adminOnly) — לא כפילות של פריטי
       השחקנים האישיים (אותה העברה מופיעה אצלו פעם אחת, עם הסכום). */
    const adminExtra =
      isAdmin &&
      (item.kind === "record" ||
        item.kind === "plan" ||
        (item.kind === "transfer" && item.adminOnly));
    if (!personal && !adminExtra) continue;
    if (
      isAdmin &&
      item.kind === "transfer" &&
      !item.adminOnly &&
      adminTwins.has(`${item.sessionId}:${item.index}:${item.action}`)
    ) {
      continue;
    }
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push({
      ...item,
      canMark: Boolean(item.action) && (personal || isAdmin),
    });
  }
  return out;
}

function matchedPlayer(db, view) {
  return matchViewerToPlayer(db, { full_name: view?.name, name: view?.name });
}

/** כתובת גוגל אחרונה שכבר נקשרה לשחקן דרך יומן הצפיות. */
export function linkedEmail(db, player, views) {
  let best = null;
  for (const view of views || []) {
    if (matchedPlayer(db, view) !== player) continue;
    const email = String(view.email || "").trim().toLowerCase();
    if (!email.includes("@")) continue;
    const at = Date.parse(view.at) || 0;
    if (!best || at >= best.at) best = { email, at };
  }
  return best?.email || null;
}

function visitsSince(db, player, views, sinceIso) {
  const since = Date.parse(sinceIso);
  if (!Number.isFinite(since)) return 0;
  let count = 0;
  for (const view of views || []) {
    if (matchedPlayer(db, view) !== player) continue;
    const at = Date.parse(view.at);
    if (Number.isFinite(at) && at >= since) count += 1;
  }
  return count;
}

/**
 * אחרי שהפריט כבר הוצג, שלוש כניסות בלי שהוא נסגר מזכות מייל אחד.
 * כניסות מלפני שהפריט נרשם לא נספרות. בלי כתובת מקושרת אין מייל.
 */
export function planNoticeEmails({
  db,
  items,
  views,
  sent = {},
  firstSeen = {},
  now = new Date(),
}) {
  const nextFirst = { ...firstSeen };
  const due = [];
  const live = new Set();
  const stampedAt = now.toISOString();
  for (const item of items || []) {
    for (const player of item.audience || []) {
      const key = `${item.id}|${player}`;
      live.add(key);
      if (sent[key]) continue;
      if (!nextFirst[key]) {
        nextFirst[key] = stampedAt;
        continue;
      }
      const email = linkedEmail(db, player, views);
      const visits = visitsSince(db, player, views, nextFirst[key]);
      if (!email || visits < NOTICE_EMAIL_AFTER) continue;
      due.push({
        key,
        player,
        email,
        title: item.title,
        body: item.body,
        actorRole: item.actorRole || null,
        actorName: item.actorName || null,
      });
    }
  }
  for (const key of Object.keys(nextFirst)) {
    if (live.has(key)) continue;
    /* גל 5, פריט 5.1: פריט העברה יוצא ממעקב ה־firstSeen רק כשההעברה
       נסגרה/שולמה בפועל — לא כי הוא נעלם מרשימת הפריטים של הריצה
       (למשל כי נרשם ערב חדש). הסגירה נבדקת מול ה־db של אותה ריצה. */
    const itemId = key.slice(0, key.lastIndexOf("|"));
    if (itemId.startsWith("transfer:") && transferStillOpen(db, itemId)) continue;
    delete nextFirst[key];
  }
  return { due, firstSeen: nextFirst };
}

/** האם ההעברה שמאחורי מזהה פריט `transfer:<session>:<index>:<action>` עדיין פתוחה. */
function transferStillOpen(db, itemId) {
  const m = /^transfer:(.+):(\d+):(?:paid|received)$/.exec(itemId || "");
  if (!m) return false;
  const session = (db?.sessions || []).find((s) => s && String(s.id) === m[1]);
  if (!session) return false;
  const row = sessionConfirmations(session)?.rows?.[Number(m[2])];
  return Boolean(row && !row.closed);
}

const PUSH_KINDS = new Set(["record", "summary", "transfer", "streak", "plan"]);

/** שחקן שמקושר למנוי: קודם שם הגוגל, ואז השם שנשמר בהרשמה. */
export function subscriptionPlayer(db, sub) {
  const fromAccount = matchViewerToPlayer(db, { full_name: sub?.name, name: sub?.name });
  if (fromAccount) return fromAccount;
  const stored = typeof sub?.player_name === "string" ? sub.player_name.trim() : "";
  if (!stored || !db) return null;
  const players = new Set(knownPlayerNames(db));
  return players.has(stored) ? stored : null;
}

function pushText(item) {
  const who = item.actorRole ? `מי שצריך לפעול: ${item.actorRole}` : "";
  const text = [item.body, who].filter(Boolean).join("\n");
  return text.length > 180 ? `${text.slice(0, 177)}…` : text;
}

/**
 * פוש אחד לכל פריט ולכל שחקן שיש לו מנוי.
 * בלי מנוי אין שליחה, והפריט נשאר ברשימה שבתוך האפליקציה.
 */
export function planNoticePushes({ db, items, subscriptions, sent = {} }) {
  const due = [];
  for (const item of items || []) {
    if (!PUSH_KINDS.has(item.kind)) continue;
    for (const player of item.audience || []) {
      const key = `${item.id}|${player}`;
      if (sent[key]) continue;
      const targets = (subscriptions || []).filter((sub) => subscriptionPlayer(db, sub) === player);
      if (!targets.length) continue;
      due.push({
        key,
        kind: item.kind,
        player,
        title: item.title,
        body: pushText(item),
        tag: item.id,
        targets,
      });
    }
  }
  return { due };
}
