import { canon, DEFAULT_ALIASES } from "./poker/helpers.js";
import { fmtAmount, fmtMoney } from "./poker/format.js";
import { couplePartner } from "./paymentAccess.js";
import { latestSession } from "./lastSession.js";
import { paymentPlan } from "./paymentTracking.js";
import { POT_SINK_NAME, edenNameIn } from "./nightShare.js";
import { isSettlementApproved, isAmountsApproved } from "./settlementApproval.js";

function closingInfo(index, paid, received, confirmations) {
  const events = (confirmations || []).filter((event) => event && Number(event.index) === index && event.by);
  const latest = (action) => [...events].reverse().find((event) => event.action === action);
  if (paid[index] && !received[index]) {
    return { action: "paid", by: latest("paid")?.by || null };
  }
  if (received[index] && !paid[index]) {
    return { action: "received", by: latest("received")?.by || null };
  }
  if (paid[index] && received[index]) {
    const first = events.find((event) => event.action === "paid" || event.action === "received");
    if (first) return { action: first.action, by: first.by };
    return { action: null, by: null };
  }
  return { action: null, by: null };
}

/** שורות אישור מתוך תוכנית ההעברות של הערב — אותו מקור כמו «שולם» בכרטיס החלוקה. */
function confirmationRows(session) {
  const { transfers, paid, received, confirmations } = paymentPlan(session);
  return transfers.map((transfer, index) => {
    const closed = !!paid[index] || !!received[index];
    const info = closingInfo(index, paid, received, confirmations);
    return {
      index,
      from: transfer.from,
      to: transfer.to,
      amount: transfer.amount,
      manual: !!transfer.manual,
      confirmed: !!paid[index],
      received: !!received[index],
      closed,
      action: closed ? info.action : null,
      by: closed ? info.by : null,
    };
  });
}

/** מצב אחד לשורה: ממתין, או סגירה עם הפעולה ומי שביצע אותה. בלי רישום — נסגר. */
export function confirmationStatusText(row) {
  if (!row?.closed) return "ממתין";
  if (row.by && row.action === "paid") return `שולם · ${row.by}`;
  if (row.by && row.action === "received") return `התקבל · ${row.by}`;
  return "נסגר";
}

/**
 * שורת הקופה בתצוגת המנהל — נגזרת מתוכנית התשלום (potTransfer + potPaid).
 * הקופה היא נתון מנהל: השורה נבנית רק בנתיב המנהל ואינה חלק
 * מ־confirmationRows המשותפת לצופים, וסכומיה לעולם לא יוצאים בהקרנת צופה.
 */
function potConfirmationRow(session) {
  const { potTransfer, potPaid, confirmations, potUnderfunded } = paymentPlan(session);
  if (!potTransfer) return null;
  const potEvent = [...(confirmations || [])]
    .reverse()
    .find((event) => event && (event.pot || Number(event.index) === -1) && event.action === "paid");
  return {
    pot: true,
    index: -1,
    from: potTransfer.from,
    /* הצגה (הכרעת עדן 6.12.2026): כסף הקופה עובר תמיד לעדן ונשמר אצלו —
       שורת המנהל מציגה את רגל הקופה כהעברה אליו כשהנושא הוא שחקן אחר;
       כשהנושא הוא עדן עצמו, הרגל היא הפקדתו לקופה שהוא מחזיק, והיעד
       נשאר שם הכיור. זהות השורה נשארת pot (סימון/סגירה דרך potPaid),
       וסכומי התוכנית לא משתנים. כשעדן לא בערב — נשאר שם הכיור. */
    to:
      edenNameIn(session) && canon(potTransfer.from, DEFAULT_ALIASES) !== canon(edenNameIn(session), DEFAULT_ALIASES)
        ? edenNameIn(session)
        : POT_SINK_NAME,
    amount: potTransfer.amount,
    manual: false,
    confirmed: !!potPaid,
    received: false,
    closed: !!potPaid,
    action: potPaid ? "paid" : null,
    by: potPaid ? potEvent?.by || null : null,
    /* מימון־חסר של הקופה (הכרעות 6.12.2026): האינדיקציה של paymentPlan
       כמות שהיא ({funded, planned} אחרי floor5, או null) — לא מחושבת
       כאן מחדש ולא נגזרת מ־potTransfer.amount. שורת הקופה היא נתיב
       מנהל בלבד, והשדה מוסר מכל הקרנת צופה (viewerProjection). */
    potUnderfunded: potUnderfunded || null,
  };
}

