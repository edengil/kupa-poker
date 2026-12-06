import { withBotMark } from "./botMark";
import { tipSummaryForSession } from "./nightShare";
import { netOf, CPS } from "./report";

/** כתובת האפליקציה לערב / חלוקה. עם sessionId — לינק לערב עצמו. */
export function settlementAppUrl({ siteUrl, slug, sessionId } = {}) {
  const base = String(siteUrl || "").replace(/\/$/, "");
  if (!base || !slug) return null;
  const group = `${base}/g/${encodeURIComponent(slug)}`;
  if (!sessionId) return group;
  return `${group}/n/${encodeURIComponent(sessionId)}`;
}

/**
 * הודעת סיום לקבוצה — בלי פירוט מי מעביר למי.
 * דוחפת כניסה לאפליקציה לסימון תשלומים.
 * אין כאן שורת «קופה»: המילה דו־משמעית (קופת השולחן מול קופת החיסכון),
 * וקופת החיסכון פרטית למנהל ולעולם לא מופיעה בטקסט קבוצה — לכן אין
 * פרמטר סכום־קופה בבונה הזה כלל.
 */
export function buildSettlementInviteText({
  dateLabel,
  tipText,
  siteUrl,
  slug,
  sessionId,
  headline = "חשבון סופי",
} = {}) {
  const url = settlementAppUrl({ siteUrl, slug, sessionId });
  const lines = [
    dateLabel ? `${headline} · ערב ${dateLabel}` : headline,
    "",
  ];
  if (tipText) {
    lines.push(tipText, "");
  }
  lines.push(
    "📱 החלוקה אושרה — מי מעביר למי + סימון «שולם»:",
    url || "(לינק לא מוגדר)",
    "",
    "כולם רואים שם מי כבר העביר ומי עדיין ממתין."
  );
  return withBotMark(lines.filter((x) => x != null).join("\n"));
}

/**
 * הודעת סוף ערב אחת לקבוצה: הסיכום המלא (נטו + טיפים) ומתחתיו לינק
 * לדף הערב — שם רואים מי מעביר למי ומסמנים «שולם».
 */
export function withSettlementLink(summaryText, url) {
  const body = String(summaryText || "").trim();
  const link = [
    "📱 מי מעביר למי + סימון «שולם»:",
    url || "(לינק לא מוגדר)",
    "",
    "כולם רואים שם מי כבר העביר ומי עדיין ממתין.",
  ].join("\n");
  return withBotMark(body ? `${body}\n\n${link}` : link);
}

/**
 * הודעה קצרה עם לינק החלוקה של ערב אחד — לשליחה חוזרת מכרטיס הערב.
 * בלי «חלוקה» בשורה שנייה ובלי «סיכום פוקר»: לא ננעצת במקום סיכום הערב.
 */
export function settlementLinkMessage(url, { d, mo } = {}) {
  const night = d != null && mo != null ? `של ערב ${d}.${mo}` : "של הערב";
  return withBotMark(`החלוקה ${night} — מסמנים כאן מי העביר:\n${url || "(לינק לא מוגדר)"}`);
}

/** הודעת עדכון קצרה אחרי עריכת חלוקה שכבר נשלחה לקבוצה. */
export function settlementUpdateMessage(url, { d, mo, settlementVersion } = {}) {
  const night = d != null && mo != null ? `של ערב ${d}.${mo}` : "של הערב";
  const version = Number(settlementVersion);
  const versionText = Number.isInteger(version) && version > 1 ? ` · גרסה ${version}` : "";
  return withBotMark(
    `החלוקה ${night} עודכנה${versionText} — מסמנים כאן מי העביר:\n${url || "(לינק לא מוגדר)"}`
  );
}

/** מזמין סיום ממצב לייב (שחקנים + טיפים). */

/** כתובת הזמנה מהדפדפן (מנהל). */
export function resolveBrowserInviteUrl(explicitSlug, sessionId) {
  if (typeof window === "undefined") return null;
  const base = (
    (typeof process !== "undefined" && process.env.NEXT_PUBLIC_SITE_URL) ||
    window.location.origin ||
    ""
  ).replace(/\/$/, "");
  let slug = explicitSlug || "";
  if (!slug) {
    const m = String(window.location.pathname || "").match(/\/g\/([^/]+)/);
    if (m) slug = decodeURIComponent(m[1]);
  }
  if (!slug) {
    try {
      const row = JSON.parse(localStorage.getItem("poker:cache:group") || "null");
      if (row?.slug) slug = row.slug;
    } catch {}
  }
  return settlementAppUrl({ siteUrl: base, slug, sessionId });
}
