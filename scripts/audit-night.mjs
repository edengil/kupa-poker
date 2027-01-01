/**
 * ביקורת־ערב אוטומטית לקופת הפוקר — קריאה־בלבד.
 *
 * מאמת ערב שמור אחד מול נתוני הייצור ב־Supabase דרך הלוגיקה של הריפו
 * עצמו (paymentPlan / resolveSettlement על ה־session השמור), ומדווח
 * חריגות בלבד. נולד מבאג 30.12.2026 (שורת קופה משוחזרת עם נושא שגוי):
 * המטרה היא לתפוס את משפחת הבעיות הזו לבד, לפני שההתראות יוצאות.
 *
 * הבדיקות:
 *   1. בתוכנית המוגשת יש בדיוק שורת קופה אחת (בערב עם קופה), והיא
 *      תואמת את התשלום הידני השמור לקופה — מממן וסכום.
 *   2. התשלום השמור לקופה (ידני, או שורת הקופה בתוכנית השמורה) מול
 *      סכום ה«בפועל» של הקופה — פער הוא חריגה, אלא אם הוא מוסבר במלואו
 *      על ידי הפרשת הורדת־הקופה הנגזרת של ה־resolver (הכרעת עדן
 *      1.1.2027: מקרה 30.12 — 55 שולם, 50 לקופה, 5 הפרשה שלו).
 *   3. עקביות חוסר (ערבי חלוקה ידנית בלבד): סך מפת החוסר השמורה מול
 *      החוסר שהתוכנית נבנתה עליו, וחיתוך שמור על שחקן שאינו זוכה.
 *   4. בעיות שהתוכנית המוגשת עצמה מדווחת (plan.problems — למשל חלוקה
 *      ידנית שלא נטענה) הן חריגות.
 *   מידע (לא חריגה): העברות שטרם סומנו שולמו/התקבלו, והפקדת קופה פתוחה.
 *
 * שימוש:
 *   node scripts/audit-night.mjs                — הערב האחרון שנשמר
 *   node scripts/audit-night.mjs 2026-12-30     — ערב לפי תאריך (iso)
 *   node scripts/audit-night.mjs <session-id>   — ערב לפי מזהה
 *   node scripts/audit-night.mjs 2026-12-30 --verbose
 *   node scripts/audit-night.mjs --file db.json — מצב לא־מקוון: קובץ עם
 *        אובייקט ה־data של הקבוצה (או session בודד), בלי פנייה למסד.
 *
 * קודי יציאה: 0 = תקין · 1 = נמצאו חריגות · 2 = שגיאת ריצה/שליפה.
 *
 * משתני סביבה (ברירות־מחדל בסוגריים):
 *   KUPA_SUPABASE_REF        (aejtvdwrwirlpgbeoteq)
 *   KUPA_GROUP_ID            (89072dc0-9560-4a26-a308-7516cc9f4dcb — קבוצת עדן)
 *   KUPA_SUPABASE_TOKEN_FILE (~/.config/kupa/supabase-mgmt-token)
 * הטוקן נקרא מהקובץ, משמש רק לשאילתת SELECT, ולעולם לא מודפס.
 */
import { register } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

register("./audit-loader.mjs", import.meta.url);

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
const { paymentPlan } = await import(path.join(ROOT, "lib/paymentTracking.js"));
const { resolveSettlement } = await import(path.join(ROOT, "lib/nightResolve.js"));
const {
  sessionHasPot,
  isLegacySettlement,
  potActualFor,
  potRecordedFor,
  storedPlanTransfersList,
  POT_SINK_NAME,
} = await import(path.join(ROOT, "lib/nightShare.js"));