/**
 * נוסח אינדיקציית מימון־החסר של שורת הקופה — אותו נוסח כמו בכרטיס
 * החלוקה. מקבל את שורת הקופה (או את שדה potUnderfunded עצמו) ומחזיר
 * null כשאין מימון־חסר, כדי שהתצוגה לא תשתנה כלל במקרה הרגיל.
 */
export function potUnderfundedText(rowOrField) {
  const field =
    rowOrField && typeof rowOrField === "object" && "funded" in rowOrField
      ? rowOrField
      : rowOrField?.potUnderfunded;
  if (!field) return null;
  return `הקופה מומנה חלקית: ${fmtMoney(field.funded)} מתוך ${fmtMoney(field.planned)}`;
}

/** נוסח סטטוס שורת הקופה: הפקדה פנימית של המנהל — «הופקד», בלי צד «התקבל». */
export function potConfirmationStatusText(row) {
  if (!row?.closed) return "ממתין";
  return row.by ? `הופקד · ${row.by}` : "הופקד";
}

/**
 * תצוגת אישורים למנהל בלבד: שורות השחקנים כמו ב־sessionConfirmations,
 * ובסופן שורת הקופה — והמונה כולל אותה (החלטת עדן 3, 18.11): ערב נסגר
 * לגמרי רק כשההפקדה לקופה סומנה.
 */
export function adminSessionConfirmations(session) {
  if (!session) return null;
  const base = sessionConfirmations(session);
  const potRow = potConfirmationRow(session);
  const rows = potRow ? [...base.rows, potRow] : base.rows;
  const closedCount = base.closedCount + (potRow?.closed ? 1 : 0);
  return {
    rows,
    potRow,
    closedCount,
    pendingCount: rows.length - closedCount,
  };
}

/** הערב האחרון עם תצוגת המנהל (שורות + שורת קופה + מונה הכולל אותה). */
export function latestNightAdminConfirmations(sessions) {
  const session = latestSession(sessions);
  if (!session) return null;
  return { session, ...adminSessionConfirmations(session) };
}

/** כרטיס האישורים נפתח כשיש העברה שממתינה, ומתחיל מכווץ כשכולן סגורות. */
export function confirmationsStartOpen(view) {
  return Boolean(view && view.pendingCount > 0);
}

/** אותה רשימת סגירה כמו במסך הניהול, לערב אחד. «התקבל» סוגר כמו «שולם». */
export function sessionConfirmations(session) {
  if (!session) return null;
  const rows = confirmationRows(session);
  const closedCount = rows.filter((row) => row.closed).length;
  return {
    rows,
    closedCount,
    pendingCount: rows.length - closedCount,
  };
}

/**
 * שורת הסיכום בלינק לקבוצה. כשכולן סגורות אין יתרה שמחכה לתשלום.
 * סכום היתרה הוא סכום כסף — בלי אישור סכומים (כלל 3) הוא לא נכתב בשורה.
 */
export function settlementLinkSummary(rows, { amountsApproved = true } = {}) {
  const list = rows || [];
  if (list.length === 0) return "אין העברות — כולם סגורים.";
  const closedCount = list.filter((row) => row.closed).length;
  if (closedCount === list.length) return `נסגרו ${closedCount} מתוך ${list.length}`;
  if (!amountsApproved) return `נסגרו ${closedCount} מתוך ${list.length} · כולם רואים מי העביר`;
  const outstanding = list.reduce((sum, row) => sum + (row.closed ? 0 : Number(row.amount) || 0), 0);
  return `נסגרו ${closedCount} מתוך ${list.length} · נותרו ${fmtAmount(outstanding)}₪ · כולם רואים מי העביר`;
}

/**
 * הערב האחרון ורשימת האישורים שלו.
 * @returns {{ session: object, rows: object[], confirmedCount: number, pendingCount: number } | null}
 */
export function latestNightConfirmations(sessions) {
  const session = latestSession(sessions);
  if (!session) return null;
  const rows = confirmationRows(session);
  const confirmedCount = rows.filter((row) => row.confirmed).length;
  const receivedCount = rows.filter((row) => row.received).length;
  const closedCount = rows.filter((row) => row.closed).length;
  return {
    session,
    rows,
    confirmedCount,
    receivedCount,
    closedCount,
    pendingCount: rows.length - closedCount,
  };
}

function ownsSide(name, viewerName, aliases) {
  const me = canon(viewerName, aliases);
  if (!me) return false;
  const side = canon(name, aliases);
  if (side === me) return true;
  const partner = couplePartner(me, aliases);
  return partner != null && side === partner;
}

/** העברות של הצופה (או בן/בת הזוג) שאף צד עדיין לא סגר. */
export function unconfirmedOwnTransfers(session, viewerName, aliases = DEFAULT_ALIASES) {
  if (!session || !viewerName) return [];
  return confirmationRows(session).filter(
    (row) => !row.closed && ownsSide(row.from, viewerName, aliases)
  );
}

/** העברות שהצופה (או בן/בת הזוג) אמור לקבל, ואף צד עדיין לא סגר. */
function unconfirmedOwnReceipts(session, viewerName, aliases = DEFAULT_ALIASES) {
  if (!session || !viewerName) return [];
  return confirmationRows(session).filter(
    (row) => !row.closed && ownsSide(row.to, viewerName, aliases)
  );
}

/**
 * חלון למי שפותח שוב את האפליקציה ועדיין לא אישר העברה בערב האחרון.
 * שערי כלל 3: בלי אישור צפייה אין חלון כלל; סכומי השורות נמסרים רק
 * עם אישור סכומים — בלעדיו השורה נושאת amount:‏null והממשק מסתיר אותו.
 * @returns {{ session: object, rows: object[] } | null}
 */
export function transferConfirmPrompt(sessions, viewerName, aliases = DEFAULT_ALIASES) {
  const latest = latestNightConfirmations(sessions);
  if (!latest || !viewerName) return null;
  if (!isSettlementApproved(latest.session)) return null;
  const rows = unconfirmedOwnTransfers(latest.session, viewerName, aliases);
  if (!rows.length) return null;
  return { session: latest.session, rows: gateRowAmounts(latest.session, rows) };
}

/**
 * חלון למי שפותח שוב ועדיין לא אישר שקיבל כסף בערב האחרון.
 * אותם שערי כלל 3 כמו חלון ההעברה.
 * @returns {{ session: object, rows: object[] } | null}
 */
export function receiptConfirmPrompt(sessions, viewerName, aliases = DEFAULT_ALIASES) {
  const latest = latestNightConfirmations(sessions);
  if (!latest || !viewerName) return null;
  if (!isSettlementApproved(latest.session)) return null;
  const rows = unconfirmedOwnReceipts(latest.session, viewerName, aliases);
  if (!rows.length) return null;
  return { session: latest.session, rows: gateRowAmounts(latest.session, rows) };
}

/** מסיר סכומים משורות חלון האישור כשהמנהל עוד לא אישר הצגת סכומים. */
function gateRowAmounts(session, rows) {
  if (isAmountsApproved(session)) return rows;
  return rows.map((row) => ({ ...row, amount: null }));
}