const EPS = 0.01;
const r2 = (n) => Math.round((+n || 0) * 100) / 100;
const fmt = (n) => {
  const v = r2(n);
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
};
const fmtDate = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${m[3]}.${m[2]}.${m[1]}` : String(iso || "?");
};

/* ---------- שליפת נתונים (קריאה־בלבד) ---------- */

async function fetchGroupData() {
  const ref = process.env.KUPA_SUPABASE_REF || "aejtvdwrwirlpgbeoteq";
  const groupId =
    process.env.KUPA_GROUP_ID || "89072dc0-9560-4a26-a308-7516cc9f4dcb";
  const tokenFile =
    process.env.KUPA_SUPABASE_TOKEN_FILE ||
    path.join(os.homedir(), ".config/kupa/supabase-mgmt-token");
  if (!/^[0-9a-f-]{36}$/i.test(groupId)) throw new Error("KUPA_GROUP_ID אינו UUID תקין");
  const token = fs.readFileSync(tokenFile, "utf8").trim();
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query: `select data from public.groups where id = '${groupId}'`,
    }),
  });
  if (!res.ok) throw new Error(`Supabase Management API החזיר ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows) || !rows.length || !rows[0]?.data) {
    throw new Error("הקבוצה לא נמצאה במסד");
  }
  return rows[0].data;
}

function pickSession(sessions, selector) {
  const usable = sessions.filter((s) => s && Array.isArray(s.entries) && s.entries.length);
  if (!usable.length) throw new Error("לא נמצאו ערבים עם רשומות");
  if (selector) {
    const byId = usable.find((s) => String(s.id) === selector);
    if (byId) return byId;
    const byIso = usable.find((s) => String(s.iso) === selector);
    if (byIso) return byIso;
    throw new Error(`לא נמצא ערב לפי «${selector}»`);
  }
  return [...usable].sort((a, b) => {
    const d = String(b.iso || "").localeCompare(String(a.iso || ""));
    return d !== 0 ? d : (+b.endedAt || 0) - (+a.endedAt || 0);
  })[0];
}

/* ---------- הביקורת ---------- */

export function auditSession(session) {
  const anomalies = [];
  const info = [];
  const hasPot = sessionHasPot(session);
  const actual = potActualFor(session);
  const recorded = potRecordedFor(session);

  let plan = null;
  try {
    plan = paymentPlan(session);
  } catch (e) {
    anomalies.push(`[תוכנית] לא ניתן לחשב את התוכנית המוגשת: ${e.message}`);
  }
  let resolved = null;
  try {
    resolved = resolveSettlement(session);
  } catch (e) {
    anomalies.push(`[תוכנית] resolveSettlement נכשל: ${e.message}`);
  }

  /* הפרשת הורדת־הקופה הנגזרת של ה־resolver (הכרעת עדן 1.1.2027): חלק
     מהתשלום השמור לקופה שהופרש לעדן כשהוריד את הקופה אחרי הביצוע.
     פער תשלום↔«בפועל» שמוסבר במלואו על ידה אינו חריגה (§1, §2). */
  const allocation = r2(resolved?.potAllocation?.amount || 0);

  /* תשלום ידני שמור לקופה (אם קיים) — האמת השמורה של §1 ו־§2. */
  const manualPotPayments = (session.manualSettlement?.manualPayments || []).filter(
    (p) => p && p.to === POT_SINK_NAME
  );
  const manualPotSum = manualPotPayments.length
    ? r2(manualPotPayments.reduce((s, p) => s + (+p.amount || 0), 0))
    : null;

  /* שורת קופה בתוך התוכנית השמורה (payments.plan) — כשאין תשלום ידני. */
  const storedList = storedPlanTransfersList(session?.payments?.plan);
  const storedPlanPotRows = (storedList || []).filter(
    (t) => t && (t.pot || t.to === POT_SINK_NAME)
  );
  const storedPlanPotSum = storedPlanPotRows.length
    ? r2(storedPlanPotRows.reduce((s, t) => s + (+t.amount || 0), 0))
    : null;

  const storedPotPayment = manualPotSum !== null ? manualPotSum : storedPlanPotSum;

  /* ערבי לגאסי (לפני מודל הקופה הנוכחי) מוגשים בלי שורת קופה בתוכנית
     מתכן — שם §1 לא חל; שאר הבדיקות ממשיכות כרגיל. */
  const legacy = isLegacySettlement(session);

  if (plan && !legacy) {
    /* §1 — בדיוק שורת קופה אחת בתוכנית המוגשת, תואמת את השמור. */
    const servedPotRows = [
      ...(plan.potTransfer ? [plan.potTransfer] : []),
      ...plan.transfers.filter((t) => t.pot || t.to === POT_SINK_NAME),
    ];
    const expectPotRow =
      hasPot && (recorded > 0 || actual > 0 || storedPotPayment !== null) ? 1 : 0;
    if (servedPotRows.length !== expectPotRow) {
      anomalies.push(
        `[קופה] בתוכנית המוגשת יש ${servedPotRows.length} שורות קופה — צפויה ${expectPotRow === 1 ? "בדיוק אחת" : "אף אחת"}`
      );
    }
    if (manualPotPayments.length && servedPotRows.length) {
      const servedSum = r2(servedPotRows.reduce((s, t) => s + (+t.amount || 0), 0));
      /* שתי צורות הגשה תקינות: התוכנית השמורה כמות שהיא (התשלום המלא),
         או החישוב החי המפוצל (התשלום פחות ההפרשה הנגזרת לעדן). */
      const splitSum = r2(manualPotSum - allocation);
      if (
        Math.abs(servedSum - manualPotSum) > EPS &&
        Math.abs(servedSum - splitSum) > EPS
      ) {
        anomalies.push(
          `[קופה] שורת הקופה המוגשת (${fmt(servedSum)} ₪) אינה תואמת את התשלום הידני השמור לקופה (${fmt(manualPotSum)} ₪${allocation > 0 ? `, או ${fmt(splitSum)} ₪ אחרי הפרשה של ${fmt(allocation)} ₪ לעדן` : ""})`
        );
      }
      if (
        manualPotPayments.length === 1 &&
        servedPotRows.length === 1 &&
        servedPotRows[0].from !== manualPotPayments[0].from
      ) {
        anomalies.push(
          `[קופה] מממן הקופה בתוכנית המוגשת הוא ${servedPotRows[0].from || "?"} — בתשלום הידני השמור: ${manualPotPayments[0].from || "?"}`
        );
      }
    }

  }

  if (plan) {
    /* §4 — בעיות שהתוכנית עצמה מדווחת הן חריגות. */
    for (const p of plan.problems || []) anomalies.push(`[תוכנית] ${p}`);

    /* מידע: העברות פתוחות. */
    plan.transfers.forEach((t, i) => {
      if (!plan.paid?.[i] && !plan.received?.[i]) {
        info.push(`העברה פתוחה: ${t.from} מעביר ${fmt(t.amount)} ₪ ל${t.to} (טרם סומנה)`);
      }
    });
    if (plan.potTransfer && !plan.potPaid) {
      info.push(
        `הפקדת קופה פתוחה: ${plan.potTransfer.from} מעביר ${fmt(plan.potTransfer.amount)} ₪ ל${POT_SINK_NAME} (טרם סומנה)`
      );
    }
  }

  /* §2 — התשלום השמור לקופה מול ה«בפועל»: פער שמוסבר במלואו על ידי
     הפרשת הורדת־הקופה הנגזרת (הכרעת עדן 1.1.2027) אינו חריגה; רק
     החלק הלא־מוסבר מדוגל. */
  if (hasPot && storedPotPayment !== null && Math.abs(storedPotPayment - allocation - actual) > EPS) {
    const who =
      manualPotPayments.length === 1
        ? ` (${manualPotPayments[0].from})`
        : manualPotPayments.length > 1
          ? ` (${manualPotPayments.length} תשלומים ידניים)`
          : "";
    const unexplained = Math.abs(storedPotPayment - allocation - actual);
    anomalies.push(
      `[קופה] התשלום השמור לקופה${who} הוא ${fmt(storedPotPayment)} ₪, אבל סכום ה«בפועל» של הקופה הוא ${fmt(actual)} ₪ — פער לא־מוסבר של ${fmt(unexplained)} ₪${allocation > 0 ? ` (מתוכו ${fmt(allocation)} ₪ הופרשו לעדן בהורדת הקופה)` : ""}`
    );
  }

  /* §3 — עקביות חוסר (מודל ידני בלבד; לגאסי הוא פורמט היסטורי אחר). */
  const storedMap = session.manualSettlement?.shortfall;
  if (resolved && resolved.mode === "manual" && storedMap && Object.keys(storedMap).length) {
    const storedSum = r2(
      Object.values(storedMap).reduce((s, v) => s + (+v || 0), 0)
    );
    const resolvedSum =
      typeof resolved.shortfall === "object"
        ? r2(Object.values(resolved.shortfall || {}).reduce((s, v) => s + (+v || 0), 0))
        : r2(resolved.shortfall || 0);
    const winners = Object.keys(storedMap).length;
    if (resolvedSum < storedSum - 0.51) {
      anomalies.push(
        `[חוסר] החוסר בתוכנית (${fmt(resolvedSum)} ₪) קטן מסך מפת החוסר השמורה (${fmt(storedSum)} ₪) — חלק מהחיתוך השמור לא נכנס לתוכנית`
      );
    } else if (resolvedSum - storedSum > 5 * winners + 0.51) {
      anomalies.push(
        `[חוסר] החוסר בתוכנית (${fmt(resolvedSum)} ₪) גבוה מסך מפת החוסר השמורה (${fmt(storedSum)} ₪) מעבר לעיגול החמישיות האפשרי`
      );
    }
    const netByName = new Map(
      (session.entries || []).map((e) => [e.name, +e.amount || 0])
    );
    for (const name of Object.keys(storedMap)) {
      if (!(netByName.get(name) > 0)) {
        anomalies.push(
          `[חוסר] מפת החוסר השמורה חותכת את ${name} (${fmt(storedMap[name])} ₪), אבל הוא אינו זוכה בערב הזה — החיתוך לא יכול לחול`
        );
      }
    }
  }

  return { anomalies, info };
}

/* ---------- main ---------- */

async function main() {
  const args = process.argv.slice(2);
  const verbose = args.includes("--verbose");
  const fileIdx = args.indexOf("--file");
  const file = fileIdx >= 0 ? args[fileIdx + 1] : null;
  const selector = args.find((a) => !a.startsWith("--") && a !== file) || null;

  let sessions;
  if (file) {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    sessions = Array.isArray(raw?.sessions) ? raw.sessions : [raw];
  } else {
    const data = await fetchGroupData();
    sessions = Array.isArray(data?.sessions) ? data.sessions : [];
  }

  const session = pickSession(sessions, selector);
  const { anomalies, info } = auditSession(session);
  const title = `ביקורת ערב ${fmtDate(session.iso)}`;

  if (!anomalies.length) {
    console.log(`${title}: תקין ✓`);
    if (verbose) {
      for (const line of info) console.log(`  · ${line}`);
      if (!info.length) console.log("  · אין העברות פתוחות");
    }
    return 0;
  }
  console.log(`${title} — נמצאו ${anomalies.length} חריגות:`);
  for (const a of anomalies) console.log(`• ${a}`);
  if (info.length) {
    console.log("מידע נוסף:");
    for (const line of info) console.log(`  · ${line}`);
  }
  return 1;
}

/* ריצה רק כשמריצים את הקובץ ישירות (כך אפשר לייבא את auditSession). */
import { pathToFileURL } from "node:url";
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then((code) => process.exit(code))
    .catch((e) => {
      console.error(`ביקורת ערב: שגיאת ריצה — ${e.message}`);
      process.exit(2);
    });
}
